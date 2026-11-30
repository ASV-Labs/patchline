#!/bin/bash
# Shared by the Patchline cron wrappers. macOS has no flock(1), so the lock is an atomic mkdir.
# One lock covers collect, prepare and publish: two of them never touch patchline-data at once.
PL_LOCK="${PL_LOCK:-$HOME/.patchline-work/lock}"

pl_lock() {  # pl_lock <name> <wait_seconds>; returns 1 if the lock could not be taken
  local name=$1 wait=${2:-0} t=0
  mkdir -p "$(dirname "$PL_LOCK")"
  while ! mkdir "$PL_LOCK" 2>/dev/null; do
    # stale after 45 minutes (no job runs that long; a crash or reboot leaves the dir behind)
    if [ -n "$(find "$PL_LOCK" -maxdepth 0 -mmin +45 2>/dev/null)" ]; then
      echo "patchline: removed a stale lock held by $(cat "$PL_LOCK/owner" 2>/dev/null || echo unknown)"
      rm -rf "$PL_LOCK"; continue
    fi
    [ "$t" -ge "$wait" ] && return 1
    sleep 5; t=$((t + 5))
  done
  echo "$name pid $$ $(date -u +%FT%TZ)" > "$PL_LOCK/owner"
  trap 'rm -rf "$PL_LOCK"' EXIT
  return 0
}

pl_sync() {  # pl_sync <repo dir>: bring a checkout up to date without ever getting stuck on --ff-only
  local d=$1
  git -C "$d" fetch -q origin 2>/dev/null || { echo "patchline: fetch failed for $(basename "$d") (network?)"; return 1; }
  if git -C "$d" rebase --autostash -q origin/main >/dev/null 2>&1; then return 0; fi
  git -C "$d" rebase --abort >/dev/null 2>&1
  echo "patchline: $(basename "$d") has local commits that conflict with origin/main; left as is. Resolve by hand: git -C $d status"
  return 1
}
