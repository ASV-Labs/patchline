#!/usr/bin/env python3
"""Patchline collector. Script only, no model.

Pulls advisories for the watchlist from OSV (which carries the GitHub Advisory
Database and PyPA records), flags CISA Known Exploited Vulnerabilities, and
writes one fact file per advisory. Never edits facts by hand.

One advisory can appear in OSV as several records (a GHSA record and its PYSEC
twin). Each source record is kept as a separate "part" in the advisory file and
the advisory's facts are rebuilt from the parts on every run (combine()), so an
upstream correction always reaches the site and two different advisories are
never mixed:
  - a GHSA record is its own advisory; a PYSEC record joins a GHSA advisory only
    when it names exactly one GHSA alias
  - versions and fixes come from the GHSA part when there is one (it is curated),
    otherwise from the other parts; has_fix always follows those ranges
  - severity: the feed's label; if there is none, the CVSS vector in the feed,
    scored with cvss.py; never left "unknown" when a vector exists
  - known-exploited flags are rechecked against CISA's list on every run
  - withdrawn records are dropped; an advisory with no parts left is marked withdrawn

Usage:
  collect.py --data DIR [--since-days 90] [--watchlist FILE] [--rebuild]

Exit codes: 0 ok, 2 a feed failed (nothing written for that feed).
Standard library only, so it runs on any Mac mini without a venv.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

from common import parse_ts, safe_version, urgency_floor  # feed version strings reach the fix prompt; see common.py
from cvss import severity_of_vector

OSV_BATCH = "https://api.osv.dev/v1/querybatch"
OSV_VULN = "https://api.osv.dev/v1/vulns/{id}"
KEV_URL = "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json"
UA = "patchline-collector/2 (+https://patchline.asv-labs.com/about)"
LIBRARY_DAYS = 90  # advisories published within this window are stored; nothing already stored is ever dropped for age

SEVERITY_ORDER = {"CRITICAL": 4, "HIGH": 3, "MODERATE": 2, "MEDIUM": 2, "LOW": 1, "NONE": 0, "UNKNOWN": 0}
AUTHORITY = {"GHSA": 0, "PYSEC": 1}  # lower wins when parts disagree about versions


class NotFound(Exception):
    pass


def http_json(url: str, body: dict | None = None, timeout: int = 30, tries: int = 3):
    data = json.dumps(body).encode() if body is not None else None
    last = None
    for attempt in range(tries):
        req = urllib.request.Request(url, data=data, headers={"User-Agent": UA, "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 404:
                raise NotFound(url) from e
            last = e
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as e:
            last = e
        time.sleep(2 ** attempt)
    raise RuntimeError(f"fetch failed: {url}: {last}")


def load_watchlist(path: Path) -> dict[tuple[str, str], str]:
    wl = json.loads(path.read_text())
    out: dict[tuple[str, str], str] = {}
    for layer, ecos in wl["layers"].items():
        for eco, names in ecos.items():
            for n in names:
                out[(eco, n.lower() if eco == "PyPI" else n)] = layer
    return out


def osv_ids_for(watch: dict[tuple[str, str], str]) -> dict[str, str]:
    """Return {vuln_id: modified} for every package on the watchlist (all pages)."""
    keys = list(watch)
    found: dict[str, str] = {}
    for i in range(0, len(keys), 100):
        chunk = keys[i:i + 100]
        queries = [{"package": {"ecosystem": e, "name": n}} for e, n in chunk]
        pending = list(range(len(queries)))
        tokens: dict[int, str] = {}
        while pending:
            body = {"queries": [dict(queries[j], **({"page_token": tokens[j]} if j in tokens else {})) for j in pending]}
            res = http_json(OSV_BATCH, body)
            nxt = []
            for j, r in zip(pending, res.get("results", [])):
                for v in r.get("vulns", []) or []:
                    found[v["id"]] = v.get("modified", "")
                if r.get("next_page_token"):
                    tokens[j] = r["next_page_token"]
                    nxt.append(j)
            pending = nxt
    return found


def feed_severity(v: dict) -> str | None:
    sev = (v.get("database_specific") or {}).get("severity")
    if sev:
        return str(sev).upper()
    for a in v.get("affected", []):
        s = (a.get("database_specific") or {}).get("severity") or (a.get("ecosystem_specific") or {}).get("severity")
        if s:
            return str(s).upper()
    return None


def cvss_vectors(v: dict) -> list[str]:
    return [s["score"] for s in v.get("severity", []) or [] if str(s.get("type", "")).startswith("CVSS") and isinstance(s.get("score"), str)]


def rate(v: dict) -> tuple[str, str]:
    """(severity, where it came from) for one OSV record."""
    sev = feed_severity(v)
    if sev:
        return ("MODERATE" if sev == "MEDIUM" else sev), "feed"
    best, src = "UNKNOWN", "none"
    for vec in cvss_vectors(v):
        s, score = severity_of_vector(vec)
        if SEVERITY_ORDER.get(s, 0) > SEVERITY_ORDER.get(best, 0) or (best == "UNKNOWN" and s != "UNKNOWN"):
            best, src = s, f"CVSS {vec.split('/')[0][5:]} vector, base score {score}"
    return best, src


def unit_id(v: dict, lookup=None) -> str:
    """Which advisory a record belongs to.

    A GHSA record is its own advisory. Another record joins a GHSA advisory when it names exactly one
    GHSA alias, or, if it names several, when exactly one of those GHSA records names it back
    (lookup(gid) returns the GHSA record or None). Otherwise it stands alone: two different
    advisories are never merged.
    """
    if v["id"].startswith("GHSA-"):
        return v["id"]
    ghsa = sorted({x for x in v.get("aliases", []) or [] if x.startswith("GHSA-")})
    if len(ghsa) == 1:
        return ghsa[0]
    if ghsa and lookup:
        recs = {g: r for g in ghsa if (r := lookup(g)) and v["id"] in (r.get("aliases") or [])}
        if len(recs) == 1:
            return next(iter(recs))
        # OSV links whole alias groups, so several GHSA records can name it back. Same summary wins;
        # otherwise the GHSA record published closest to it, if within 90 days. Deterministic either way.
        summ = " ".join((v.get("summary") or "").lower().split())
        same = sorted(g for g, r in recs.items() if summ and " ".join((r.get("summary") or "").lower().split()) == summ)
        if len(same) == 1:
            return same[0]
        pv = parse_ts(v.get("published"))
        near = sorted((abs((parse_ts(r.get("published")) - pv).total_seconds()), g) for g, r in recs.items()
                      if pv and parse_ts(r.get("published")))
        if near and near[0][0] <= 90 * 86400 and (len(near) == 1 or near[1][0] > near[0][0]):
            return near[0][1]
    return v["id"]


def part_from(v: dict, watch: dict[tuple[str, str], str]) -> dict | None:
    """Facts from one OSV record, for watched packages only. None if it touches none."""
    affected = []
    for a in v.get("affected", []):
        pkg = a.get("package") or {}
        eco, name = pkg.get("ecosystem"), pkg.get("name", "")
        key = (eco, name.lower() if eco == "PyPI" else name)
        if key not in watch:
            continue
        intro, fixed, last = [], [], []
        dropped = 0
        saw_fixed = False
        for rng in a.get("ranges", []) or []:
            if rng.get("type") not in ("SEMVER", "ECOSYSTEM"):
                continue
            for ev in rng.get("events", []):
                for k, bucket in (("introduced", intro), ("fixed", fixed), ("last_affected", last)):
                    if k not in ev or (k == "introduced" and ev[k] == "0"):
                        continue
                    saw_fixed = saw_fixed or k == "fixed"
                    if safe_version(ev[k]):
                        bucket.append(ev[k])
                    else:  # never let a malformed feed string into the data or the fix prompt
                        dropped += 1
        row = {"ecosystem": eco, "package": name, "layer": watch[key], "introduced": intro, "fixed": fixed,
               "last_affected": last, "purl": pkg.get("purl")}
        if dropped:
            row["dropped_versions"] = dropped
            if saw_fixed and not fixed:
                row["fix_unverified"] = True
        affected.append(row)
    if not affected:
        return None
    sev, sev_src = rate(v)
    refs = [{"type": r.get("type", "WEB"), "url": r["url"]} for r in v.get("references", []) or []
            if isinstance(r.get("url"), str) and r["url"].startswith("https://")][:8]
    return {
        "osv_id": v["id"],
        "aliases": sorted(set(v.get("aliases", []) or [])),
        "summary": (v.get("summary") or "")[:300],
        "details": (v.get("details") or "")[:4000],
        "published": v.get("published"),
        "modified": v.get("modified"),
        "severity": sev,
        "severity_source": sev_src,
        "cvss": (cvss_vectors(v) or [None])[0],
        "affected": affected,
        "references": refs,
    }


def _auth(osv_id: str) -> int:
    return AUTHORITY.get(osv_id.split("-")[0], 9)


def combine(aid: str, parts: dict[str, dict], kev: dict[str, dict]) -> dict:
    """The advisory's facts, rebuilt from its parts. Deterministic: same parts, same facts."""
    order = sorted(parts.values(), key=lambda p: (_auth(p["osv_id"]), p["osv_id"]))
    lead = next((p for p in order if p["osv_id"] == aid), order[0])
    # versions: per package, rows from the most authoritative part that covers it
    rows: dict[tuple[str, str], list] = {}
    for p in order:
        for r in p["affected"]:
            k = (r["ecosystem"], r["package"])
            if k not in rows:
                rows[k] = [p["osv_id"], []]
            if rows[k][0] == p["osv_id"]:
                rows[k][1].append(r)
    affected = [r for _, (_, rs) in sorted(rows.items()) for r in rs]
    versions = sorted({x for r in affected for x in r["introduced"] + r["fixed"] + r["last_affected"]})
    # severity: the lead's feed label if it has one, else the strongest rating any part has
    if lead["severity_source"] == "feed":
        sev, sev_src = lead["severity"], f"feed ({lead['osv_id']})"
    else:
        best = max(order, key=lambda p: (SEVERITY_ORDER.get(p["severity"], 0) if p["severity"] != "UNKNOWN" else -1, p["severity_source"] == "feed"))
        sev = best["severity"]
        sev_src = "none" if sev == "UNKNOWN" else (f"feed ({best['osv_id']})" if best["severity_source"] == "feed" else f"{best['severity_source']} ({best['osv_id']})")
    all_ids = {p["osv_id"] for p in order} | {a for p in order for a in p["aliases"]}
    cves = sorted(x for x in all_ids if x.startswith("CVE-"))
    kev_hit = next((kev[c] for c in cves if c in kev), None)
    refs, seen = [], set()
    for p in order:
        for r in p["references"]:
            if r["url"] not in seen and len(refs) < 8:
                seen.add(r["url"])
                refs.append(r)
    details = lead["details"] or max((p["details"] for p in order), key=len, default="")
    return {
        "id": aid,
        "osv_id": lead["osv_id"],
        "aliases": sorted(all_ids - {aid}),
        "cves": cves,
        "feed_summary": lead["summary"] or next((p["summary"] for p in order if p["summary"]), ""),
        "feed_details": details,
        "published": min(filter(None, (p["published"] for p in order)), default=None),  # first public date
        "modified": max(filter(None, (p["modified"] for p in order)), default=None),
        "severity": sev,
        "severity_source": sev_src,
        "cvss": lead["cvss"] or next((p["cvss"] for p in order if p["cvss"]), None),
        "kev": bool(kev_hit),
        "kev_date_added": kev_hit.get("dateAdded") if kev_hit else None,
        "affected": affected,
        "versions": versions,
        "has_fix": any(r["fixed"] for r in affected),
        "references": refs,
        "source": {
            "name": "OSV.dev" + (" / GitHub Advisory Database" if lead["osv_id"].startswith("GHSA-") else ""),
            "url": f"https://osv.dev/vulnerability/{lead['osv_id']}",
            "license": "CC-BY-4.0",
        },
    }


