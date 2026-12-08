#!/usr/bin/env python3
"""Write site/runs/index.json, the run list the run theater's picker reads.

Scans ``site/runs/*.json`` for files with schema ``gdlt-run/1`` (written by ``tools/export_run.py``) and
writes one entry per run:

    {"name", "file", "label", "task", "method", "sites", "rounds", "max_step", "duration_ms",
     "recorded_at", "points", "default"}

``file`` is relative to the site root (``runs/<name>.json``), ``recorded_at`` is the run's first point
(``t0``) in UTC. Labels of the bundled runs come from the table below; any other file gets a generic label
built from its own metadata, so a freshly exported run shows up after ``tools/runs_index.py`` without editing
this script.

    tools/runs_index.py                 # default paths
    tools/runs_index.py --runs site/runs --out site/runs/index.json

Standard library only.
"""
import argparse
import datetime as dt
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SITE_RUNS = os.path.join(HERE, "..", "site", "runs")

# name -> label, the text the picker shows. Order = picker order. The first entry is the default run.
KNOWN = {
    "p7_e6_pretrain_3site_r2_20261024": "GPT-2 124M pretraining, 3 sites",
    "p7_e8a_lora_qa_2site_20261021": "LoRA (FedIT) QA fine-tuning, 2 sites",
    "p5_e8c_hybrid_qa_2site_20261009": "Hybrid LoRA QA fine-tuning, 2 sites",
    "p5_e8b_ravan_qa_2site_20261010": "RAVAN QA fine-tuning, 2 sites",
    "p5_e7_comp_1site_20261009": "Pretraining with payload compression",
}
DEFAULT_RUN = "p7_e6_pretrain_3site_r2_20261024"


def generic_label(run):
    task = {"pretrain": "Pretraining", "finetune": "Fine-tuning"}.get(run.get("task"), "Run")
    method = run.get("method") or ""
    sites = run.get("summary", {}).get("sites", [])
    bits = [task]
    if method and method != "none":
        bits.append(f"({method})")
    if sites:
        bits.append(f"{len(sites)} site{'s' if len(sites) != 1 else ''}")
    return " ".join(bits[:2]) + (", " + bits[2] if len(bits) > 2 else "")


def entry(path):
    with open(path, encoding="utf-8") as f:
        run = json.load(f)
    if run.get("schema") != "gdlt-run/1":
        return None
    name = run.get("run") or os.path.splitext(os.path.basename(path))[0]
    summary = run.get("summary", {})
    label = KNOWN.get(name) or generic_label(run)
    t0 = run.get("t0")
    recorded = (dt.datetime.fromtimestamp(t0 / 1000, dt.timezone.utc).isoformat(timespec="seconds")
                .replace("+00:00", "Z") if isinstance(t0, (int, float)) else None)
    return {
        "name": name,
        "file": "runs/" + os.path.basename(path),
        "label": label,
        "task": run.get("task", ""),
        "method": run.get("method", ""),
        "sites": summary.get("sites", []),
        "rounds": summary.get("rounds", 0),
        "max_step": summary.get("max_step", 0),
        "duration_ms": run.get("duration_ms", 0),
        "recorded_at": recorded,
        "points": summary.get("points", 0),
        "default": name == DEFAULT_RUN,
    }


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--runs", default=SITE_RUNS, help="directory with the run files (default site/runs)")
    ap.add_argument("--out", default=None, help="output file (default <runs>/index.json)")
    a = ap.parse_args()
    out = a.out or os.path.join(a.runs, "index.json")
    runs = []
    for fn in sorted(os.listdir(a.runs)):
        if not fn.endswith(".json") or fn == "index.json":
            continue
        try:
            e = entry(os.path.join(a.runs, fn))
        except (OSError, ValueError) as exc:
            print(f"skip {fn}: {exc}", file=sys.stderr)
            continue
        if e is None:
            print(f"skip {fn}: not a gdlt-run/1 file", file=sys.stderr)
            continue
        runs.append(e)
    order = list(KNOWN)
    runs.sort(key=lambda e: (order.index(e["name"]) if e["name"] in order else len(order),
                             e["recorded_at"] or "", e["name"]))
    if runs and not any(e["default"] for e in runs):
        runs[0]["default"] = True
    doc = {"schema": "gdlt-runs-index/1",
           "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
           "runs": runs}
    with open(out, "w", encoding="utf-8") as f:
        json.dump(doc, f, indent=1)
        f.write("\n")
    print(f"{out}: {len(runs)} runs")
    for e in runs:
        print(f"  {e['name']}: {e['label']} · {e['task']} · {e['method']} · {','.join(e['sites'])} · "
              f"{e['rounds']} rounds · {e['duration_ms'] / 1000:.0f} s · {e['recorded_at']}")


if __name__ == "__main__":
    main()
