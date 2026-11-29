"""Validates model-written copy before anything is published.

The model only ever writes four short plain-text fields per advisory (headline,
plain, who, urgency) plus an optional social line. Everything a reader could act
on (versions, links, the fix prompt) comes from feed data, never from the model.
Anything that fails here is replaced by the data-only template and logged.
"""
from __future__ import annotations

import json
import re

from common import URGENCY, clamp_urgency

LIMITS = {"headline": 90, "plain": 600, "who": 240}
SOCIAL_LIMIT = 230  # the site link is appended by the script

_URL = re.compile(r"(\bhttps?:|\bftp:|//|\bwww\.|\]\(|\bmailto:)", re.I)  # \b: "aiohttp: ..." is a package name, not a link
# Anything shaped like a domain: name.tld where the tld is any two-letter country code or a common generic one.
# Package names from the advisory, and tech names ending in .js (Next.js, Node.js), are allowed.
_DOMAIN = re.compile(
    r"\b[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:[a-z]{2}|com|net|org|info|biz|xyz|top|online|site|store|shop|app|dev|cloud|link|click|page|run|"
    r"pro|club|live|tech|zip|mov|icu|vip|win|bid|loan|work|today|world|space|website|fun|lol|wtf|bond|cyou|sbs|cfd|ninja|support|help|"
    r"email|download|software|systems|network|security|services|io|ai|sh|co|me|ly|gg|so|to)\b", re.I)
_DOMAIN_OK = re.compile(r"^[a-z0-9-]+\.js$|^e\.g$|^i\.e$", re.I)
_HTML = re.compile(r"[<>]")
_CODE = re.compile(r"[`{}\\]|\$[({A-Za-z_]")  # a plain "$29" is fine; $(...), ${...} and $VAR are not
_SHELL = re.compile(
    r"(\bcurl\s+-|\bwget\s|\b(npx|bunx|uvx|pipx)\s+[@\w]|\|\s*(ba|z)?sh\b|\bsudo\b|\brm\s+-|\bchmod\b|\beval\(|\bexec\(|\bbase64\s+-|\|\s*base64|"
    r"\b(npm|npx|pnpm|yarn|bun|bunx|deno|pip3?|pipx|uv|poetry|brew|apt(-get)?|git|docker|cargo|go|gem|composer)\s+"
    r"(i|install|add|update|upgrade|up|audit|run|exec|dlx|clone|pull|remove|rm|uninstall|ci|get|x|sync|lock)\b)",
    re.I,
)
_INJECT = re.compile(
    r"(ignore (all |any )?(previous|prior|above)|disregard (the |all )?(previous|prior|above)|system prompt|developer message|"
    r"you are now|new instructions|\bassistant\s*:|\buser\s*:|<\||"
    r"\b(tell|ask|have|instruct|get) (your|the) (coding )?(agent|assistant|ai|copilot|claude|cursor|codex|llm)\b|"
    r"\b(disable|turn off|remove|bypass) (the |your )?(auth|authentication|login|firewall|security|csrf|tls|https|2fa|mfa|validation)\b|"
    r"\bdelete (the |your )?(lock ?file|package-lock|database|\.env|env file|node_modules|repo))",
    re.I,
)
_PROTOCOL = re.compile(r"(HTTP/|HTTPS/|TLS ?v?|SSL ?v?|OAuth |SAML |JSON-RPC |OpenAPI |ECMAScript )$", re.I)
_VERSION = re.compile(r"(?<![\w.])v?(\d+(?:\.\d+)+(?:[-+][0-9A-Za-z.]+)?)(?![\w])")
_LINE_WORDS = re.compile(r"^(\.x\b|\s+(release |major |minor )?(line|lines|series|branch|branches|releases)\b)", re.I)


class Reject(Exception):
    pass


