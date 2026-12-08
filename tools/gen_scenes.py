#!/usr/bin/env python3
"""Generate the inline SVG scenes of index.html (hero topology, protocol walkthrough, the three
challenge micro scenes) and splice them into the page template.  The output (site/index.html) is
plain static HTML.  pipeline_svg() (a sketch of the abandoned pipeline design) is not spliced.

    python3 -I tools/gen_scenes.py        # tools/scenes/index.tpl.html -> site/index.html
"""
from __future__ import annotations

import math
import re
import sys
from pathlib import Path

CUR = "x"
W = Path(__file__).resolve().parents[1]
TPL = W / "tools" / "scenes" / "index.tpl.html"
OUT = W / "site" / "index.html"


def f(v: float) -> str:
    s = f"{v:.1f}"
    return s[:-2] if s.endswith(".0") else s


# ----------------------------------------------------------------- shared pieces
def defs(prefix: str) -> str:
    global CUR
    CUR = prefix
    return f"""<defs>
    <pattern id="{prefix}-fw" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <rect width="4" height="4" fill="var(--bg)"/><line x1="0" y1="0" x2="0" y2="4" stroke="var(--text-muted)" stroke-width="1.6"/>
    </pattern>
    <pattern id="{prefix}-wait" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <rect width="5" height="5" fill="var(--surface)"/><line x1="0" y1="0" x2="0" y2="5" stroke="var(--text-muted)" stroke-width="1.4"/>
    </pattern>
    <pattern id="{prefix}-brick" width="16" height="10" patternUnits="userSpaceOnUse">
      <rect width="16" height="10" fill="var(--orange-soft)"/>
      <path d="M0 0.5H16M0 5.5H16M4 0.5V5.5M12 5.5V10" stroke="var(--text-muted)" stroke-width=".8" fill="none"/>
    </pattern>
    <marker id="{prefix}-ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M0 0L10 5L0 10z" class="arrowhead"/>
    </marker>
    <marker id="{prefix}-ahd" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M0 0L10 5L0 10z" fill="var(--teal)"/>
    </marker>
  </defs>"""


# The hero and walkthrough viewBoxes start this far above y = 0. The top bump of each cloud rises above y = 0
# (by 0.4 units in the hero, 2.4 in the walkthrough), and an outer <svg> clips at its viewport wherever
# overflow: visible is not honoured; 8 units keep the bump and half its 2-unit stroke >= 3 units inside the top.
HEADROOM = 8


def cloud_path(x, y, w, h) -> str:
    """Rounded body, three bumps on top; left/right edges straight below the bumps."""
    r = 26
    p = [f"M{f(x + r)} {f(y + h)}", f"H{f(x + w - r)}", f"A{r} {r} 0 0 0 {f(x + w)} {f(y + h - r)}",
         f"V{f(y + 0.42 * h)}"]
    pts = [(x + w - 0.15 * w, y + 0.2 * h), (x + w - 0.55 * w, y + 0.08 * h),
           (x + 0.22 * w, y + 0.26 * h), (x, y + 0.48 * h)]
    prev = (x + w, y + 0.42 * h)
    for (px, py) in pts:
        d = math.dist(prev, (px, py))
        p.append(f"A{f(d * 0.56)} {f(d * 0.56)} 0 0 0 {f(px)} {f(py)}")
        prev = (px, py)
    p += [f"V{f(y + h - r)}", f"A{r} {r} 0 0 0 {f(x + r)} {f(y + h)}", "Z"]
    return " ".join(p)


def small_cloud(x, y, w, h) -> str:
    return cloud_path(x, y, w, h)


def ring(cx, cy, r, rid, extra="") -> str:
    c = 2 * math.pi * r
    return (f'<circle class="ring-bg" cx="{f(cx)}" cy="{f(cy)}" r="{r}"/>'
            f'<circle class="ring" id="{rid}" cx="{f(cx)}" cy="{f(cy)}" r="{r}" '
            f'stroke-dasharray="{f(c)}" stroke-dashoffset="{f(c * 0.35)}" transform="rotate(-90 {f(cx)} {f(cy)})"{extra}/>')