def material(f: dict) -> tuple:
    """The facts written copy depends on. If these change, the copy is redone."""
    return (f.get("severity"), f.get("has_fix"), f.get("kev"), urgency_floor(f),
            tuple(sorted((r["package"], tuple(r["fixed"])) for r in f.get("affected", []))))


def load_kev() -> dict[str, dict]:
    data = http_json(KEV_URL, timeout=60)
    return {x["cveID"]: x for x in data.get("vulnerabilities", [])}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True, type=Path, help="patchline-data checkout")
    ap.add_argument("--state", type=Path, default=None, help="state dir (default DATA/state)")
    ap.add_argument("--watchlist", type=Path, default=Path(__file__).with_name("watchlist.json"))
    ap.add_argument("--since-days", type=int, default=LIBRARY_DAYS, help="store new advisories published within N days")
    ap.add_argument("--rebuild", action="store_true", help="re-fetch every record in the window and rebuild all parts")
    args = ap.parse_args()
    return run(args.data, args.state, args.watchlist, args.since_days, args.rebuild)


def run(data: Path, state: Path | None, watchlist: Path, since_days: int, rebuild: bool,
        fetch_ids=None, fetch_vuln=None, fetch_kev=None) -> int:
    """fetch_* are injectable for tests; by default they call OSV and CISA."""
    fetch_ids = fetch_ids or osv_ids_for
    fetch_kev = fetch_kev or load_kev

    def fetch_vuln_default(vid):
        try:
            return http_json(OSV_VULN.format(id=vid))
        except NotFound:
            return None
    fetch_vuln = fetch_vuln or fetch_vuln_default

    state_dir = state or (data / "state")
    state_dir.mkdir(parents=True, exist_ok=True)
    adv_dir = data / "advisories"
    adv_dir.mkdir(parents=True, exist_ok=True)
    seen_path = state_dir / "seen.json"
    stored: dict[str, dict] = {}
    for p in adv_dir.glob("*.json"):
        f = json.loads(p.read_text())
        stored[f["id"]] = f
    live = {aid: f for aid, f in stored.items() if not f.get("withdrawn") and not f.get("moved_to")}
    # files written before parts existed are rebuilt from OSV once
    rebuild = rebuild or any(not f.get("parts") for f in live.values())
    seen = {} if rebuild or not seen_path.exists() else json.loads(seen_path.read_text())

    watch = load_watchlist(watchlist)
    now = dt.datetime.now(dt.timezone.utc)
    cutoff = now - dt.timedelta(days=since_days)
    status = {"started": now.isoformat(), "rebuild": rebuild, "feeds": {}, "new": [], "updated": [], "facts_changed": [],
              "withdrawn": [], "moved": [], "kev_changed": [], "errors": []}
    try:
        kev = fetch_kev()
        status["feeds"]["cisa_kev"] = {"ok": True, "count": len(kev)}
    except Exception as e:  # enrichment: carry on, and keep the last known flags
        kev = None
        status["feeds"]["cisa_kev"] = {"ok": False, "error": str(e)[:200]}
    try:
        ids = fetch_ids(watch)
        status["feeds"]["osv"] = {"ok": True, "ids": len(ids)}
    except Exception as e:
        status["feeds"]["osv"] = {"ok": False, "error": str(e)[:200]}
        print(json.dumps(status, indent=2))
        return 2

    # source record id -> advisory it is stored under
    where: dict[str, str] = {}
    for aid, f in live.items():
        srcs = list(f.get("parts") or {}) or [f.get("osv_id")] + [a for a in f.get("aliases", []) if not a.startswith("CVE-")]
        for pid in srcs:
            if pid:
                where.setdefault(pid, aid)

    todo = []
    for vid, modified in sorted(ids.items()):
        recent = (parse_ts(modified) or now) >= cutoff
        if (rebuild or seen.get(vid) != modified) and (recent or vid in where):
            todo.append(vid)
    todo += sorted(pid for pid in where if pid not in ids and not pid.startswith("CVE-"))  # gone from the package query

    parts: dict[str, dict[str, dict]] = {} if rebuild else {aid: dict(f["parts"]) for aid, f in live.items()}
    owner = {pid: aid for aid, ps in parts.items() for pid in ps}
    errors_for: set[str] = set()
    fetched: set[str] = set()

    ghsa_cache: dict[str, dict | None] = {}

    def ghsa_lookup(gid: str):
        if gid not in ghsa_cache:
            try:
                ghsa_cache[gid] = fetch_vuln(gid)
            except Exception:  # noqa: BLE001
                ghsa_cache[gid] = None
        return ghsa_cache[gid]

    def place(vid: str, v: dict | None):
        if vid in owner:
            parts[owner.pop(vid)].pop(vid, None)
        if v is None or v.get("withdrawn"):
            return
        part = part_from(v, watch)
        if part is None:
            return
        uid = unit_id(v, ghsa_lookup)
        pub = parse_ts(v.get("published")) or now
        if uid not in live and not parts.get(uid) and pub < cutoff:
            return  # an old advisory only re-edited upstream: outside the library window
        parts.setdefault(uid, {})[vid] = part
        owner[vid] = uid

    for vid in todo:
        try:
            v = fetch_vuln(vid)
        except Exception as e:
            status["errors"].append({"id": vid, "error": str(e)[:200]})
            errors_for.add(where.get(vid, vid))
            continue
        fetched.add(vid)
        if vid.startswith("GHSA-"):
            ghsa_cache[vid] = v
        if vid in ids:
            seen[vid] = ids[vid]
        place(vid, v)

    # the curated GHSA record itself, when a twin points at it and OSV has it
    for uid in sorted(u for u in list(parts) if u.startswith("GHSA-") and parts[u] and u not in parts[u] and u not in fetched):
        miss = parse_ts(seen.get(f"missing:{uid}"))
        if miss and now - miss < dt.timedelta(hours=24):
            continue  # OSV had no such record when last asked; ask again tomorrow
        try:
            v = fetch_vuln(uid)
        except Exception as e:
            status["errors"].append({"id": uid, "error": str(e)[:200]})
            continue
        fetched.add(uid)
        if v is None:
            seen[f"missing:{uid}"] = now.isoformat()
        seen.pop(f"missing:{uid}", None) if v else None
        if v and unit_id(v, ghsa_lookup) == uid:
            if uid in ids:
                seen[uid] = ids[uid]
            place(uid, v)

    for aid in sorted(set(live) | set(parts)):
        old = live.get(aid)
        ps = parts.get(aid) or {}
        path = adv_dir / f"{aid}.json"
        if not ps:
            if not old or status["errors"]:
                continue  # never withdraw on a run that couldn't fetch everything
            olds = list(old.get("parts") or {}) or [old.get("osv_id")]
            dest = next((owner[p] for p in olds if p in owner and owner[p] != aid), None)
            if dest:
                old["moved_to"] = dest
                status["moved"].append(aid)
            else:
                old["withdrawn"] = True
                status["withdrawn"].append(aid)
            old["changed_at"] = now.isoformat()
            path.write_text(json.dumps(old, indent=2, ensure_ascii=False) + "\n")
            continue
        f = combine(aid, ps, kev or {})
        prev = old or next((live[where[p]] for p in ps if p in where and where[p] in live), None)
        if kev is None and prev:
            f["kev"], f["kev_date_added"] = prev.get("kev", False), prev.get("kev_date_added")
        f["parts"] = ps
        if prev:
            f["first_seen"] = prev.get("first_seen") or now.isoformat()
            f["copy"] = prev.get("copy")
            f["fix_prompt"] = prev.get("fix_prompt")
            if f["copy"] and material(f) != material(prev):
                f["copy"] = None  # written for other facts; the template stands in until the agent rewrites it
                status["facts_changed"].append(aid)
            if bool(f["kev"]) != bool(prev.get("kev")):
                status["kev_changed"].append(aid)
            if old is None:
                status["updated"].append(aid)  # re-filed under a new id; not news
            if f != old:
                path.write_text(json.dumps(f, indent=2, ensure_ascii=False) + "\n")
                if old is not None and aid not in status["facts_changed"]:
                    status["updated"].append(aid)
        else:
            f["first_seen"] = now.isoformat()
            f["copy"] = None
            path.write_text(json.dumps(f, indent=2, ensure_ascii=False) + "\n")
            status["new"].append(aid)

    seen_path.write_text(json.dumps(seen, indent=0, sort_keys=True) + "\n")
    status["finished"] = dt.datetime.now(dt.timezone.utc).isoformat()
    (state_dir / "last_collect.json").write_text(json.dumps(status, indent=2) + "\n")
    print(json.dumps({k: (len(v) if isinstance(v, list) else v) for k, v in status.items()}, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
