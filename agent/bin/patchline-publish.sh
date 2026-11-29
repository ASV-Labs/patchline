#!/bin/bash
# Hermes no-agent cron job 3/3. Silent when the run published and the Worker accepted it.
set -u
[ -f "$HOME/.config/patchline/env" ] && . "$HOME/.config/patchline/env"
: "${PATCHLINE_WRITE_OUTPUT_DIR:?set PATCHLINE_WRITE_OUTPUT_DIR in ~/.config/patchline/env}"
out=$(python3 "$HOME/patchline/agent/publish.py" --data "$HOME/patchline-data" --work "$HOME/.patchline-work" \
      --output-dir "$PATCHLINE_WRITE_OUTPUT_DIR" 2>&1)
rc=$?
if [ $rc -ne 0 ] || ! echo "$out" | tail -1 | grep -q '"signal": \[200'; then
  echo "patchline publish needs attention (exit $rc):"
  echo "$out" | tail -5
fi
exit 0
