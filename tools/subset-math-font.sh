#!/usr/bin/env bash
# Regenerate the two math fonts of the site from Latin Modern Math 1.959 (GUST e-foundry), in one run:
#   site/assets/font/gdlt-math.woff2       "GDLT Math": the subset that sets the MathML of index.html and the
#                                          regular Greek of the SVG scenes and the player
#   site/assets/font/gdlt-math-bold.woff2  "GDLT Math Bold": the font's bold upright Greek (U+1D6A8-1D6DF)
#                                          moved onto the plain Greek code points, for the bold scene labels
#
#   tools/subset-math-font.sh                     # source: the TeX Live 2025 copy of the font
#   LM_MATH=/path/to/latinmodern-math.otf tools/subset-math-font.sh
#
# Needs fontTools with brotli in the project venv (.venv/bin/pyftsubset). The GUST Font License asks that
# a modified version (a subset is one) not carry the original font names, so the families are renamed
# "GDLT Math" and "GDLT Math Bold". The license text is site/assets/font/LICENSE.txt; site/assets/font/NOTICE.txt
# says what was changed. The head timestamp of the source is kept, so a run on the same source and fontTools
# writes the same bytes.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LM_MATH="${LM_MATH:-/usr/local/texlive/2025/texmf-dist/fonts/opentype/public/lm-math/latinmodern-math.otf}"
PYFTSUBSET="$ROOT/.venv/bin/pyftsubset"
PYTHON="$ROOT/.venv/bin/python"
OUT="$ROOT/site/assets/font/gdlt-math.woff2"
OUT_BOLD="$ROOT/site/assets/font/gdlt-math-bold.woff2"

# ASCII, the Greek and the mathematical alphanumerics the site uses, and the operators of Algorithm 1
UNICODES="U+0020-007E,U+00B7,U+00D7,U+0391-03A9,U+03B1-03C9,U+03D1,U+03D5,U+03F5,U+2026,U+2032,U+2061-2064,U+2190,U+2192,U+2194,U+2208,U+2211,U+2212,U+2248,U+2254,U+22C5,U+210E,U+1D434-1D467,U+1D670-1D6A3,U+1D6A8-1D755"
# Characters that may sit in a sub- or superscript: digits, Latin, italic Latin, the prime. Browsers set
# scripts with their OpenType 'ssty' alternates (the 7 pt and 5 pt designs of Computer Modern); the font
# has them for nearly every glyph, and keeping all of them (pyftsubset's layout closure) makes the file
# 120 KB instead of about 75 KB. So the closure is off and only these characters' alternates are added.
SCRIPT_UNICODES="U+0030-0039,U+0041-005A,U+0061-007A,U+1D434-1D467,U+210E,U+2032"

if [[ ! -f "$LM_MATH" ]]; then
  echo "error: Latin Modern Math not found at $LM_MATH (set LM_MATH to latinmodern-math.otf)" >&2
  exit 1
fi
if [[ ! -x "$PYFTSUBSET" ]]; then
  echo "error: $PYFTSUBSET is missing; install it once with:" >&2
  echo "  $ROOT/.venv/bin/python -m pip install fonttools brotli" >&2
  exit 1
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# the 'ssty' alternates (glyph names) of SCRIPT_UNICODES in the source
SSTY_GLYPHS="$("$PYTHON" -I - "$LM_MATH" "$SCRIPT_UNICODES" <<'PY'
import sys

from fontTools.subset import parse_unicodes
from fontTools.ttLib import TTFont

font = TTFont(sys.argv[1])
cmap = font.getBestCmap()
gsub = font["GSUB"].table
lookups = {i for fr in gsub.FeatureList.FeatureRecord if fr.FeatureTag == "ssty" for i in fr.Feature.LookupListIndex}
base = {cmap[cp] for cp in parse_unicodes(sys.argv[2]) if cp in cmap}
alts = set()
for i in lookups:
    for st in gsub.LookupList.Lookup[i].SubTable:
        st = getattr(st, "ExtSubTable", st)
        for glyph, targets in (getattr(st, "alternates", None) or {}).items():
            if glyph in base:
                alts.update(targets)
        for glyph, target in (getattr(st, "mapping", None) or {}).items():
            if glyph in base:
                alts.add(target)
if not alts:
    sys.exit("no 'ssty' alternates found in the source")
print(",".join(sorted(alts)))
PY
)"

"$PYFTSUBSET" "$LM_MATH" \
  --unicodes="$UNICODES" \
  --glyphs="$SSTY_GLYPHS" \
  --layout-features='*' \
  --no-layout-closure \
  --flavor=woff2 \
  --no-hinting \
  --drop-tables+=FFTM \
  --name-IDs='*' --name-legacy --name-languages='*' \
  --output-file="$tmp/subset.woff2"

