#!/usr/bin/env python3
"""Publish step. Script only, no model.

1. Reads the writer's reply (Hermes cron output for the write job), validates
   every item, and applies only valid copy. Rejected items keep data-only copy.
2. Recomputes the deterministic fix prompt for every advisory.
3. Builds index.json, today's brief (morning run), the social draft (morning
   run) and a run record.
4. Commits as the Patchline agent and pushes to patchline-data.
5. Tells the Worker the new commit SHA with a signed request.
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import hmac
import json
import re
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

from common import (PT, SEV_RANK, SITE, URGENCY_LABEL, fix_prompt, load_advisories, now_utc, parse_ts,
                    pt_date, save_advisory, template_copy)
from validate import Reject, extract_json, validate_item, validate_social

AGENT_NAME = "Patchline Agent"
AGENT_EMAIL = "patchline-agent@asv-labs.com"
HERE = Path(__file__).parent


def newest_output(out_dir: Path | None, after: dt.datetime | None) -> Path | None:
    if not out_dir or not out_dir.exists():
        return None
    files = sorted(out_dir.glob("*.md"), key=lambda p: p.stat().st_mtime, reverse=True)
    for p in files:
        if after is None or dt.datetime.fromtimestamp(p.stat().st_mtime, dt.timezone.utc) >= after:
            return p
    return None


def apply_model_output(data: Path, work: Path, out_file: Path | None, advs: dict, rec: dict, writer: str) -> str | None:
    pending_p = work / "pending.json"
    if not pending_p.exists():
        return None
    pending = json.loads(pending_p.read_text())
    rec["asked"] = len(pending.get("ids", []))
    social = None
    if out_file is None:
        if pending.get("ids") or pending.get("social"):
            rec["model"] = {"status": "no-output", "note": "writer produced no reply this run"}
        pending_p.unlink()
        return None
    rec["model"] = {"status": "read", "output_file": out_file.name}
    try:
        obj = extract_json(out_file.read_text(errors="replace"))
        items = obj.get("items", []) if isinstance(obj, dict) else []
        if not isinstance(items, list):
            raise Reject("items is not a list")
    except Reject as e:
        text = out_file.read_text(errors="replace")[:400]
        rec["model"]["status"] = "rejected-whole-reply"
        rec["model"]["reason"] = str(e)
        if not text.strip() or any(k in text.lower() for k in ("error", "unauthorized", "no credentials", "not authenticated", "token", "provider")):
            rec["model"]["status"] = "model-error"
            rec["model"]["reason"] = "writer reply was not JSON; looks like a model or sign-in error: " + " ".join(text.split())[:160]
        pending_p.unlink()
        return None
    asked = set(pending.get("ids", []))
    seen = set()
    for it in items[:50]:
        iid = it.get("id") if isinstance(it, dict) else None
        if iid not in asked or iid in seen:
            rec["rejected"].append({"id": str(iid)[:80], "reason": "not asked for, or duplicate"})
            continue
        seen.add(iid)
        f = advs[iid]
        try:
            copy, notes = validate_item(it, f)
        except Reject as e:
            # keep what was rejected (as data, cut short) so the reason can be checked; it is never published as copy
            sample = {k: str(it.get(k, ""))[:240] for k in ("headline", "plain", "who") if isinstance(it, dict)}
            rec["rejected"].append({"id": iid, "reason": str(e), "text": sample})
            continue
        copy["written_at"] = now_utc().isoformat()
        copy["writer"] = writer
        f["copy"] = copy
        save_advisory(data, f)
        rec["written"].append(iid)
        if notes:
            rec["notes"].append({"id": iid, "notes": notes})
    for iid in sorted(asked - seen):
        rec["rejected"].append({"id": iid, "reason": "no copy returned"})
    # count attempts per advisory, so one the validator keeps rejecting stops taking a batch slot every run
    att_p = data / "state" / "write_attempts.json"
    attempts = json.loads(att_p.read_text()) if att_p.exists() else {}
    for r in rec["rejected"]:
        # only the validator's rejections count; a reply that skipped an item isn't that advisory's fault
        if r["id"] in asked and r.get("reason") not in ("no copy returned", "not asked for, or duplicate"):
            attempts[r["id"]] = attempts.get(r["id"], 0) + 1
    for iid in rec["written"]:
        attempts.pop(iid, None)
    att_p.parent.mkdir(exist_ok=True)
    att_p.write_text(json.dumps(attempts, indent=1, sort_keys=True) + "\n")
    if pending.get("social") and isinstance(obj, dict) and "social" in obj:
        try:
            social = validate_social(obj["social"], None)
        except Reject as e:
            rec["rejected"].append({"id": "social", "reason": str(e)})
    pending_p.unlink()
    return social


def summary_row(f: dict) -> dict:
    c = f["copy"]
    return {
        "id": f["id"],
        "headline": c["headline"],
        "severity": f["severity"],
        "kev": f["kev"],
        "urgency": c["urgency"],
        "published": f.get("published"),
        "first_seen": f.get("first_seen"),
        "packages": [{"ecosystem": a["ecosystem"], "name": a["package"], "layer": a["layer"], "fixed": a["fixed"]} for a in f["affected"]],
        "has_fix": f["has_fix"],
        "agent_written": c.get("source") == "agent",
        "writer": c.get("writer"),
    }


def sort_key(f: dict):
    return (parse_ts(f.get("published")) or now_utc(), SEV_RANK.get(f["severity"], 0))


def build_brief(advs: dict, date: str, hardening: list, social: str | None, since: dt.datetime | None = None) -> tuple[dict, dict]:
    """New = first seen by Patchline since the previous brief (24 hours if there is none) and published in the
    last 30 days. Using first_seen, not the feed's publish date, means an advisory that reaches OSV late, or
    arrives while a run failed, still makes the next brief instead of never appearing in one."""
    now = now_utc()
    since = since or now - dt.timedelta(hours=24)
    new = [f for f in advs.values() if (s := parse_ts(f.get("first_seen"))) and s > since
           and (p := parse_ts(f.get("published"))) and now - p <= dt.timedelta(days=30)]
    new.sort(key=lambda f: (f["kev"], SEV_RANK.get(f["severity"], 0)), reverse=True)
    recent = [f for f in advs.values() if (p := parse_ts(f.get("published"))) and now - p <= dt.timedelta(days=14)]
    recent.sort(key=lambda f: (f["kev"], SEV_RANK.get(f["severity"], 0), parse_ts(f["published"])), reverse=True)
    top = recent[0] if recent else None
    doy = dt.date.fromisoformat(date).timetuple().tm_yday
    check = hardening[doy % len(hardening)]
    brief = {
        "date": date,
        "generated_at": now.isoformat(),
        "new_since": since.isoformat(),
        "quiet": not new,
        "new": [f["id"] for f in new],
        "top": top["id"] if top else None,
        "hardening": check["id"],
        "counts": {"new_24h": len(new), "last_7d": sum(1 for f in advs.values() if (p := parse_ts(f.get("published"))) and now - p <= dt.timedelta(days=7)),
                   "library": len(advs)},
    }
    if top:
        line = social or f"{top['copy']['headline']} ({URGENCY_LABEL[top['copy']['urgency']].lower()})."
    else:
        line = social or f"Quiet day on the vibe-coding stack. Today's hardening check: {check['title']}."
    soc = {"date": date, "text": line, "link": f"{SITE}/today?utm_source=social&utm_medium=agent", "source": "agent" if social else "template",
           "status": "draft"}
    return brief, soc


def git(data: Path, *args: str, check: bool = True) -> str:
    env = dict(os.environ, GIT_AUTHOR_NAME=AGENT_NAME, GIT_AUTHOR_EMAIL=AGENT_EMAIL,
               GIT_COMMITTER_NAME=AGENT_NAME, GIT_COMMITTER_EMAIL=AGENT_EMAIL)
    r = subprocess.run(["git", "-C", str(data), *args], capture_output=True, text=True, env=env)
    if check and r.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)} failed: {r.stderr.strip()[:300]}")
    return r.stdout.strip()


def push(data: Path) -> None:
    """Push the run commit. If origin moved (a person committed to patchline-data), rebase onto it
    and try again, instead of failing every run until someone resolves it by hand."""
    for attempt in range(3):
        r = subprocess.run(["git", "-C", str(data), "push", "-q", "origin", "HEAD:main"], capture_output=True, text=True)
        if r.returncode == 0:
            return
        git(data, "fetch", "-q", "origin")
        rb = subprocess.run(["git", "-C", str(data), "rebase", "-q", "origin/main"], capture_output=True, text=True,
                            env=dict(os.environ, GIT_COMMITTER_NAME=AGENT_NAME, GIT_COMMITTER_EMAIL=AGENT_EMAIL))
        if rb.returncode != 0:
            subprocess.run(["git", "-C", str(data), "rebase", "--abort"], capture_output=True)
            raise RuntimeError("push rejected and the run commit conflicts with origin/main; resolve by hand: " + rb.stderr.strip()[:200])
    raise RuntimeError("push failed 3 times: " + r.stderr.strip()[:200])


def signal_worker(url: str, key: bytes, payload: dict) -> tuple[int, str]:
    body = json.dumps(payload, separators=(",", ":")).encode()
    ts = str(int(time.time()))
    sig = hmac.new(key, ts.encode() + b"." + body, hashlib.sha256).hexdigest()
    req = urllib.request.Request(url.rstrip("/") + "/internal/publish", data=body, method="POST", headers={
        "Content-Type": "application/json", "X-Patchline-Timestamp": ts, "X-Patchline-Signature": sig,
        "User-Agent": "patchline-agent/1"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status, r.read(500).decode(errors="replace")
    except urllib.error.HTTPError as e:
        return e.code, e.read(500).decode(errors="replace")
    except Exception as e:  # noqa: BLE001
        return 0, str(e)[:300]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", type=Path, required=True)
    ap.add_argument("--work", type=Path, required=True)
    ap.add_argument("--output-dir", type=Path, help="Hermes cron output dir of the write job")
    ap.add_argument("--output-file", type=Path, help="explicit writer reply (hand runs and tests)")
    ap.add_argument("--worker", default=os.environ.get("PATCHLINE_WORKER", SITE))
    ap.add_argument("--key-file", type=Path, default=Path(os.environ.get("PATCHLINE_KEY_FILE", Path.home() / ".config/patchline/signing_key")))
    ap.add_argument("--no-push", action="store_true")
    ap.add_argument("--no-signal", action="store_true")
    ap.add_argument("--force-brief", action="store_true", help="build today's brief even outside the morning window")
    ap.add_argument("--run-label", default="scheduled")
    ap.add_argument("--writer", default="patchline-agent (Hermes)", help="who wrote the copy in this reply; shown on the site")
    ap.add_argument("--wait-for-reply", type=int, default=0, metavar="SECONDS",
                    help="if copy was asked for and no reply exists yet, wait up to this long for it (slow model runs)")
    args = ap.parse_args()

    started = now_utc()
    date = pt_date(started)
    rec = {"run_id": started.strftime("%Y%m%dT%H%M%SZ"), "label": args.run_label, "started": started.isoformat(),
           "date_pt": date, "written": [], "rejected": [], "notes": [], "model": {"status": "not-asked"}}
    lc_p = args.data / "state" / "last_collect.json"
    last = json.loads(lc_p.read_text()) if lc_p.exists() else {}
    if last and not last.get("consumed_by"):
        rec["collect"] = {k: (len(v) if isinstance(v, list) else v) for k, v in last.items() if k in ("new", "updated", "errors", "feeds", "finished")}
        last["consumed_by"] = rec["run_id"]
        lc_p.write_text(json.dumps(last, indent=2) + "\n")
    else:
        rec["collect"] = {"new": 0, "note": "no collect since the previous publish"}

    advs = load_advisories(args.data)
    pending_p = args.work / "pending.json"
    asked_at = parse_ts(json.loads(pending_p.read_text()).get("asked_at")) if pending_p.exists() else None
    out = args.output_file or newest_output(args.output_dir, asked_at)
    if out is None and not args.output_file and pending_p.exists() and args.wait_for_reply > 0:
        asked_ids = json.loads(pending_p.read_text()).get("ids") or []
        deadline = time.time() + args.wait_for_reply
        while asked_ids and out is None and time.time() < deadline:
            time.sleep(20)
            out = newest_output(args.output_dir, asked_at)
        if out is not None:
            rec["notes"].append({"id": "run", "notes": [f"waited {int(args.wait_for_reply - (deadline - time.time()))}s for the writer's reply"]})
    social = apply_model_output(args.data, args.work, out, advs, rec, args.writer)
    rec["writer"] = args.writer if rec["written"] else None

    advs = load_advisories(args.data)
    for f in advs.values():
        changed = False
        if not f.get("copy"):
            f["copy"] = template_copy(f)
            changed = True
        fp = fix_prompt(f)
        if f.get("fix_prompt") != fp:
            f["fix_prompt"] = fp
            changed = True
        if changed:
            save_advisory(args.data, f)

    rows = [summary_row(f) for f in sorted(advs.values(), key=sort_key, reverse=True)]
    wl = json.loads((HERE / "watchlist.json").read_text())
    watched = sum(len(n) for eco in wl["layers"].values() for n in eco.values())
    aliases = {}
    for f in advs.values():
        for a in set(f.get("aliases", [])) | set(f.get("parts") or {}) | {f.get("osv_id")}:
            if a and a != f["id"]:
                aliases[a] = f["id"]
    for f in load_advisories(args.data, include_retired=True).values():
        if f.get("moved_to") and f["moved_to"] in advs:
            aliases.setdefault(f["id"], f["moved_to"])  # old links keep working
    (args.data / "aliases.json").write_text(json.dumps(aliases, sort_keys=True, separators=(",", ":")) + "\n")
    written = sum(1 for r in rows if r["agent_written"])
    (args.data / "index.json").write_text(json.dumps({"generated_at": now_utc().isoformat(), "count": len(rows), "watched": watched,
                                                      "agent_written": written, "awaiting_copy": len(rows) - written, "advisories": rows},
                                                     ensure_ascii=False, separators=(",", ":")) + "\n")

    hardening = json.loads((HERE / "hardening.json").read_text())
    (args.data / "hardening.json").write_text(json.dumps(hardening, indent=2, ensure_ascii=False) + "\n")
    # Today's brief is built by the first run of the Pacific day that gets this far (normally 05:50), so one
    # failed run no longer means no brief. It is emailed only before 14:00 Pacific; a later build is published
    # on the site and in RSS without an email. Every run before 14:00 asks the Worker to send today's brief:
    # the Worker sends it once, and retries a send that failed.
    local_hour = started.astimezone(PT).hour
    brief_p = args.data / "briefs" / f"{date}.json"
    send_brief = brief_p.exists() and local_hour < 14
    if not brief_p.exists() and (local_hour >= 5 or args.force_brief):
        prev_dates = sorted(p.stem for p in (args.data / "briefs").glob("*.json") if re.fullmatch(r"\d{4}-\d{2}-\d{2}", p.stem) and p.stem < date) if (args.data / "briefs").exists() else []
        since = parse_ts(json.loads((args.data / "briefs" / f"{prev_dates[-1]}.json").read_text()).get("generated_at")) if prev_dates else None
        brief, soc = build_brief(advs, date, hardening, social, since)
        brief_p.parent.mkdir(exist_ok=True)
        brief_p.write_text(json.dumps(brief, indent=2) + "\n")
        (args.data / "social").mkdir(exist_ok=True)
        (args.data / "social" / f"{date}.json").write_text(json.dumps(soc, indent=2, ensure_ascii=False) + "\n")
        rec["brief"] = {"date": date, "quiet": brief["quiet"], "new": len(brief["new"]), "email": "requested" if local_hour < 14 else "skipped: built after 14:00 PT"}
        send_brief = local_hour < 14
    briefs = sorted(p.stem for p in (args.data / "briefs").glob("*.json") if re.fullmatch(r"\d{4}-\d{2}-\d{2}", p.stem)) if (args.data / "briefs").exists() else []
    (args.data / "briefs" / "index.json").parent.mkdir(exist_ok=True)
    (args.data / "briefs" / "index.json").write_text(json.dumps({"dates": briefs[::-1][:400]}) + "\n")

    rec["finished"] = now_utc().isoformat()
    rec["library"] = len(advs)
    run_dir = args.data / "runs" / date
    run_dir.mkdir(parents=True, exist_ok=True)
    (run_dir / f"{rec['run_id']}.json").write_text(json.dumps(rec, indent=2) + "\n")
    idx_p = args.data / "runs" / "index.json"
    idx = json.loads(idx_p.read_text()) if idx_p.exists() else {"runs": []}
    idx["runs"] = ([{k: rec.get(k) for k in ("run_id", "label", "started", "finished", "date_pt")} |
                    {"new": rec["collect"].get("new", 0), "written": len(rec["written"]), "rejected": len(rec["rejected"]),
                     "model": rec["model"]["status"], "brief": "brief" in rec}] + idx["runs"])[:500]
    idx_p.write_text(json.dumps(idx, indent=1) + "\n")

    git(args.data, "add", "-A")
    if git(args.data, "status", "--porcelain"):
        msg = (f"run {rec['run_id']}: {rec['collect'].get('new', 0)} new, {len(rec['written'])} written" + (f" by {rec['writer']}" if rec.get("writer") else "") + ", "
               f"{len(rec['rejected'])} rejected" + (", brief " + date if "brief" in rec else ""))
        git(args.data, "commit", "-q", "-m", msg)
    sha = git(args.data, "rev-parse", "HEAD")
    result = {"run_id": rec["run_id"], "sha": sha, "written": len(rec["written"]), "rejected": len(rec["rejected"])}
    if not args.no_push:
        push(args.data)
        sha = git(args.data, "rev-parse", "HEAD")
        result["sha"] = sha
        result["pushed"] = True
    if not args.no_signal and not args.no_push:
        key = args.key_file.read_text().strip().encode() if args.key_file.exists() else b""
        if not key:
            result["signal"] = "skipped: no signing key"
        else:
            result["signal"] = signal_worker(args.worker, key, {"sha": sha, "date": date, "send_brief": send_brief, "run_id": rec["run_id"]})
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    sys.exit(main())
