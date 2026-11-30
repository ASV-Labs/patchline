"""CVSS base scores and severities from a vector string. Standard library only.

Used when a feed record carries a CVSS vector but no severity label (PYSEC records often do), so
Patchline never files a critical bug as "unrated". Covers CVSS 3.0, 3.1 and 4.0 base metrics.

- 3.x: the formula in the FIRST CVSS v3.1 specification, section 7, including its Roundup.
- 4.0: the FIRST CVSS v4.0 macrovector method (spec section 8). The lookup values in
  cvss4_lookup.json come from the FIRST specification and reference calculator; they are data.
  Threat and environmental metrics are honoured if present (E, CR/IR/AR, M*), as in the spec.

tests/test_cvss.py checks every one of the 104,976 CVSS 4.0 base vectors and a broad sample of 3.x
vectors against an independent implementation when it is installed.
"""
from __future__ import annotations

import json
import math
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

_V4 = json.loads(Path(__file__).with_name("cvss4_lookup.json").read_text())


def severity(score: float | None) -> str:
    """Qualitative rating, FIRST spec table (same bands for 3.x and 4.0)."""
    if score is None:
        return "UNKNOWN"
    if score == 0:
        return "NONE"
    if score < 4.0:
        return "LOW"
    if score < 7.0:
        return "MODERATE"  # "Medium" in the spec; OSV/GHSA spell it MODERATE
    if score < 9.0:
        return "HIGH"
    return "CRITICAL"


def _parse(vector: str) -> tuple[str, dict[str, str]] | None:
    if not isinstance(vector, str) or len(vector) > 400:
        return None
    parts = vector.strip().split("/")
    head = parts[0]
    if head not in ("CVSS:3.0", "CVSS:3.1", "CVSS:4.0"):
        return None
    m: dict[str, str] = {}
    for p in parts[1:]:
        if ":" not in p:
            return None
        k, v = p.split(":", 1)
        if k in m:
            return None
        m[k] = v
    return head[5:], m


def base_score(vector: str) -> float | None:
    """Base score for a CVSS 3.0/3.1/4.0 vector, or None if the vector is malformed or another version."""
    p = _parse(vector)
    if not p:
        return None
    ver, m = p
    try:
        return _score3(m) if ver.startswith("3") else _score4(m)
    except (KeyError, ValueError, TypeError):
        return None


# ---------------------------------------------------------------- CVSS 3.x
_W3 = {
    "AV": {"N": 0.85, "A": 0.62, "L": 0.55, "P": 0.2},
    "AC": {"L": 0.77, "H": 0.44},
    "UI": {"N": 0.85, "R": 0.62},
    "C": {"H": 0.56, "L": 0.22, "N": 0.0},
}


def _roundup(x: float) -> float:
    """CVSS v3.1 Roundup (Appendix A): smallest number, to one decimal place, >= x, robust to float error."""
    i = int(round(x * 100000))
    if i % 10000 == 0:
        return i / 100000.0
    return (math.floor(i / 10000) + 1) / 10.0


def _score3(m: dict[str, str]) -> float:
    scope_changed = {"U": False, "C": True}[m["S"]]
    pr = {"N": 0.85, "L": 0.68 if scope_changed else 0.62, "H": 0.5 if scope_changed else 0.27}[m["PR"]]
    c, i, a = (_W3["C"][m[k]] for k in ("C", "I", "A"))
    iss = 1 - (1 - c) * (1 - i) * (1 - a)
    impact = 7.52 * (iss - 0.029) - 3.25 * (iss - 0.02) ** 15 if scope_changed else 6.42 * iss
    exploit = 8.22 * _W3["AV"][m["AV"]] * _W3["AC"][m["AC"]] * pr * _W3["UI"][m["UI"]]
    if impact <= 0:
        return 0.0
    if scope_changed:
        return _roundup(min(1.08 * (impact + exploit), 10))
    return _roundup(min(impact + exploit, 10))


# ---------------------------------------------------------------- CVSS 4.0
_LV = {
    "AV": {"N": 0.0, "A": 0.1, "L": 0.2, "P": 0.3}, "PR": {"N": 0.0, "L": 0.1, "H": 0.2}, "UI": {"N": 0.0, "P": 0.1, "A": 0.2},
    "AC": {"L": 0.0, "H": 0.1}, "AT": {"N": 0.0, "P": 0.1},
    "VC": {"H": 0.0, "L": 0.1, "N": 0.2}, "VI": {"H": 0.0, "L": 0.1, "N": 0.2}, "VA": {"H": 0.0, "L": 0.1, "N": 0.2},
    "SC": {"H": 0.1, "L": 0.2, "N": 0.3}, "SI": {"S": 0.0, "H": 0.1, "L": 0.2, "N": 0.3}, "SA": {"S": 0.0, "H": 0.1, "L": 0.2, "N": 0.3},
    "CR": {"H": 0.0, "M": 0.1, "L": 0.2}, "IR": {"H": 0.0, "M": 0.1, "L": 0.2}, "AR": {"H": 0.0, "M": 0.1, "L": 0.2},
}
_REQUIRED4 = ("AV", "AC", "AT", "PR", "UI", "VC", "VI", "VA", "SC", "SI", "SA")
_ALLOWED4 = {"AV": "NALP", "AC": "LH", "AT": "NP", "PR": "NLH", "UI": "NPA", "VC": "HLN", "VI": "HLN", "VA": "HLN",
             "SC": "HLN", "SI": "HLN", "SA": "HLN"}


