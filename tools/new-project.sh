#!/usr/bin/env bash
# new-project.sh — instantiate the Cronologia template into a new project directory.
#
# Usage: ./new-project.sh [--offline] [--hosted] /path/to/new-repo "#1e4f8f" "#12365f" "#e1eaf6"
#        (accent, accent-dark, accent-soft — pick a distinct identity per subject;
#        since core#118 the dark shade and the tint derive from the accent in
#        browsers with relative colour syntax, and these two are the fallback)
#
# --hosted: the project will live in the portal's repository, as
#        cronologia.github.io/projects/<id> (ADR-0012). Two differences:
#        the shared skills are not copied (the portal's own copy serves it), and
#        AGENTS.md gives the portal's build commands and says where docs/ goes.
#
# After running: write data/chronology.json (see template/data example and any
# sibling project), README.md, AGENTS.md and context.md; then
#   node scripts/validate-data.js && node build.js && node --test
# Operational order that avoids the traps we hit in July 2026:
#   1. Create the GitHub repo EMPTY, push with `main` as the first branch.
#   2. Only then enable Pages (Source: GitHub Actions) — the github-pages
#      environment pins its allowed branch to the default branch at enable time.
# That is the whole of it; there is no second switch. The ENABLE_PAGES variable
# this script used to tell you to set was removed — with Pages on and the
# variable unset, runs reported success while the deploy silently skipped.
#
# The template and the skills are copied from THIS core checkout, and a new
# repo's CI checks them against core main. A stale checkout therefore ships a
# repo whose very first deploy fails (kofc, 2026-08-10: cronologia/core#94) -
# and the local `sync-skills.py --check` cannot catch it, since it compares
# against the same stale source. So the script refuses to run from a checkout
# that is behind origin/main. Pass --offline to skip the check (no network).
set -euo pipefail
OFFLINE=0; HOSTED=0
while :; do
  case "${1:-}" in
    --offline) OFFLINE=1; shift ;;
    --hosted) HOSTED=1; shift ;;
    *) break ;;
  esac
done
DEST="$1"; ACCENT="${2:-#3b4257}"; DARK="${3:-#23283a}"; SOFT="${4:-#e8eaef}"
HERE="$(dirname "$0")"
if [ "$OFFLINE" = 0 ]; then
  git -C "$HERE" fetch -q origin main
  if ! git -C "$HERE" merge-base --is-ancestor origin/main HEAD; then
    echo "error: this core checkout is behind origin/main; the new repo would vendor a stale" >&2
    echo "template and stale skills, and its first CI run would fail (core#94)." >&2
    echo "Run: git -C \"$HERE/..\" pull --ff-only origin main   (or pass --offline to skip)" >&2
    exit 1
  fi
fi
SRC="$HERE/../template"
mkdir -p "$DEST"
cp -r "$SRC/." "$DEST/"
sed -i "s/__ACCENT__/$ACCENT/; s/__ACCENT_DARK__/$DARK/; s/__ACCENT_SOFT__/$SOFT/" "$DEST/src/styles.css"

# Vendor the shared skills. An agent working inside the new repo only discovers
# skills that live in that checkout, so a repo bootstrapped without them sits
# outside the sourcing discipline entirely — which is what happened to the eight
# repos of 2026-08-05 (cronologia/core#85). The workflow's skill drift check
# fails a repo whose vendored copies are missing, so this is not optional.
if [ "$HOSTED" = 1 ]; then
  python3 - "$DEST" <<'PY'
import pathlib, sys
dest = pathlib.Path(sys.argv[1]).resolve()
guide, slug = dest / "AGENTS.md", dest.name
text = guide.read_text(encoding="utf-8")
for old, new in [
    ("compiles it into static HTML served by GitHub Pages.\n",
     "compiles it into static HTML served by GitHub Pages. The project is hosted in\n"
     f"the portal's repository, in `projects/{slug}/`: see `projects/README.md` there.\n"
     f"While it is hosted, `docs/` is not committed, and the published copy is the\nportal's `/{slug}/`.\n"),
    ("Change `data/chronology.json`, run\n   `node build.js`, commit the regenerated `docs/` in the same change.\n",
     "Change `data/chronology.json`, then run\n"
     "   `node build-projects.js && node build-chronology.js && node build-index.js`\n"
     "   from the portal's root and commit the result with the data. `docs/` is\n"
     f"   ignored here: the published copy is `/{slug}/` at the root.\n"),
    ("CI fails if `docs/` drifts.", f"CI (`projects.yml` at the root) fails if `/{slug}/` drifts."),
]:
    if text.count(old) != 1:
        sys.exit(f"error: AGENTS.md no longer has the text --hosted rewrites: {old!r}")
    text = text.replace(old, new)
guide.write_text(text, encoding="utf-8")
PY
  echo "Template instantiated in $DEST (accent $ACCENT); it uses the portal's skills."
else
  python3 "$HERE/sync-skills.py" "$DEST"
  echo "Template instantiated in $DEST (accent $ACCENT), shared skills vendored."
fi
echo "Now write data/chronology.json and the docs."
