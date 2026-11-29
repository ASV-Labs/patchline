# Patchline design note (mandatory design gate, WDI-010)

Gate run: 2026-11-28, `web-design-intelligence/00_Design_Gate` (design-gate.json v3), `web-design-memory` START_HERE. Verified after build with `design_gate.py verify`.

```text
Project/topic:          Patchline, a security desk for apps built with AI coding tools
Page or site type:      directory (the advisory library is a genuine collection of comparable records)
Primary audience:       people shipping apps with Claude Code, Cursor, Codex, Hermes; not security experts
Primary user action:    paste a package.json / lockfile / requirements.txt into Stack Watch and see what affects them
Secondary user action:  subscribe to the 6 a.m. brief
Emotional tone:         calm, precise, newsroom bulletin; no fear-selling, no hacker cliches
Content density:        high on library/advisory pages, low on the front page
Device priority:        desktop first (people paste manifests from laptops), fully usable on phones
Interaction level:      one tool (Stack Watch), filters on the library, copy buttons
Motion level:           none beyond focus/hover states
Trust requirement:      very high: every fact links to its source; the agent's runs are public
Conversion pressure:    low (subscribe, optional sponsor slot)
Implementation stack:   one Cloudflare Worker, server-rendered HTML, one small external JS file, D1
```

- **Selected composition:** curated-index, tiered. The front page leads with the day's brief as an editorial lead, Stack Watch as the working tool, then the library as a dense text index with metadata (number, severity, package, layer, fixed version, date). The full library has designed filter views by layer and severity. Entries carry metadata rather than being equal boxes.
- **Primitives:** `numbered-spine` for "How the agent runs" (01 Collect, 02 Write, 03 Check, 04 Publish, each with real content and a link to the live evidence) and for the hardening check. `honesty-band` for the quiet-day truth ("0 new advisories in the last 7 days is normal"), the email cap, "last agent run N minutes ago" and the no-warranty line.
- **Style atlas match:** none exists for `directory` (pending in design-gate.json). Closest tone: editorial bulletin / newspaper dispatch: a masthead, a dateline, rules between sections, a serif display face over a monospace data face.
- **Borrowed moves (3, moves not pages):** newspaper masthead with dateline and edition line; a security-bulletin record layout (fact table above narrative); terminal-free monospace for versions and ids only.
- **Chrome:** two colours, paper `#F3EFE6` and ink `#16130F`, plus one accent, signal orange `#C2410C`, used only for urgency and the primary action. Severity is shown in words and weight, not a rainbow. No gradients.
- **Type:** system serif display (Iowan Old Style / Charter / Georgia), system sans body, ui-monospace for data. No web-font fetch, so the CSP stays strict and the first paint is fast.
- **Why not cards/columns:** advisories are records to scan and compare, so they get a ruled index, not a card wall. "How it works" is a sequence, so it gets a numbered spine. Card budget used: 0 of 1.
- **Forbidden defaults rejected:** equal-height card wall (a ruled index instead); centered vague hero (a masthead with a dateline and the day's real lead); icon feature grid (a numbered spine with live evidence); gradient blobs (two flat colours); fake dashboard (real counts from real data, each with its source); stock imagery (none).
- **Evidence objects:** every number on the page carries a label and a link: library count to the data repo, runs to the run log, "last run" to the commit, advisories to OSV.
- **Responsive and accessibility:** single column under 760px. Tables collapse to stacked rows with labels. Visible focus, 4.5:1 contrast minimum (ink on paper is about 15:1; the accent is used on paper only at large or bold sizes), form labels, `aria-live` on Stack Watch results, no information carried by colour alone, `prefers-reduced-motion` respected.
- **Public link preview (WDI-013):** title, description and `og:` tags on every shareable route. There's no image card at launch; an honest text card beats a generic generated image.
- **Product media (WDI-014):** no screenshots. The operating proof is the live tool and the public run log.