def _m4(m: dict[str, str], k: str) -> str:
    v = m.get(k, "X")
    if k == "E" and v == "X":
        return "A"
    if k in ("CR", "IR", "AR") and v == "X":
        return "H"
    mv = m.get("M" + k, "X")
    return mv if mv != "X" else v


def _macro(m: dict[str, str]) -> list[int]:
    g = lambda k: _m4(m, k)  # noqa: E731
    av, pr, ui = g("AV"), g("PR"), g("UI")
    if av == "N" and pr == "N" and ui == "N":
        eq1 = 0
    elif (av == "N" or pr == "N" or ui == "N") and av != "P":
        eq1 = 1
    else:
        eq1 = 2
    eq2 = 0 if g("AC") == "L" and g("AT") == "N" else 1
    vc, vi, va = g("VC"), g("VI"), g("VA")
    eq3 = 0 if vc == "H" and vi == "H" else (1 if "H" in (vc, vi, va) else 2)
    if g("SI") == "S" or g("SA") == "S":  # MSI/MSA "S" (Safety) reaches here through the M* override
        eq4 = 0
    elif "H" in (g("SC"), g("SI"), g("SA")):
        eq4 = 1
    else:
        eq4 = 2
    eq5 = {"A": 0, "P": 1, "U": 2}[g("E")]
    eq6 = 0 if (g("CR") == "H" and vc == "H") or (g("IR") == "H" and vi == "H") or (g("AR") == "H" and va == "H") else 1
    return [eq1, eq2, eq3, eq4, eq5, eq6]


def _score4(m: dict[str, str]) -> float:
    for k in _REQUIRED4:
        if m.get(k) not in _ALLOWED4[k]:
            raise ValueError(k)
    g = lambda k: _m4(m, k)  # noqa: E731
    if all(g(k) == "N" for k in ("VC", "VI", "VA", "SC", "SI", "SA")):
        return 0.0
    mv = _macro(m)
    key = "".join(map(str, mv))
    look = _V4["lookup"]
    value = look[key]
    e1, e2, e3, e4, e5, e6 = mv

    def lower(*delta):
        k = "".join(str(a + b) for a, b in zip(mv, delta))
        return look.get(k)

    s_eq1, s_eq2 = lower(1, 0, 0, 0, 0, 0), lower(0, 1, 0, 0, 0, 0)
    if e3 == 0 and e6 == 0:
        # FIRST's reference calculator uses Math.max(left, right), which is NaN if either is missing
        left, right = lower(0, 0, 0, 0, 0, 1), lower(0, 0, 1, 0, 0, 0)
        s_eq36 = max(left, right) if left is not None and right is not None else None
    elif e3 == 1 and e6 == 0:
        s_eq36 = lower(0, 0, 0, 0, 0, 1)
    elif e6 == 1 and e3 in (0, 1):
        s_eq36 = lower(0, 0, 1, 0, 0, 0)
    else:
        s_eq36 = lower(0, 0, 1, 0, 0, 1)
    s_eq4, s_eq5 = lower(0, 0, 0, 1, 0, 0), lower(0, 0, 0, 0, 1, 0)

    mc = _V4["max_composed"]
    maxes = [a + b + c + d + e for a in mc["eq1"][str(e1)] for b in mc["eq2"][str(e2)] for c in mc["eq3"][str(e3)][str(e6)]
             for d in mc["eq4"][str(e4)] for e in mc["eq5"][str(e5)]]
    dist = {}
    for mx in maxes:
        mxm = dict(x.split(":") for x in mx.strip("/").split("/"))
        dist = {k: _LV[k][g(k)] - _LV[k][mxm[k]] for k in _LV}
        if all(d >= 0 for d in dist.values()):
            break
    cur = {
        1: dist["AV"] + dist["PR"] + dist["UI"],
        2: dist["AC"] + dist["AT"],
        36: dist["VC"] + dist["VI"] + dist["VA"] + dist["CR"] + dist["IR"] + dist["AR"],
        4: dist["SC"] + dist["SI"] + dist["SA"],
    }
    ms = _V4["max_severity"]
    max_sev = {1: ms["eq1"][str(e1)] * 0.1, 2: ms["eq2"][str(e2)] * 0.1, 36: ms["eq3eq6"][str(e3)][str(e6)] * 0.1, 4: ms["eq4"][str(e4)] * 0.1}
    n, total = 0, 0.0
    for eq, nxt in ((1, s_eq1), (2, s_eq2), (36, s_eq36), (4, s_eq4)):
        if nxt is not None and value - nxt >= 0:
            n += 1
            total += (value - nxt) * (cur[eq] / max_sev[eq])
    if s_eq5 is not None and value - s_eq5 >= 0:
        n += 1  # eq5 contributes no distance (spec: percent_to_next_eq5 = 0)
    value = value - (total / n if n else 0.0)
    value = min(10.0, max(0.0, value))
    return float(Decimal(value + 1e-6).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP))


def severity_of_vector(vector: str | None) -> tuple[str, float | None]:
    s = base_score(vector) if vector else None
    return severity(s), s
