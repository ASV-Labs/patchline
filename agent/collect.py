#!/usr/bin/env python3
"""Patchline collector. Script only, no model.

Pulls advisories for the watchlist from OSV (which carries the GitHub Advisory
Database and PyPA records), flags CISA Known Exploited Vulnerabilities, merges
aliases, and writes one fact file per advisory. Never edits facts by hand.

Usage:
  collect.py --data DIR [--since-days N] [--watchlist FILE]

Exit codes: 0 ok, 2 a feed failed (nothing written for that feed).
Standard library only, so it runs on any Mac mini without a venv.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

OSV_BATCH = "https://api.osv.dev/v1/querybatch"
OSV_VULN = "https://api.osv.dev/v1/vulns/{id}"
KEV_URL = "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json"
UA = "patchline-collector/1 (+https://patchline.asv-labs.com/about)"

SEVERITY_ORDER = {"CRITICAL": 4, "HIGH": 3, "MODERATE": 2, "MEDIUM": 2, "LOW": 1, "UNKNOWN": 0}

from common import safe_version  # noqa: E402  (feed version strings reach the fix prompt; see common.py)


def http_json(url: str, body: dict | None = None, timeout: int = 30, tries: int = 3):
    data = json.dumps(body).encode() if body is not None else None
    last = None
    for attempt in range(tries):
        req = urllib.request.Request(url, data=data, headers={"User-Agent": UA, "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return json.load(r)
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
    """Return {vuln_id: modified} for every package on the watchlist."""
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


def severity_of(v: dict) -> str:
    sev = (v.get("database_specific") or {}).get("severity")
    if sev:
        return str(sev).upper()
    for a in v.get("affected", []):
        s = (a.get("database_specific") or {}).get("severity") or (a.get("ecosystem_specific") or {}).get("severity")
        if s:
            return str(s).upper()
    return "UNKNOWN"


def cvss_vector(v: dict) -> str | None:
    for s in v.get("severity", []) or []:
        if s.get("type", "").startswith("CVSS"):
            return s.get("score")
    return None


def facts_from(v: dict, watch: dict[tuple[str, str], str], kev: dict[str, dict]) -> dict | None:
    if v.get("withdrawn"):
        return None
    affected = []
    versions: set[str] = set()
    for a in v.get("affected", []):
        pkg = a.get("package") or {}
        eco, name = pkg.get("ecosystem"), pkg.get("name", "")
        key = (eco, name.lower() if eco == "PyPI" else name)
        if key not in watch:
            continue
        intro, fixed, last = [], [], []
        dropped = 0
        for rng in a.get("ranges", []) or []:
            if rng.get("type") not in ("SEMVER", "ECOSYSTEM"):
                continue
            for ev in rng.get("events", []):
                for k, bucket in (("introduced", intro), ("fixed", fixed), ("last_affected", last)):
                    if k not in ev or (k == "introduced" and ev[k] == "0"):
                        continue
                    if safe_version(ev[k]):
                        bucket.append(ev[k])
                    else:  # never let a malformed feed string into the data or the fix prompt
                        dropped += 1
        versions.update(intro + fixed + last)
        row_extra = {"dropped_versions": dropped} if dropped else {}
        if dropped and not fixed and any("fixed" in ev for rng in a.get("ranges", []) or [] for ev in rng.get("events", [])):
            row_extra["fix_unverified"] = True
        affected.append({
            "ecosystem": eco,
            "package": name,
            "layer": watch[key],
            "introduced": intro,
            "fixed": fixed,
            "last_affected": last,
            "purl": pkg.get("purl"),
            **row_extra,
        })
    if not affected:
        return None
    aliases = sorted(set(v.get("aliases", []) or []))
    cves = [x for x in aliases + [v["id"]] if x.startswith("CVE-")]
    kev_hit = next((kev[c] for c in cves if c in kev), None)
    primary = v["id"]
    ghsa = next((x for x in [v["id"]] + aliases if x.startswith("GHSA-")), None)
    if ghsa:
        primary = ghsa
    refs = []
    for r in v.get("references", []) or []:
        u = r.get("url", "")
        if u.startswith("https://") and len(refs) < 8:
            refs.append({"type": r.get("type", "WEB"), "url": u})
    return {
        "id": primary,
        "osv_id": v["id"],
        "aliases": sorted(set(aliases + [v["id"]]) - {primary}),
        "cves": cves,
        "feed_summary": (v.get("summary") or "")[:300],
        "feed_details": (v.get("details") or "")[:4000],
        "published": v.get("published"),
        "modified": v.get("modified"),
        "severity": severity_of(v),
        "cvss": cvss_vector(v),
        "kev": bool(kev_hit),
        "kev_date_added": kev_hit.get("dateAdded") if kev_hit else None,
        "affected": affected,
        "versions": sorted(versions),
        "has_fix": any(a["fixed"] for a in affected),
        "references": refs,
        "source": {
            "name": "OSV.dev" + (" / GitHub Advisory Database" if primary.startswith("GHSA-") else ""),
            "url": f"https://osv.dev/vulnerability/{v['id']}",
            "license": "CC-BY-4.0",
        },
    }


def merge_facts(a: dict, b: dict) -> dict:
    """Two OSV records for one advisory (e.g. GHSA and PYSEC). Keep the strongest facts."""
    out = dict(a)
    if SEVERITY_ORDER.get(b["severity"], 0) > SEVERITY_ORDER.get(a["severity"], 0):
        out["severity"] = b["severity"]
    out["cvss"] = a.get("cvss") or b.get("cvss")
    out["kev"] = a["kev"] or b["kev"]
    out["kev_date_added"] = a.get("kev_date_added") or b.get("kev_date_added")
    out["aliases"] = sorted((set(a["aliases"]) | set(b["aliases"]) | {a["osv_id"], b["osv_id"]}) - {a["id"]})
    out["cves"] = sorted(set(a["cves"]) | set(b["cves"]))
    seen = {(x["ecosystem"], x["package"]) for x in a["affected"]}
    out["affected"] = a["affected"] + [x for x in b["affected"] if (x["ecosystem"], x["package"]) not in seen]
    out["versions"] = sorted(set(a["versions"]) | set(b["versions"]))
    out["has_fix"] = a["has_fix"] or b["has_fix"]
    out["published"] = min(filter(None, [a.get("published"), b.get("published")]), default=None)
    out["modified"] = max(filter(None, [a.get("modified"), b.get("modified")]), default=None)
    if not a.get("feed_summary"):
        out["feed_summary"] = b.get("feed_summary", "")
    if len(b.get("feed_details", "")) > len(a.get("feed_details", "")):
        out["feed_details"] = b["feed_details"]
    urls = {r["url"] for r in a["references"]}
    out["references"] = (a["references"] + [r for r in b["references"] if r["url"] not in urls])[:8]
    if a["osv_id"].startswith("GHSA-") or not b["osv_id"].startswith("GHSA-"):
        out["osv_id"], out["source"] = a["osv_id"], a["source"]
    else:
        out["osv_id"], out["source"] = b["osv_id"], b["source"]
    return out


def load_kev() -> dict[str, dict]:
    data = http_json(KEV_URL, timeout=60)
    return {x["cveID"]: x for x in data.get("vulnerabilities", [])}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True, type=Path, help="patchline-data checkout")
    ap.add_argument("--state", type=Path, default=None, help="state dir (default DATA/.state)")
    ap.add_argument("--watchlist", type=Path, default=Path(__file__).with_name("watchlist.json"))
    ap.add_argument("--since-days", type=int, default=3, help="consider advisories published or modified within N days")
    args = ap.parse_args()

    state_dir = args.state or (args.data / "state")
    state_dir.mkdir(parents=True, exist_ok=True)
    adv_dir = args.data / "advisories"
    adv_dir.mkdir(parents=True, exist_ok=True)
    seen_path = state_dir / "seen.json"
    seen = json.loads(seen_path.read_text()) if seen_path.exists() else {}

    watch = load_watchlist(args.watchlist)
    now = dt.datetime.now(dt.timezone.utc)
    cutoff = now - dt.timedelta(days=args.since_days)

    status = {"started": now.isoformat(), "feeds": {}, "new": [], "updated": [], "errors": []}
    try:
        kev = load_kev()
        status["feeds"]["cisa_kev"] = {"ok": True, "count": len(kev)}
    except Exception as e:  # KEV is enrichment; carry on without it
        kev = {}
        status["feeds"]["cisa_kev"] = {"ok": False, "error": str(e)[:200]}

    try:
        ids = osv_ids_for(watch)
        status["feeds"]["osv"] = {"ok": True, "ids": len(ids)}
    except Exception as e:
        status["feeds"]["osv"] = {"ok": False, "error": str(e)[:200]}
        print(json.dumps(status, indent=2))
        return 2

    for vid, modified in sorted(ids.items()):
        try:
            mod = dt.datetime.fromisoformat(modified.replace("Z", "+00:00")) if modified else now
        except ValueError:
            mod = now
        if mod < cutoff:
            continue
        if seen.get(vid) == modified:
            continue
        try:
            v = http_json(OSV_VULN.format(id=vid))
        except Exception as e:
            status["errors"].append({"id": vid, "error": str(e)[:200]})
            continue
        f = facts_from(v, watch, kev)
        seen[vid] = modified
        if f is None:
            continue
        pub = dt.datetime.fromisoformat(f["published"].replace("Z", "+00:00")) if f.get("published") else now
        path = adv_dir / f"{f['id']}.json"
        if path.exists():
            old = json.loads(path.read_text())
            f = merge_facts(old, f)
            f["copy"] = old.get("copy")  # keep written copy; facts refresh
            f["first_seen"] = old.get("first_seen")
            if f != old:
                path.write_text(json.dumps(f, indent=2) + "\n")
                if f["id"] not in status["new"]:
                    status["updated"].append(f["id"])
        elif pub >= cutoff:
            f["first_seen"] = now.isoformat()
            f["copy"] = None
            path.write_text(json.dumps(f, indent=2) + "\n")
            status["new"].append(f["id"])
        # else: an old advisory that was only re-edited upstream. Not news; not stored.

    seen_path.write_text(json.dumps(seen, indent=0, sort_keys=True) + "\n")
    status["finished"] = dt.datetime.now(dt.timezone.utc).isoformat()
    (state_dir / "last_collect.json").write_text(json.dumps(status, indent=2) + "\n")
    print(json.dumps({k: (len(v) if isinstance(v, list) else v) for k, v in status.items()}, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