mkdir -p "$(dirname "$OUT")"

UNICODES="$UNICODES" SSTY_GLYPHS="$SSTY_GLYPHS" "$PYTHON" -I - "$LM_MATH" "$tmp/subset.woff2" "$OUT" <<'PY'
import os
import sys

from fontTools.subset import parse_unicodes
from fontTools.ttLib import TTFont

src_path, tmp_path, out_path = sys.argv[1:4]
FAMILY, PS_NAME = "GDLT Math", "GDLTMath-Regular"
UNIQUE = "GDLTMath-Regular; subset of Latin Modern Math 1.959"

wanted = sorted(set(parse_unicodes(os.environ["UNICODES"])))
src_cmap = TTFont(src_path, lazy=True).getBestCmap()
in_source = [cp for cp in wanted if cp in src_cmap]

font = TTFont(tmp_path, recalcTimestamp=False)
# rename the family; IDs 0 (copyright), 13/14 (license) and every other record stay as they are
for rec in font["name"].names:
    if rec.nameID in (1, 4, 16):
        rec.string = FAMILY
    elif rec.nameID == 6:
        rec.string = PS_NAME
    elif rec.nameID == 3:
        rec.string = UNIQUE
# the CFF table carries the same names; OpenType wants its FontName to equal name ID 6
if "CFF " in font:
    cff = font["CFF "].cff
    cff.fontNames = [PS_NAME]
    top = cff.topDictIndex[0]
    top.FamilyName = FAMILY
    top.FullName = FAMILY
font.flavor = "woff2"
font.save(out_path)

# check the file that was written
out = TTFont(out_path)
assert out.flavor == "woff2", "output is not woff2"
assert "MATH" in out, "MATH table missing in the subset"
math = out["MATH"].table
assert math.MathConstants is not None and math.MathVariants is not None, "MATH table incomplete"
out_cmap = out.getBestCmap()
missing = [cp for cp in in_source if cp not in out_cmap]
assert not missing, "missing in the subset: " + " ".join(f"U+{cp:04X}" for cp in missing)
ssty = os.environ["SSTY_GLYPHS"].split(",")
order = set(out.getGlyphOrder())
assert all(g in order for g in ssty), "'ssty' alternates missing in the subset"
assert any(fr.FeatureTag == "ssty" for fr in out["GSUB"].table.FeatureList.FeatureRecord), "'ssty' feature dropped"
names = {r.nameID: r.toUnicode() for r in out["name"].names if r.platformID == 3}
assert names.get(1) == FAMILY and names.get(6) == PS_NAME, "rename failed"
assert "Latin Modern Math" not in (names.get(1), names.get(4), names.get(16)), "old family name left"


def ranges(cps):
    spans, start, prev = [], None, None
    for cp in cps:
        if start is None:
            start = prev = cp
        elif cp == prev + 1:
            prev = cp
        else:
            spans.append((start, prev))
            start = prev = cp
    if start is not None:
        spans.append((start, prev))
    return ", ".join(f"U+{a:04X}" if a == b else f"U+{a:04X}-{b:04X}" for a, b in spans)


size = os.path.getsize(out_path)
absent = [cp for cp in wanted if cp not in src_cmap]
# one summary line for the file
print(f"wrote {os.path.relpath(out_path)}: {size} bytes ({size / 1024:.1f} KiB), "
      f"{len(out.getGlyphOrder())} glyphs, {len(out_cmap)} code points; "
      f"all {len(in_source)} of the {len(wanted)} listed code points that the source has "
      f"(not in the source: {ranges(absent) or 'none'}); {len(ssty)} 'ssty' alternates; "
      f"MATH table kept (ScriptPercentScaleDown {math.MathConstants.ScriptPercentScaleDown}); "
      f"family '{names.get(1)}', PostScript '{names.get(6)}', copyright kept")
if size >= 100 * 1024:
    print(f"warning: {size} bytes is over the 100 KB target", file=sys.stderr)
PY

# The bold face: Latin Modern Math has a real bold upright Greek only on the mathematical bold code points.
# Browsers pick a face by family and weight on the plain Greek code points that the scenes use, so those
# glyphs are copied onto U+0391-03A9 (U+03A2 is unassigned), U+03B1-03C9 and U+03D5. No MATH table and no
# layout features: the file only serves bold SVG and HTML labels through a unicode-range face (base.css).
"$PYTHON" -I - "$LM_MATH" "$OUT_BOLD" <<'PY'
import os
import sys

from fontTools import subset
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables._c_m_a_p import CmapSubtable

src_path, out_path = sys.argv[1:3]
FAMILY, PS_NAME = "GDLT Math Bold", "GDLTMath-Bold"
UNIQUE = "GDLTMath-Bold; bold Greek of Latin Modern Math 1.959"