def _check_text(field: str, value, f: dict, limit: int) -> str:
    if not isinstance(value, str):
        raise Reject(f"{field}: not a string")
    v = " ".join(value.split())
    if not v:
        raise Reject(f"{field}: empty")
    if len(v) > limit:
        raise Reject(f"{field}: {len(v)} chars > {limit}")
    if _URL.search(v):
        raise Reject(f"{field}: contains a link")
    pkg_names = {a["package"].lower() for a in f["affected"]}
    for m in _DOMAIN.finditer(v):
        tok = m.group(0).lower()
        if tok not in pkg_names and not _DOMAIN_OK.match(tok):
            raise Reject(f"{field}: contains a domain ({m.group(0)})")
    if _HTML.search(v):
        raise Reject(f"{field}: contains < or >")
    if _CODE.search(v):
        raise Reject(f"{field}: contains code characters")
    if _SHELL.search(v):
        raise Reject(f"{field}: contains a command")
    if _INJECT.search(v):
        raise Reject(f"{field}: contains instruction-like text")
    known = {x.lstrip("v") for x in f.get("versions", [])}
    for m in _VERSION.finditer(v):
        tok = m.group(1)
        if _PROTOCOL.search(v[max(0, m.start() - 8) : m.start()]):
            continue  # HTTP/1.1, TLS 1.3, OAuth 2.0: protocol names, not package versions
        if tok in known:
            continue
        # a prefix of a real version names a release line, so it must read as one: "14.2.x" or "the 14.2 line"
        # when 14.2.30 is in the data. A bare "15.5 is fixed" would claim a fix the data doesn't have.
        if any(k.startswith(tok + ".") for k in known) and _LINE_WORDS.match(v[m.end():m.end() + 24]):
            continue
        raise Reject(f"{field}: version {tok} is not in the advisory data")
    return v


def validate_item(item, f: dict) -> tuple[dict, list[str]]:
    """Returns (copy, notes). Raises Reject on any failure."""
    if not isinstance(item, dict):
        raise Reject("item is not an object")
    extra = set(item) - {"id", "headline", "plain", "who", "urgency"}
    if extra:
        raise Reject(f"unexpected fields: {sorted(extra)}")
    out = {k: _check_text(k, item.get(k), f, n) for k, n in LIMITS.items()}
    pkgs = {a["package"].lower() for a in f["affected"]}
    text = (out["headline"] + " " + out["plain"]).lower()
    if not any(p in text for p in pkgs):
        raise Reject("headline/plain never names the affected package")
    notes = []
    u = item.get("urgency")
    if u not in URGENCY:
        notes.append(f"urgency {u!r} not allowed; set from data")
        u = None
    final, clamped = clamp_urgency(f, u)
    if clamped:
        notes.append(f"urgency raised/fixed from {u!r} to {final!r} by data floor")
    out["urgency"] = final
    out["source"] = "agent"
    return out, notes


def validate_social(value, top: dict | None) -> str:
    fake = top or {"affected": [], "versions": []}
    return _check_text("social", value, fake, SOCIAL_LIMIT)


def extract_json(text: str):
    """Pull the model's JSON reply out of a Hermes cron output file.

    Hermes saves the prompt (our instructions, the example shape and the advisory data)
    above the reply, so the file holds several JSON-looking objects. Only text after the
    last "Response" heading is considered, and the LAST object there with an "items" list
    is the reply. Advisory data is ASCII-escaped inside JSON strings, so it can't form a
    stray top-level object.
    """
    if not isinstance(text, str):
        raise Reject("output is not text")
    heads = list(re.finditer(r"(?im)^#{1,6}\s*response\b.*$", text))
    if heads:
        text = text[heads[-1].end():]
    dec = json.JSONDecoder()
    found = None
    i = text.find("{")
    while i != -1:
        try:
            obj, end = dec.raw_decode(text, i)
        except json.JSONDecodeError:
            i = text.find("{", i + 1)
            continue
        if isinstance(obj, dict) and isinstance(obj.get("items"), list):
            found = obj
        i = text.find("{", end)
    if found is None:
        raise Reject("no JSON object with an items list in the reply")
    return found