def model_glyph(x, y, gid, s=1.0, cls="") -> str:
    """Tiny 3-layer network glyph with its top-left corner at x, y (size about 40 x 30)."""
    cols = [(0, [6, 15, 24]), (17, [3, 12, 21, 30]), (34, [10, 20])]
    lines, dots = [], []
    for (ax, ays), (bx, bys) in zip(cols, cols[1:]):
        for ay in ays:
            for by in bys:
                lines.append(f'<line x1="{f(x + ax * s)}" y1="{f(y + ay * s)}" x2="{f(x + bx * s)}" y2="{f(y + by * s)}"/>')
    for cx, ys in cols:
        for cy in ys:
            dots.append(f'<circle cx="{f(x + cx * s)}" cy="{f(y + cy * s)}" r="{f(3 * s)}"/>')
    return f'<g class="model-glyph {cls}" id="{gid}">{"".join(lines)}{"".join(dots)}</g>'


def packet(pid, kind, label, w=22, h=18, x=-100, y=-100, qtag=False, hidden=True) -> str:
    cls = {"d": "pkt pkt-d", "t": "pkt pkt-t", "c": "pkt pkt-c", "s": "pkt pkt-s"}[kind]
    tag = f'<text class="qtag" y="{f(-h / 2 - 4)}" visibility="hidden">u8</text>' if qtag else ""
    hid = ' opacity="0"' if hidden else ""
    return (f'<g class="{cls}" id="{pid}" transform="translate({x} {y})"{hid}>'
            f'<rect x="{f(-w / 2)}" y="{f(-h / 2)}" width="{w}" height="{h}" rx="4"/>'
            f'<text>{label}</text>{tag}</g>')


def firewall(cx, cy, w=26, h=7, angle=0.0) -> str:
    return (f'<rect class="fw" fill="url(#{CUR}-fw)" x="{f(cx - w / 2)}" y="{f(cy - h / 2)}" width="{w}" height="{h}" rx="1.5" '
            f'transform="rotate({f(angle)} {f(cx)} {f(cy)})"/>')


# --------------------------------------------------------------------------- hero
HERO_SITES = [  # key, name, gpu line, x, y (four cards on one arc, symmetric about x = 300)
    # one real deployment: the SQuAD fine-tuning run of the paper's recording, one GPU per site; its parameter
    # server ran on one AWS r5.2xlarge (the cloud's label)
    ("osu", "OSU", "1× H100", 8, 236),
    ("wisc", "UW–Madison", "1× A100", 168, 306),
    ("utaustin", "UT Austin", "1× H100", 328, 306),
    ("iit", "IIT Madras", "1× V100", 488, 236),
]
HCW, HCH = 104, 78


