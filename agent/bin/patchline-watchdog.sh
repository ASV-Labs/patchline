#!/bin/bash
# No-agent watchdog (runs in Jarvis's own profile, hourly). Alerts if patchline-data has no commit for 7 hours.
last=$(curl -fsS "https://api.github.com/repos/ASV-Labs/patchline-data/commits?per_page=1" | python3 -c "import json,sys;print(json.load(sys.stdin)[0]['commit']['committer']['date'])" 2>/dev/null) || { echo "patchline watchdog: GitHub check failed"; exit 0; }
age=$(python3 -c "import datetime as d,sys;t=d.datetime.fromisoformat(sys.argv[1].replace('Z','+00:00'));print(int((d.datetime.now(d.timezone.utc)-t).total_seconds()//3600))" "$last")
[ "$age" -ge 7 ] && echo "patchline watchdog: no agent commit for ${age}h (last $last). Check the patchline Hermes profile on the mini."
exit 0
