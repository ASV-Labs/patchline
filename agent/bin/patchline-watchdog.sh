#!/bin/bash
# No-agent watchdog (runs in Jarvis's own profile, hourly). Silent when all is well; any output is an alert.
#  1. patchline-data has a commit in the last 7 hours (the agent is running)
#  2. the site's main pages answer 200 (the /today and /sponsor outage on Nov 29 passed /healthz)
#  3. after 07:00 Pacific, today's brief exists in the data repo
set -u
SITE=https://patchline.asv-labs.com
last=$(curl -fsS "https://api.github.com/repos/ASV-Labs/patchline-data/commits?per_page=1" | python3 -c "import json,sys;print(json.load(sys.stdin)[0]['commit']['committer']['date'])" 2>/dev/null) || { echo "patchline watchdog: GitHub check failed"; last=""; }
if [ -n "$last" ]; then
  age=$(python3 -c "import datetime as d,sys;t=d.datetime.fromisoformat(sys.argv[1].replace('Z','+00:00'));print(int((d.datetime.now(d.timezone.utc)-t).total_seconds()//3600))" "$last")
  [ "$age" -ge 7 ] && echo "patchline watchdog: no agent commit for ${age}h (last $last). Check the patchline Hermes profile on the mini."
fi
bad=""
for p in / /today /library /stack-watch /log /sponsor /about /privacy /rss.xml /healthz; do
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$SITE$p?watchdog=1")
  [ "$code" = "200" ] || bad="$bad $p=$code"
done
[ -n "$bad" ] && echo "patchline watchdog: pages not answering 200:$bad"
hour=$(TZ=America/Los_Angeles date +%H); today=$(TZ=America/Los_Angeles date +%F)
if [ "$((10#$hour))" -ge 7 ]; then
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "https://raw.githubusercontent.com/ASV-Labs/patchline-data/main/briefs/$today.json")
  [ "$code" = "200" ] || echo "patchline watchdog: no brief for $today yet (raw.githubusercontent answered $code). The morning run may have failed."
fi
exit 0