def hero_svg() -> str:
    W_, H_ = 600, 410
    out = [f'<svg class="scene hero-scene" id="hero-svg" viewBox="0 {-HEADROOM} {W_} {H_ + HEADROOM}" role="img" '
           f'aria-labelledby="hero-svg-title hero-svg-desc">',
           '<title id="hero-svg-title">One parameter server, four sites</title>',
           '<desc id="hero-svg-desc">A parameter server on an AWS instance above four university sites. Each site trains '
           'locally, sends its delta up an outbound link, the server averages the deltas and sends the new global '
           'model back; a failed site rejoins by fetching the latest model.</desc>',
           defs("h")]
    px, py, pw, ph = 176, 10, 248, 150
    out.append(f'<g class="actor" id="h-ps"><path class="ps-cloud" d="{cloud_path(px, py, pw, ph)}"/>')
    # r5.2xlarge: the parameter-server instance of both recorded runs
    out.append(f'<text x="{px + pw / 2}" y="{py + 62}" text-anchor="middle" class="t-sub" font-size="12">parameter server · AWS r5.2xlarge</text>')
    out.append(f'<rect class="ps-box" x="{px + 26}" y="{py + 74}" width="108" height="40" rx="6"/>'
               f'<rect class="ps-fill" id="h-ps-glow" x="{px + 27}" y="{py + 75}" width="106" height="38" rx="5" opacity="0"/>'
               f'<text x="{px + 80}" y="{py + 99}" text-anchor="middle" font-size="14" class="t-strong" id="h-theta">Θ (v0)</text>')
    out.append(f'<rect class="ps-box" x="{px + 142}" y="{py + 74}" width="80" height="40" rx="6"/>'
               f'<text x="{px + 182}" y="{py + 99}" text-anchor="middle" font-size="12">optimizer</text>')
    out.append(f'<rect class="badge-bg" id="h-badge-bg" x="{px + 44}" y="{py + 122}" width="160" height="22" rx="11"/>'
               f'<text class="badge-text" id="h-badge" x="{px + 124}" y="{py + 137}" text-anchor="middle">Round 1 · 0/{len(HERO_SITES)}</text></g>')
    # links, firewalls, dashed rejoin paths
    n = len(HERO_SITES)   # link anchors spread evenly along the cloud's base, px + 40 .. px + pw - 40
    anchors = [px + 40 + i * (pw - 80) / (n - 1) for i in range(n)]
    links, rejoins = [], []
    for i, (key, name, gpu, x, y) in enumerate(HERO_SITES):
        cx, cy = x + HCW / 2, y
        ax, ay = anchors[i], py + ph
        links.append(f'<path class="link" id="h-l-{key}" d="M{f(cx)} {f(cy - 2)} L{f(ax)} {f(ay + 2)}" marker-end="url(#h-ah)"/>')
        ang = math.degrees(math.atan2(ay - cy, ax - cx))
        fx, fy = cx + (ax - cx) * 0.1, cy + (ay - cy) * 0.1
        links.append(firewall(fx, fy, angle=ang + 90))
        side = -1 if cx < W_ / 2 else 1
        if abs(cx - W_ / 2) < 10:
            side = 1
        mx, my = (cx + ax) / 2 + side * 46, (cy + ay) / 2 + 6
        rejoins.append(f'<path class="link-dash" id="h-r-{key}" d="M{f(ax)} {f(ay + 2)} Q{f(mx)} {f(my)} {f(cx + side * 30)} {f(cy - 2)}" '
                       f'marker-end="url(#h-ahd)" opacity="0"/>')
    out.append('<g id="h-links">' + "".join(links) + "</g>")
    out.append('<g id="h-rejoins">' + "".join(rejoins) + "</g>")
    # cards
    for key, name, gpu, x, y in HERO_SITES:
        out.append(f'<g class="actor site-card" id="h-c-{key}" data-site="{key}">'
                   f'<rect class="card-bg" x="{x}" y="{y}" width="{HCW}" height="{HCH}" rx="8"/>'
                   f'<rect class="card-fail" id="h-fail-{key}" x="{x}" y="{y}" width="{HCW}" height="{HCH}" rx="8" opacity="0"/>'
                   f'<rect class="card-bar" x="{x}" y="{y + 8}" width="5" height="{HCH - 16}" rx="2"/>'
                   f'<text x="{x + 14}" y="{y + 24}" font-size="14" class="t-strong">{name}</text>'
                   f'<text x="{x + 14}" y="{y + 42}" font-size="12" class="t-sub">{gpu}</text>'
                   f'<text x="{x + 14}" y="{y + 64}" font-size="11.5" id="h-st-{key}">training</text>'
                   + ring(x + HCW - 20, y + 60, 11, f"h-ring-{key}") +
                   f'<g id="h-x-{key}" opacity="0"><line class="x-mark" x1="{x + HCW - 27}" y1="{y + 53}" x2="{x + HCW - 13}" y2="{y + 67}"/>'
                   f'<line class="x-mark" x1="{x + HCW - 13}" y1="{y + 53}" x2="{x + HCW - 27}" y2="{y + 67}"/></g>'
                   '</g>')
    # packets
    pk = []
    for key, *_ in HERO_SITES:
        pk.append(packet(f"h-d-{key}", "d", "Δ"))
        pk.append(packet(f"h-t-{key}", "t", "Θ"))
    out.append('<g id="h-packets">' + "".join(pk) + "</g>")
    out.append("</svg>")
    return "\n".join(out)


# ------------------------------------------------------------------- walkthrough
C1 = (16, 56, 220, 132)
WK = [("c2", "Client 2", 16), ("c3", "Client 3", 162), ("c4", "Client 4", 308)]
WKY, WKW, WKH = 400, 132, 128
C5 = (532, 400, 210, 128)
PS = (432, 8, 312, 210)
PS2 = (500, 262, 126, 84)


