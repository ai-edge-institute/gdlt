#!/usr/bin/env python3
"""Export one GDLT telemetry run from InfluxDB to the compact JSON the website's run player reads.

The run must follow the backbone telemetry contract v2.1 (geo-distributed-llm-training,
docs/telemetry.md): bucket ``gdlt_backbone``, measurement ``backbone``, field ``value``, metric name in the
tag ``type``, tags ``run`` / ``site`` / ``rank`` / ``role`` / ``task`` / ``method`` (``gpu`` on ``gpu_util``).

    INFLUX_TOKEN=... tools/export_run.py --url http://<influxdb-host>:8086 --org <org> \
        --bucket gdlt_backbone --run <run-tag> --out site/runs/

``--site-alias OLD=NEW`` (repeatable) renames a site tag on export: in the writer keys, the writers' ``site``
and ``summary.sites``.

Standard library only. The token is read from the environment variable named by ``--token-env`` (default
``INFLUX_TOKEN``) and is never printed.

Output (``<out>/<run>.json``), schema ``gdlt-run/1``:

    {
      "schema": "gdlt-run/1", "contract": "v2.1", "run": "...", "bucket": "...", "exported_at": "ISO-8601",
      "task": "pretrain" | "finetune", "method": "none" | "lora" | "ravan" | "hybrid_lora",
      "t0": <epoch ms of the first point>, "duration_ms": <last point - first point>,
      "writers": [{"key": "client:osu:0", "role": "client", "site": "osu", "rank": "0"}, ...],
      "series": {"client:osu:0": {"loss_train": [[t_ms, value], ...], ...}, "ps:osu:ps": {"round": [...], ...}},
      "gpu_util": {"client:osu:0": {"0": [[t_ms, value], ...]}},
      "summary": {"sites": [...], "rounds": N, "max_step": N, "points": N, "types": [...]}
    }

``t_ms`` is milliseconds relative to ``t0``. Every series is sorted by time.
"""
import argparse
import csv
import datetime as dt
import io
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

KEEP = ["_time", "_value", "role", "site", "rank", "type", "gpu", "task", "method"]


def flux_query(url, org, token, flux, timeout=180):
    req = urllib.request.Request(f"{url.rstrip('/')}/api/v2/query?org={urllib.parse.quote(org)}",
                                 data=flux.encode(), method="POST")
    req.add_header("Authorization", "Token " + token)
    req.add_header("Content-Type", "application/vnd.flux")
    req.add_header("Accept", "application/csv")
    try:
        return urllib.request.urlopen(req, timeout=timeout).read().decode()
    except urllib.error.HTTPError as e:
        body = e.read().decode(errors="replace")[:400].replace(token, "<token>")
        sys.exit(f"InfluxDB HTTP {e.code}: {body}")


def parse_annotated_csv(text):
    """Rows of every table as dicts (annotation lines skipped, header re-read per table)."""
    rows, header = [], None
    for rec in csv.reader(io.StringIO(text)):
        if not rec or all(c == "" for c in rec):
            header = None
            continue
        if rec[0].startswith("#"):
            continue
        if header is None:
            header = rec
            continue
        rows.append(dict(zip(header, rec)))
    return rows


def rfc3339_to_ms(s):
    # 2026-10-24T07:20:07.976479097Z  -> epoch milliseconds (fractional part may have 0-9 digits)
    base, _, rest = s.partition(".")
    if not rest:
        base = base.rstrip("Z")
        frac = 0.0
    else:
        frac = float("0." + rest.rstrip("Z"))
    t = dt.datetime.strptime(base, "%Y-%m-%dT%H:%M:%S").replace(tzinfo=dt.timezone.utc)
    return int(round((t.timestamp() + frac) * 1000))


