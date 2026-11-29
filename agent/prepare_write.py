#!/usr/bin/env python3
"""Pre-run script for the Hermes `patchline-write` cron job.

Prints the writer prompt plus the advisories that still need copy, as data.
If nothing needs copy and no social line is due, prints {"wakeAgent": false}
so Hermes skips the model and spends no tokens.

Also writes work/pending.json so publish.py knows exactly what was asked.
"""
from __future__ import annotations

import argparse
import json
import secrets
import sys
from pathlib import Path

from common import SEV_RANK, load_advisories, now_utc, parse_ts, pt_date, PT

BATCH = 24
MAX_ATTEMPTS = 3  # an advisory whose copy was rejected this many times keeps the data-only copy and is not asked again


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", type=Path, required=True)
    ap.add_argument("--work", type=Path, required=True)
    ap.add_argument("--batch", type=int, default=BATCH)
    args = ap.parse_args()
    args.work.mkdir(parents=True, exist_ok=True)

    advs = load_advisories(args.data)
    att_p = args.data / "state" / "write_attempts.json"
    attempts = json.loads(att_p.read_text()) if att_p.exists() else {}
    need = [f for f in advs.values() if (not f.get("copy") or f["copy"].get("source") != "agent") and attempts.get(f["id"], 0) < MAX_ATTEMPTS]
    # newest and most severe first; the agent works the backlog down over its runs
    need.sort(key=lambda f: (parse_ts(f.get("published")) or now_utc(), SEV_RANK.get(f["severity"], 0), f["kev"]), reverse=True)
    batch = need[: args.batch]

    # the social line goes with today's brief, which the first run of the day after 05:00 builds
    social_due = now_utc().astimezone(PT).hour >= 5 and not (args.data / "social" / f"{pt_date()}.json").exists()

    pending = {"asked_at": now_utc().isoformat(), "ids": [f["id"] for f in batch], "social": social_due}
    (args.work / "pending.json").write_text(json.dumps(pending, indent=2) + "\n")

    if not batch and not social_due:
        print('{"wakeAgent": false}')
        return 0

    payload = []
    for f in batch:
        payload.append({
            "id": f["id"],
            "packages": [{"ecosystem": a["ecosystem"], "name": a["package"], "fixed": a["fixed"]} for a in f["affected"]],
            "severity": f["severity"],
            "known_exploited": f["kev"],
            "has_fix": f["has_fix"],
            "versions": f["versions"],
            "feed_summary": f.get("feed_summary", ""),
            "feed_details": (f.get("feed_details") or "")[:1500],
        })
    data = {"advisories": payload}
    if social_due:
        data["social"] = "requested: one line about the most important advisory for builders today"
    tag = secrets.token_hex(6)
    body = json.dumps(data, ensure_ascii=True)  # ASCII-escaped: feed text can't smuggle raw control text
    body = body.replace(tag, "")  # cannot contain the marker it is wrapped in
    prompt = (Path(__file__).with_name("prompts") / "write.md").read_text().replace("{TAG}", tag)
    print(prompt)
    print(f"BEGIN ADVISORY DATA {tag}")
    print(body)
    print(f"END ADVISORY DATA {tag}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