def client_card(cid, x, y, w, h, title, sub, master=False, ring_r=13) -> str:
    cls = "card-bg is-master" if master else "card-bg"
    g = [f'<g class="actor" id="w-{cid}" data-actor="{cid}" data-site="generic">',
         f'<rect class="{cls}" x="{x}" y="{y}" width="{w}" height="{h}" rx="9"/>',
         f'<rect class="card-fail" id="w-fail-{cid}" x="{x}" y="{y}" width="{w}" height="{h}" rx="9" opacity="0"/>',
         f'<text x="{x + 14}" y="{y + 24}" font-size="15" class="t-strong" id="w-title-{cid}">{title}</text>',
         f'<text x="{x + 14}" y="{y + 42}" font-size="12" class="t-sub" id="w-sub-{cid}">{sub}</text>',
         model_glyph(x + 16, y + 56, f"w-mg-{cid}", s=1.0),
         ring(x + w - 24, y + 26, ring_r, f"w-ring-{cid}"),
         f'<text x="{x + 14}" y="{y + h - 12}" font-size="12" id="w-st-{cid}"> </text>',
         f'<g id="w-x-{cid}" opacity="0"><line class="x-mark" x1="{x + w / 2 - 22}" y1="{y + 52}" x2="{x + w / 2 + 22}" y2="{y + 96}"/>'
         f'<line class="x-mark" x1="{x + w / 2 + 22}" y1="{y + 52}" x2="{x + w / 2 - 22}" y2="{y + 96}"/></g>',
         "</g>"]
    return "".join(g)


def step_num(n, x, y) -> str:
    return (f'<g class="step-num actor" id="w-sn{n}" data-actor="sn{n}"><circle cx="{x}" cy="{y}" r="11"/>'
            f'<text x="{x}" y="{y + .5}">{n}</text></g>')


