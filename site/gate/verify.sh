#!/usr/bin/env bash
# Render every page type from a running `wrangler dev` and run the ASV design gate verifier on it.
# Usage: gate/verify.sh [base_url] [path to web-design-intelligence]
set -eu
BASE="${1:-http://127.0.0.1:8788}"; WDI="${2:-$HOME/web-design-intelligence}"
OUT="$(mktemp -d)"; HERE="$(cd "$(dirname "$0")" && pwd)"
ADV="$(curl -s "$BASE/library" | grep -o '/a/GHSA-[a-z0-9-]*' | head -1 || true)"
for pair in "/:index" "/library:library" "/today:today" "$ADV:advisory" "/about:about" "/sponsor:sponsor" "/log:log" "/stack-watch:stack-watch"; do
  curl -sf "$BASE${pair%%:*}" -o "$OUT/${pair##*:}.html"
done
cp "$HERE/../public/styles.css" "$HERE/../public/app.js" "$HERE/design-note.md" "$HERE/wdi-011-score-sheet.md" "$OUT/"
python3 "$WDI/00_Design_Gate/skills/design-gate/scripts/design_gate.py" verify "$OUT" --brands single