def parse_alias(text):
    old, sep, new = text.partition("=")
    if not sep or not old or not new:
        raise argparse.ArgumentTypeError(f"expected OLD=NEW, got {text!r}")
    return old, new


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--url", default=os.getenv("INFLUX_URL", "http://localhost:8086"))
    ap.add_argument("--org", default=os.getenv("INFLUX_ORG", "aiedge"))
    ap.add_argument("--bucket", default="gdlt_backbone")
    ap.add_argument("--token-env", default="INFLUX_TOKEN")
    ap.add_argument("--run", required=True)
    ap.add_argument("--start", default="-400d", help="Flux range start (default -400d)")
    ap.add_argument("--out", required=True, help="output directory (file is <run>.json) or a .json path")
    ap.add_argument("--round-values", type=int, default=6, help="decimal places kept for values")
    ap.add_argument("--site-alias", type=parse_alias, action="append", default=[], metavar="OLD=NEW",
                    help="rename a site tag on export (repeatable)")
    a = ap.parse_args()
    site_alias = dict(a.site_alias)
    token = os.getenv(a.token_env)
    if not token:
        sys.exit(f"set {a.token_env} (the InfluxDB token); it is never printed")

    flux = (f'from(bucket:"{a.bucket}") |> range(start:{a.start}) '
            f'|> filter(fn:(r)=> r._measurement=="backbone" and r.run=="{a.run}") '
            f'|> keep(columns:{json.dumps(KEEP)})')
    rows = parse_annotated_csv(flux_query(a.url, a.org, token, flux))
    if not rows:
        sys.exit(f"no points for run {a.run!r} in bucket {a.bucket!r}")

    series, gpu, writers, tasks, methods, types = {}, {}, {}, set(), set(), set()
    tmin = None
    pts = []
    for r in rows:
        t = rfc3339_to_ms(r["_time"])
        v = float(r["_value"])
        site = site_alias.get(r.get("site", ""), r.get("site", ""))
        key = f'{r.get("role","")}:{site}:{r.get("rank","")}'
        writers.setdefault(key, {"key": key, "role": r.get("role", ""), "site": site,
                                 "rank": r.get("rank", "")})
        if r.get("task"):
            tasks.add(r["task"])
        if r.get("method"):
            methods.add(r["method"])
        typ = r.get("type", "")
        types.add(typ)
        pts.append((t, v, key, typ, r.get("gpu", "")))
        tmin = t if tmin is None else min(tmin, t)
    tmax = tmin
    for t, v, key, typ, g in pts:
        tmax = max(tmax, t)
        v = round(v, a.round_values)
        if v == int(v) and abs(v) < 1e15:
            v = int(v)
        rel = t - tmin
        if typ == "gpu_util":
            gpu.setdefault(key, {}).setdefault(g or "0", []).append([rel, v])
        else:
            series.setdefault(key, {}).setdefault(typ, []).append([rel, v])
    for w in series.values():
        for s in w.values():
            s.sort(key=lambda p: p[0])
    for w in gpu.values():
        for s in w.values():
            s.sort(key=lambda p: p[0])

    rounds = 0
    max_step = 0
    for key, w in series.items():
        if "round" in w:
            rounds = max(rounds, int(max(p[1] for p in w["round"])))
        if "step_curr" in w:
            max_step = max(max_step, int(max(p[1] for p in w["step_curr"])))
    sites = sorted({w["site"] for w in writers.values() if w["role"] == "client"})
    out = {
        "schema": "gdlt-run/1", "contract": "v2.1", "run": a.run, "bucket": a.bucket,
        "exported_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "task": sorted(tasks)[0] if tasks else "", "method": sorted(methods)[0] if methods else "",
        "t0": tmin, "duration_ms": tmax - tmin,
        "writers": sorted(writers.values(), key=lambda w: (w["role"] != "client", w["rank"])),
        "series": series, "gpu_util": gpu,
        "summary": {"sites": sites, "rounds": rounds, "max_step": max_step, "points": len(pts),
                    "types": sorted(types)},
    }
    path = a.out if a.out.endswith(".json") else os.path.join(a.out, f"{a.run}.json")
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"))
    print(f"{path}: {len(pts)} points, {len(writers)} writers, {rounds} rounds, {max_step} steps, "
          f"{(tmax - tmin) / 1000:.0f} s, {os.path.getsize(path) / 1024:.0f} KiB")


if __name__ == "__main__":
    main()