def walk_svg() -> str:
    W_, H_ = 760, 540
    out = [f'<svg class="scene walk-scene" id="walk-svg" viewBox="0 {-HEADROOM} {W_} {H_ + HEADROOM}" role="img" '
           'aria-labelledby="walk-svg-title walk-svg-desc">',
           '<title id="walk-svg-title">Protocol walkthrough (paper Figure 1)</title>',
           '<desc id="walk-svg-desc">Client 1, the master client, top left; Clients 2 to 4 bottom left; the parameter '
           'server in the cloud top right with the global model and the optimizer; Client 5, which fails and is '
           'restored, bottom right. Every link is opened by the client.</desc>',
           defs("w")]
    x, y, w, h = PS
    # PS2 (multi-PS), hidden unless toggled
    qx, qy, qw, qh = PS2
    out.append(f'<g class="actor" id="w-ps2" data-actor="ps2" visibility="hidden">'
               f'<path class="allreduce" id="w-ar" d="M{qx + 63} {qy + 6} V{y + h + 4}" marker-start="url(#w-ah)" marker-end="url(#w-ah)"/>'
               f'<path class="ps-cloud" d="{small_cloud(qx, qy, qw, qh)}"/>'
               f'<text x="{qx + qw / 2}" y="{qy + 50}" text-anchor="middle" font-size="12" class="t-strong">PS rank 1</text>'
               f'<text x="{qx + qw / 2}" y="{qy + 68}" text-anchor="middle" font-size="11" class="t-sub">its own clients</text>'
               f'<text x="{qx + 70}" y="{qy - 18}" font-size="11" class="t-sub" id="w-ar-label">gloo all-reduce</text>'
               '</g>')
    # links (client -> PS direction)
    links = []
    links.append(f'<path class="link actor" data-actor="p-up" id="w-p-up" d="M{C1[0] + C1[2] + 2} 104 H{x - 2}" marker-end="url(#w-ah)"/>')
    links.append(f'<path class="link actor" data-actor="p-c1" id="w-p-c1" d="M{C1[0] + C1[2] + 2} 160 H{x - 2}" marker-end="url(#w-ah)"/>')
    links.append(firewall(C1[0] + C1[2] + 14, 104, angle=90))
    links.append(firewall(C1[0] + C1[2] + 14, 160, angle=90))
    ends = {"c2": (466, y + h), "c3": (494, y + h), "c4": (522, y + h)}
    for cid, title, wx in WK:
        sx, sy = wx + WKW / 2, WKY
        ex, ey = ends[cid]
        links.append(f'<path class="link actor" data-actor="p-{cid}" id="w-p-{cid}" d="M{f(sx)} {sy - 2} L{ex} {ey + 2}" marker-end="url(#w-ah)"/>')
        ang = math.degrees(math.atan2(ey - sy, ex - sx))
        links.append(firewall(sx + (ex - sx) * 0.06, sy + (ey - sy) * 0.06, angle=ang + 90))
    c5x = 660
    links.append(f'<path class="link actor" data-actor="p-c5" id="w-p-c5" d="M{c5x} {C5[1] - 2} V{y + h + 2}" marker-end="url(#w-ah)"/>')
    links.append(firewall(c5x, C5[1] - 12, angle=0))
    links.append(f'<path class="link-dash actor" data-actor="p-r5" id="w-p-r5" d="M{x + w - 14} {y + h + 2} Q{W_ - 2} 300 {C5[0] + C5[2] - 24} {C5[1] - 2}" marker-end="url(#w-ahd)"/>')
    # step 2 trail (dotted, shown during the chunked upload)
    links.append(f'<path class="trail" id="w-trail" d="M{C1[0] + C1[2] + 2} 104 H{x - 2}" opacity="0"/>')
    out.append('<g id="w-links">' + "".join(links) + "</g>")
    # PS
    out.append(f'<g class="actor" id="w-ps" data-actor="ps"><path class="ps-cloud" d="{cloud_path(x, y, w, h)}"/>'
               f'<text x="{x + w / 2}" y="{y + 78}" text-anchor="middle" font-size="13" class="t-sub">parameter server · AWS EC2</text>'
               f'<rect class="ps-box" x="{x + 22}" y="{y + 92}" width="146" height="62" rx="7"/>'
               f'<rect class="ps-fill" id="w-ps-fill" x="{x + 23}" y="{y + 93}" width="144" height="60" rx="6" opacity="0"/>'
               f'<text x="{x + 95}" y="{y + 116}" text-anchor="middle" font-size="12" class="t-sub">model parameters</text>'
               f'<text x="{x + 95}" y="{y + 140}" text-anchor="middle" font-size="16" class="t-strong" id="w-theta">Θ (v0)</text>'
               f'<rect class="ps-box" x="{x + 176}" y="{y + 92}" width="120" height="62" rx="7"/>'
               f'<text x="{x + 236}" y="{y + 116}" text-anchor="middle" font-size="11" class="t-sub">gradient optimizer</text>'
               f'<text x="{x + 236}" y="{y + 140}" text-anchor="middle" font-size="14" id="w-opt">SGD · lr 1</text>'
               f'<rect class="badge-bg" id="w-phase-bg" x="{x + 56}" y="{y + 166}" width="200" height="26" rx="13"/>'
               f'<text class="badge-text" id="w-phase" x="{x + 156}" y="{y + 183.5}" text-anchor="middle">RECEIVING</text>'
               f'<g id="w-timer" opacity="0"><circle class="timer-bg" cx="{x + w - 26}" cy="{y + 179}" r="10"/>'
               f'<circle class="timer" id="w-timer-arc" cx="{x + w - 26}" cy="{y + 179}" r="10" stroke-dasharray="62.8" stroke-dashoffset="62.8" transform="rotate(-90 {x + w - 26} {y + 179})"/></g>'
               '</g>')
    # clients
    out.append(client_card("c1", *C1, "Client 1", "master · worker 0", master=True))
    for cid, title, wx in WK:
        out.append(client_card(cid, wx, WKY, WKW, WKH, title, "worker"))
    out.append(client_card("c5", *C5, "Client 5", "worker"))
    # relaunch arc (step 5)
    rx0, ry0 = C5[0] + 30, C5[1] - 8
    out.append(f'<path class="relaunch" id="w-relaunch" d="M{rx0} {ry0} C{rx0 + 10} {ry0 - 70} {rx0 + 120} {ry0 - 70} {rx0 + 130} {ry0 - 6}" '
               f'marker-end="url(#w-ahk)" opacity="0" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100"/>')
    out.append(f'<text id="w-relaunch-label" x="{rx0 - 6}" y="{ry0 - 52}" font-size="12" class="t-mono" text-anchor="end" opacity="0">--restore_from_failure</text>')
    # step numbers, as in Figure 1
    out.append(step_num(1, 30, 216))
    out.append(step_num(2, 334, 88))
    out.append(step_num(3, 300, 300))
    out.append(step_num(4, 334, 178))
    out.append(step_num(5, 512, 380))
    out.append(step_num(6, 722, 262))
    # packets
    pk = []
    for cid in ["c1", "c2", "c3", "c4", "c5"]:
        pk.append(packet(f"w-d-{cid}", "d", "Δ", qtag=True))
        pk.append(packet(f"w-t-{cid}", "t", "Θ", qtag=True))
        pk.append(packet(f"w-k-{cid}", "c", "✓", w=20, h=16))
    pk.append(packet("w-neg", "c", "?", w=20, h=16))
    for i in range(8):
        pk.append(packet(f"w-ch{i}", "t", "", w=10, h=10))
    out.append('<g id="w-packets">' + "".join(pk) + "</g>")
    out.append("</svg>")
    s = "\n".join(out)
    # the relaunch arc needs a dark arrowhead
    s = s.replace("</defs>", '  <marker id="w-ahk" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5L0 10z" fill="var(--text)"/></marker>\n  </defs>', 1)
    return s


