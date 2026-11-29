#!/bin/bash
# Hermes no-agent cron job 1/3. Silent on success; any stdout is delivered as an alert.
set -u
P="$HOME/patchline"; D="$HOME/patchline-data"
. "$P/agent/bin/_common.sh"
pl_lock collect 300 || { echo "patchline collect skipped: another Patchline job held the lock for 5 minutes ($(cat "$PL_LOCK/owner" 2>/dev/null))"; exit 0; }
git -C "$P" pull -q --ff-only >/dev/null 2>&1 || echo "patchline: code pull failed"
pl_sync "$D" || exit 0
out=$(python3 "$P/agent/collect.py" --data "$D" --since-days 3 2>&1) || { echo "patchline collect failed:"; echo "$out" | tail -5; }
exit 0