# plain Greek code point -> mathematical bold code point, same order in both blocks
PAIRS = {0x0391 + i: 0x1D6A8 + i for i in range(25) if 0x0391 + i != 0x03A2}
PAIRS.update({0x03B1 + i: 0x1D6C2 + i for i in range(25)})
PAIRS[0x03D5] = 0x1D6DF

src = TTFont(src_path, recalcTimestamp=False)
src_cmap = src.getBestCmap()
missing = [cp for cp in PAIRS.values() if cp not in src_cmap]
assert not missing, "bold Greek missing in the source: " + " ".join(f"U+{cp:04X}" for cp in missing)

font = TTFont(src_path, recalcTimestamp=False)
opts = subset.Options()
opts.layout_features = []
opts.hinting = False
opts.name_IDs, opts.name_legacy, opts.name_languages = ["*"], True, ["*"]
opts.drop_tables += ["MATH", "GSUB", "GPOS", "GDEF", "FFTM"]
sub = subset.Subsetter(opts)
sub.populate(unicodes=sorted(PAIRS.values()))
sub.subset(font)

# re-encode: every code point is in the BMP now, so one format 4 subtable per Unicode platform is enough
bold_cmap = font.getBestCmap()
mapping = {cp: bold_cmap[bold] for cp, bold in PAIRS.items()}
tables = []
for platform_id, encoding_id in ((0, 3), (3, 1)):
    table = CmapSubtable.newSubtable(4)
    table.platformID, table.platEncID, table.language = platform_id, encoding_id, 0
    table.cmap = dict(mapping)
    tables.append(table)
font["cmap"].tables = tables
font["OS/2"].updateFirstAndLastCharIndex(font)
font["OS/2"].recalcUnicodeRanges(font)

for rec in font["name"].names:
    if rec.nameID in (1, 4, 16):
        rec.string = FAMILY
    elif rec.nameID == 6:
        rec.string = PS_NAME
    elif rec.nameID == 3:
        rec.string = UNIQUE
cff = font["CFF "].cff
cff.fontNames = [PS_NAME]
top = cff.topDictIndex[0]
top.FamilyName = FAMILY
top.FullName = FAMILY
font.flavor = "woff2"
os.makedirs(os.path.dirname(out_path), exist_ok=True)
font.save(out_path)

# check the file that was written
out = TTFont(out_path)
assert out.flavor == "woff2", "output is not woff2"
out_cmap = out.getBestCmap()
missing = [cp for cp in PAIRS if cp not in out_cmap]
assert not missing, "missing in the bold file: " + " ".join(f"U+{cp:04X}" for cp in missing)
extra = sorted(set(out_cmap) - set(PAIRS))
assert not extra, "unexpected code points in the bold file: " + " ".join(f"U+{cp:04X}" for cp in extra)
assert out_cmap[0x0398] == src_cmap[0x1D6AF], "U+0398 does not carry the glyph of U+1D6AF"


def outline(f, glyph):
    pen = DecomposingRecordingPen(f.getGlyphSet())
    f.getGlyphSet()[glyph].draw(pen)
    return pen.value, f["hmtx"][glyph][0]


changed = [f"U+{cp:04X}" for cp, bold in PAIRS.items() if outline(out, out_cmap[cp]) != outline(src, src_cmap[bold])]
assert not changed, "outline or advance differs from the source: " + " ".join(changed)
assert "MATH" not in out, "MATH table left in the bold file"
names = {r.nameID: r.toUnicode() for r in out["name"].names if r.platformID == 3}
assert names.get(1) == FAMILY and names.get(6) == PS_NAME and names.get(3) == UNIQUE, "rename failed"
assert "Latin Modern Math" not in (names.get(1), names.get(4), names.get(16)), "old family name left"
assert out["CFF "].cff.fontNames == [PS_NAME], "CFF FontName not renamed"
assert names.get(0) == {r.nameID: r.toUnicode() for r in src["name"].names if r.platformID == 3}.get(0), \
    "copyright record changed"

size = os.path.getsize(out_path)
# one summary line for the file
print(f"wrote {os.path.relpath(out_path)}: {size} bytes ({size / 1024:.1f} KiB), "
      f"{len(out.getGlyphOrder())} glyphs, {len(out_cmap)} code points; "
      f"U+0391-03A1, U+03A3-03A9, U+03B1-03C9, U+03D5 carry the bold U+1D6A8-1D6DF "
      f"(U+0398 = {out_cmap[0x0398]}), outlines and advances identical to the source; no MATH table; "
      f"family '{names.get(1)}', PostScript '{names.get(6)}', copyright kept")
PY