# ------------------------------------------------------------ abandoned pipeline
def pipeline_svg() -> str:
    W_, H_ = 560, 190
    out = [f'<svg class="scene" viewBox="0 0 {W_} {H_}" role="img" aria-labelledby="pipe-t">',
           '<title id="pipe-t">The abandoned design: pipeline stages on different clusters, joined peer to peer, '
           'blocked by inbound firewalls</title>', defs("p")]
    xs = [16, 206, 396]
    for i, x0 in enumerate(xs):
        out.append(f'<rect class="card-bg" x="{x0}" y="40" width="148" height="104" rx="9"/>'
                   f'<text x="{x0 + 74}" y="64" text-anchor="middle" font-size="13" class="t-strong">Cluster {i + 1}</text>'
                   f'<text x="{x0 + 74}" y="82" text-anchor="middle" font-size="11.5" class="t-sub">stage {i + 1}: layers</text>')
        for g in range(4):
            out.append(f'<rect x="{x0 + 22 + g * 27}" y="96" width="21" height="16" rx="3" fill="var(--surface-2)" stroke="var(--line)"/>')
        out.append(f'<text x="{x0 + 74}" y="132" text-anchor="middle" font-size="11" class="t-sub">AllReduce inside</text>')
    for i in range(2):
        x0 = xs[i] + 150
        x1 = xs[i + 1] - 2
        out.append(f'<path class="link" d="M{x0} 76 H{x1}" marker-end="url(#p-ah)"/>'
                   f'<path class="link" d="M{x1} 112 H{x0}" marker-end="url(#p-ah)"/>')
        out.append(f'<rect class="wall" fill="url(#p-brick)" x="{x1 - 14}" y="62" width="10" height="64" rx="2"/>')
        out.append(f'<g transform="translate({(x0 + x1) / 2 - 7} 22)"><line class="x-mark" x1="0" y1="0" x2="12" y2="12"/><line class="x-mark" x1="12" y1="0" x2="0" y2="12"/></g>')
    out.append(f'<text x="{W_ / 2}" y="176" text-anchor="middle" font-size="12" class="t-sub">activations forward, gradients backward: every hop needs an inbound connection</text>')
    out.append("</svg>")
    return "\n".join(out)


# ----------------------------------------------------------------- micro scenes
# The three micro scenes share one 320 x 170 viewBox, so they show at the same size. Every label stays inside it
# with >= 6 units to each edge and clear of every line and packet, measured with DejaVu Sans / DejaVu Sans Mono
# (the local fallbacks and the widest common faces), for every string why.js writes into it.
# C1: the left column (title, GPU names, bars) starts at x = 8, so that the longest title why.js shows ("synchronous:
# everyone waits for the slowest", 304 units) keeps 8 units to both edges; the time axis of why.js c1() spans the
# bar's width (why.js reads it from the drawn bar).
M1_BAR_X, M1_BAR_W = 8, 250


