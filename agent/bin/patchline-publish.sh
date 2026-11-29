#!/bin/bash
# Hermes no-agent cron job 3/3. Silent when the run published and the Worker accepted it.
set -u
[ -f "$HOME/.config/patchline/env" ] && . "$HOME/.config/patchline/env"
. "$HOME/patchline/agent/bin/_common.sh"
: "${PATCHLINE_WRITE_OUTPUT_DIR:?set PATCHLINE_WRITE_OUTPUT_DIR in ~/.config/patchline/env}"
pl_lock publish 600 || { echo "patchline publish skipped: lock held for 10 minutes ($(cat "$PL_LOCK/owner" 2>/dev/null))"; exit 0; }
# publish.py waits up to 12 minutes for a slow writer reply, then publishes with data-only copy.
out=$(python3 "$HOME/patchline/agent/publish.py" --data "$HOME/patchline-data" --work "$HOME/.patchline-work" \
      --output-dir "$PATCHLINE_WRITE_OUTPUT_DIR" --wait-for-reply 720 2>&1)
rc=$?
if [ $rc -ne 0 ] || ! echo "$out" | tail -1 | grep -q '"signal": \[200'; then
  echo "patchline publish needs attention (exit $rc):"
  echo "$out" | tail -5
fi
exit 0
