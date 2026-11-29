#!/bin/bash
# Hermes no-agent cron job 1/3. Silent on success; any stdout is delivered as an alert.
set -u
P="$HOME/patchline"; D="$HOME/patchline-data"
git -C "$P" pull -q --ff-only >/dev/null 2>&1 || echo "patchline: code pull failed"
git -C "$D" pull -q --ff-only >/dev/null 2>&1 || echo "patchline: data pull failed (local changes or network)"
out=$(python3 "$P/agent/collect.py" --data "$D" --since-days 3 2>&1) || { echo "patchline collect failed:"; echo "$out" | tail -5; }
exit 0