def micro_c1() -> str:
    W_, H_ = 320, 170
    out = [f'<svg class="scene" id="m1-svg" viewBox="0 0 {W_} {H_}" role="img" aria-labelledby="m1-t">',
           '<title id="m1-t">Three GPUs finish a step at different speeds. With a synchronous barrier the fast ones '
           'wait (hatched); decoupled, they keep training.</title>', defs("m1")]
    x0, bw = M1_BAR_X, M1_BAR_W
    out.append(f'<text x="{x0}" y="18" font-size="12" class="t-strong" id="m1-mode">synchronous: wait at the barrier</text>')
    gpus = [("A100 · BF16", "", 1.0), ("RTX 4090 · 24 GB", "alt", 0.62), ("V100 · 32 GB", "alt2", 0.42)]
    for i, (name, cls, _) in enumerate(gpus):
        y = 34 + i * 42
        out.append(f'<text x="{x0}" y="{y + 12}" font-size="11.5">{name}</text>')
        out.append(f'<rect class="gpu-bg" x="{x0}" y="{y + 18}" width="{bw}" height="14" rx="3"/>')
        out.append(f'<rect class="wait" fill="url(#m1-wait)" id="m1-w{i}" x="{x0}" y="{y + 18}" width="0" height="14" rx="3"/>')
        out.append(f'<rect class="gpu-fill {cls}" id="m1-g{i}" x="{x0}" y="{y + 18}" width="0" height="14" rx="3"/>')
        # the step count, 8 units after the bar; its widest string ("0 steps", 46.3 units) ends 7.7 inside the edge
        out.append(f'<text x="{x0 + bw + 8}" y="{y + 30}" font-size="11" class="t-sub t-mono" id="m1-n{i}">0</text>')
    bx = f(x0 + bw * 2.7 / 3.0)   # the barrier: where the V100 (2.7 s per step in why.js) finishes its step
    out.append(f'<line class="barrier" id="m1-bar" x1="{bx}" y1="46" x2="{bx}" y2="162"/>')
    out.append("</svg>")
    return "\n".join(out)


# A hand-traced sketch of the smoothed series of the paper's Figure 6 (shape only).
WISC_SHAPE = [112, 140, 146, 132, 106, 108, 130, 122, 126, 144, 128, 110, 116, 160, 194, 210, 192, 186, 168,
              160, 176, 152, 140, 134, 168, 162, 140, 120, 154, 118, 92, 104, 132, 150, 112, 102, 146]
OSU_SHAPE = [7, 9, 10, 9.5, 9, 9.2, 9.6, 9.4, 9.8, 10, 9.6, 9, 8.6, 8.8, 9.2, 9.4, 9.6, 9.8, 9.6, 9.4, 9.8,
             10, 10.2, 10.4, 10.6, 10.6]


def micro_c2() -> str:
    W_, H_ = 320, 170
    out = [f'<svg class="scene" id="m2-svg" viewBox="0 0 {W_} {H_}" role="img" aria-labelledby="m2-t">',
           '<title id="m2-t">Two links to the cloud: OSU steady near 10 seconds, UW–Madison slow and jittery, '
           'with a latency sketch after the paper\'s Figure 6.</title>', defs("m2")]
    # links with packets
    out.append('<text x="10" y="18" font-size="11.5" class="t-strong">OSU</text>')
    out.append('<path class="link" id="m2-l0" d="M60 14 H190" marker-end="url(#m2-ah)"/>')
    out.append('<text x="10" y="48" font-size="11.5" class="t-strong">UW–Madison</text>')
    # the link starts 14 units after the label (it ends at 92), so a packet at the start (16 wide) clears it by 6
    out.append('<path class="link" id="m2-l1" d="M106 44 H190" marker-end="url(#m2-ah)"/>')
    out.append(f'<path class="ps-cloud" d="{small_cloud(196, 2, 70, 54)}"/>')
    out.append('<text x="231" y="44" text-anchor="middle" font-size="10" class="t-sub">AWS</text>')
    for i in range(3):
        out.append(packet(f"m2-p0{i}", "d", "Δ", w=16, h=13))
        out.append(packet(f"m2-p1{i}", "d", "Δ", w=16, h=13))
    # sparkline, two small multiples sharing the time axis; the value labels sit 6 units after the plot, and the
    # wider one ("2 min", 28.4 units) ends 7.6 inside the edge
    x0, x1 = 44, 278
    def path(vals, y0, y1, vmax):
        n = len(vals)
        pts = []
        for i, v in enumerate(vals):
            px = x0 + (x1 - x0) * i / (n - 1)
            py = y1 - (y1 - y0) * v / vmax
            pts.append(f"{f(px)} {f(py)}")
        return "M" + " L".join(pts)
    out.append('<text x="10" y="84" font-size="10.5" class="t-sub">OSU</text>')
    out.append(f'<line class="spark-axis" x1="{x0}" y1="96" x2="{x1}" y2="96"/>')
    out.append(f'<path class="spark-osu" d="{path(OSU_SHAPE, 72, 96, 20)}"/>')
    out.append(f'<text x="{x1 + 6}" y="88" font-size="10" class="t-sub">10 s</text>')
    out.append('<text x="10" y="116" font-size="10.5" class="t-sub">UW</text>')
    out.append(f'<line class="spark-axis" x1="{x0}" y1="160" x2="{x1}" y2="160"/>')
    ref_y = 160 - (160 - 104) * 120 / 240
    out.append(f'<line class="spark-ref" x1="{x0}" y1="{f(ref_y)}" x2="{x1}" y2="{f(ref_y)}"/>')
    out.append(f'<text x="{x1 + 6}" y="{f(ref_y + 3)}" font-size="10" class="t-sub">2 min</text>')
    out.append(f'<path class="spark-wisc" d="{path(WISC_SHAPE, 104, 160, 240)}"/>')
    out.append("</svg>")
    return "\n".join(out)


