"""Shared helpers for the Patchline agent pipeline. Standard library only."""
from __future__ import annotations

import datetime as dt
import json
import re
from pathlib import Path
from zoneinfo import ZoneInfo

PT = ZoneInfo("America/Los_Angeles")
SITE = "https://patchline.asv-labs.com"
SEV_RANK = {"CRITICAL": 4, "HIGH": 3, "MODERATE": 2, "MEDIUM": 2, "LOW": 1, "UNKNOWN": 0}
URGENCY = ["watch", "when-convenient", "this-week", "patch-now"]
URGENCY_LABEL = {
    "patch-now": "Patch now",
    "this-week": "Patch this week",
    "when-convenient": "Patch when convenient",
    "watch": "Watch (no fix yet)",
}
MANIFEST = {"npm": "package.json and the lockfile", "PyPI": "requirements.txt or pyproject.toml and any lock file"}


# A version string from a feed. Every real OSV version (semver, PEP 440 incl. epochs, npm prereleases)
# starts with a digit and has no spaces or punctuation beyond these; anything else could carry text into
# the fix prompt a reader pastes into a coding agent, so it is dropped.
_SAFE_VERSION = re.compile(r"v?\d[0-9A-Za-z.+!_~-]{0,63}")
_SAFE_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:-]{2,63}")


def safe_version(v) -> bool:
    return isinstance(v, str) and bool(_SAFE_VERSION.fullmatch(v))


def now_utc() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


def parse_ts(s: str | None) -> dt.datetime | None:
    if not s:
        return None
    try:
        return dt.datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        return None


def load_advisories(data: Path, include_retired: bool = False) -> dict[str, dict]:
    """Advisories in the library. Withdrawn ones, and ones re-filed under another id, are left out unless asked for."""
    out = {}
    for p in sorted((data / "advisories").glob("*.json")):
        f = json.loads(p.read_text())
        if include_retired or not (f.get("withdrawn") or f.get("moved_to")):
            out[f["id"]] = f
    return out


def save_advisory(data: Path, f: dict) -> None:
    (data / "advisories" / f"{f['id']}.json").write_text(json.dumps(f, indent=2, ensure_ascii=False) + "\n")


def urgency_floor(f: dict) -> str:
    """Lowest urgency the facts allow. The model may raise it, never lower it."""
    if not f.get("has_fix"):
        return "watch"
    if f.get("kev") or f.get("severity") == "CRITICAL":
        return "patch-now"
    if f.get("severity") in ("HIGH", "UNKNOWN", None):
        return "this-week"  # an unrated advisory is never ranked below a rated high one
    return "when-convenient"


def clamp_urgency(f: dict, proposed: str | None) -> tuple[str, bool]:
    floor = urgency_floor(f)
    if not f.get("has_fix"):
        return "watch", proposed not in (None, "watch")
    if proposed not in URGENCY or URGENCY.index(proposed) < URGENCY.index(floor):
        return floor, proposed is not None and proposed != floor
    return proposed, False


def fixed_versions(f: dict) -> list[tuple[str, str, list[str]]]:
    """[(ecosystem, package, [fixed versions])], one entry per package even if the feed lists several ranges."""
    out: dict[tuple[str, str], set] = {}
    for a in f["affected"]:
        out.setdefault((a["ecosystem"], a["package"]), set()).update(v for v in a["fixed"] if safe_version(v))
    return [(e, p, sorted(v, key=_vkey)) for (e, p), v in out.items()]


def unfixed_lines(f: dict, eco: str, pkg: str) -> bool:
    """True when at least one affected range for this package has no fix."""
    return any(a["ecosystem"] == eco and a["package"] == pkg and not a["fixed"] for a in f["affected"])


def _vkey(v: str):
    parts = re.split(r"[.\-+]", v)
    return [(0, int(p)) if p.isdigit() else (1, p) for p in parts]


def fix_prompt(f: dict) -> str:
    """Deterministic, built only from feed data. Never model-written (prompt-injection guard).

    Every value interpolated here is checked again: versions must look like versions, and the
    advisory id like an id. Package names come only from Patchline's own watchlist (collect.py).
    """
    lines = []
    for eco, pkg, fixed in fixed_versions(f):
        where = MANIFEST.get(eco, "the dependency manifest")
        unverified = any(a.get("fix_unverified") for a in f["affected"] if a["ecosystem"] == eco and a["package"] == pkg)
        if not fixed and unverified:
            lines.append(
                f"The advisory says the {eco} package {pkg} has a fix, but its version string failed Patchline's format check, "
                f"so no version is given here. List every place this project uses {pkg} and which version is installed, "
                f"and report back so I can check the fixed version in the source advisory before upgrading."
            )
            continue
        if fixed:
            if len(fixed) == 1:
                target = f"version {fixed[0]} or later"
            else:
                target = "the patched release for the major line this project uses: " + ", ".join(fixed)
            lines.append(
                f"In this project, upgrade the {eco} package {pkg} to {target}. "
                f"Update {where}, reinstall dependencies, then run the full test suite and the build. "
                f"Read {pkg}'s release notes between the current version and the target for breaking changes, "
                f"and change only what the upgrade requires."
                + (f" Some older release lines of {pkg} have no fix; if this project is on one, move to a fixed line instead."
                   if unfixed_lines(f, eco, pkg) else "")
            )
        else:
            lines.append(
                f"There is no fixed release of the {eco} package {pkg} yet. Do not upgrade or remove it. "
                f"List every place this project uses {pkg} and which version is installed, and report back so I can decide on a workaround."
            )
    aid = f["id"] if _SAFE_ID.fullmatch(str(f.get("id", ""))) else "see the Patchline page"
    lines.append(f"Advisory: {aid}.")
    return " ".join(lines)


_URL = re.compile(r"https?://\S+|www\.\S+", re.I)
_TAGS = re.compile(r"<[^>]*>")


def clean_feed_text(s: str, limit: int) -> str:
    s = _TAGS.sub("", _URL.sub("", s or ""))
    s = re.sub(r"[`*#>\[\]]", "", s)  # markdown marks; underscores stay (they're in identifiers like client_max_size)
    s = re.sub(r"\s+", " ", s).strip()
    return (s[: limit - 1].rstrip() + "…") if len(s) > limit else s


def template_copy(f: dict) -> dict:
    """Data-only copy used when no model copy exists or model copy was rejected."""
    pkgs = ", ".join(sorted({a["package"] for a in f["affected"]}))
    rated = f["severity"] not in ("UNKNOWN", "NONE", None)
    sev = f["severity"].lower() if rated else "unrated"
    head = clean_feed_text(f.get("feed_summary") or "", 90) or f"{pkgs}: {sev} advisory"
    what = f"A {sev}-severity advisory affects {pkgs}." if rated else f"An advisory with no severity rating affects {pkgs}."
    fixes = [f"{p} {v[0]}" + (" (or the patch for your major line)" if len(v) > 1 else "") for _, p, v in fixed_versions(f) if v]
    if fixes:
        plain = what + " Fixed in " + "; ".join(fixes) + ". The source summary below has the details."
    else:
        plain = what + " There is no fixed release yet. The source summary below has the details."
    eco = sorted({a["ecosystem"] for a in f["affected"]})
    who = f"Projects that install {pkgs} from {'/'.join(eco)} in an affected version range, directly or through another package."
    u, _ = clamp_urgency(f, None)
    return {"headline": head, "plain": plain[:600], "who": who[:240], "urgency": u, "source": "template"}


def pt_date(t: dt.datetime | None = None) -> str:
    return (t or now_utc()).astimezone(PT).date().isoformat()