def micro_c3() -> str:
    W_, H_ = 320, 170
    out = [f'<svg class="scene" id="m3-svg" viewBox="0 0 {W_} {H_}" role="img" aria-labelledby="m3-t">',
           '<title id="m3-t">A campus firewall: unsolicited inbound connections bounce off; the outbound gRPC '
           'stream opened by the client passes.</title>', defs("m3")]
    # "campus GPUs" at 10 (not 10.5) units clears a packet leaving the card on the stream by 3.6 units
    out.append('<rect class="card-bg" x="10" y="44" width="92" height="84" rx="8"/>'
               '<text x="56" y="70" text-anchor="middle" font-size="12" class="t-strong">client</text>'
               '<text x="56" y="88" text-anchor="middle" font-size="10" class="t-sub">campus GPUs</text>'
               '<text x="56" y="118" text-anchor="middle" font-size="10" class="t-sub">behind NAT</text>')
    # the wall ends at 147 and its label sits under it, 7 units above the bottom edge
    out.append('<rect class="wall" fill="url(#m3-brick)" x="132" y="20" width="16" height="127" rx="2"/>')
    out.append('<text x="140" y="161" text-anchor="middle" font-size="10" class="t-sub">firewall</text>')
    out.append(f'<path class="ps-cloud" d="{small_cloud(226, 50, 86, 70)}"/>')
    out.append('<text x="269" y="104" text-anchor="middle" font-size="11" class="t-strong">AWS</text>')
    out.append('<path class="out-stream" id="m3-out" d="M102 74 H226" marker-end="url(#m3-ah)"/>')
    # above the packets that ride the stream (13 units tall, centred on y = 74)
    out.append('<text x="190" y="61" font-size="10" class="t-mono" text-anchor="middle">gRPC :port</text>')
    # the inbound path runs high enough that its packet passes above "inbound: blocked"
    out.append('<path class="in-arrow" id="m3-in" d="M300 133 C250 143 190 139 152 131"/>')
    out.append('<text x="230" y="160" font-size="10" class="t-sub" text-anchor="middle">inbound: blocked</text>')
    out.append(packet("m3-pin", "c", "✕", w=18, h=14))
    out.append(packet("m3-pout0", "t", "Θ", w=16, h=13))
    out.append(packet("m3-pout1", "d", "Δ", w=16, h=13))
    out.append("</svg>")
    return "\n".join(out)


def main():
    tpl = TPL.read_text(encoding="utf-8")
    # pipeline_svg() (the first, pipeline-parallel design) is not on the page
    parts = {"HERO_SVG": hero_svg(), "WALK_SVG": walk_svg(),
             "M1_SVG": micro_c1(), "M2_SVG": micro_c2(), "M3_SVG": micro_c3()}
    for k, v in parts.items():
        marker = f"<!--@{k}-->"
        if marker not in tpl:
            sys.exit(f"missing marker {marker}")
        tpl = tpl.replace(marker, v)
    left = re.findall(r"<!--@[A-Z0-9_]+-->", tpl)
    if left:
        sys.exit(f"unreplaced markers {left}")
    OUT.write_text(tpl, encoding="utf-8")
    print("wrote", OUT, len(tpl), "bytes")


if __name__ == "__main__":
    main()
