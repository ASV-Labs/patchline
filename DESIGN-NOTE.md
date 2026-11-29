# Patchline design note (mandatory design gate, WDI-010)

## v2, 2026-11-29: night desk + scroll hero

Gate re-run 2026-11-29 for the home page as `software-product` (composition: interactive-demo led by a cinematic cold open; style atlas: AI Product; borrowed moves: Cinematic Cold Open, Technical Documentation Density Transplanted to Marketing, numbered-spine). Per-page notes and scores: `site/gate/`.

- **Hero:** one scroll-scrubbed story in three chapters: 01 Exposure (red, 2 a.m., hood up), 02 Triage (gray, hood down), 03 Defense (blue, 6 a.m., composed). Same person and jacket throughout. Footage is generated (Comfy Cloud: Nano Banana 2.1 keyframes, Kling v3 first/last-frame transitions) and shows no product UI: the monitor is out-of-focus bokeh. Concept agreed with Gemini 4 Neon and Charles on 2026-11-29 (literal colored caps rejected: reads as Red Hat or a political hat, and color-morphing caps flicker). Brief: project doc `build/patchline-hero-brief.md`.
- **Delivery:** `public/hero/d` (96 frames, 1600px, about 2.3 MB) and `public/hero/m` (72 frames, 720x1290), drawn to one canvas in a 340vh sticky section; first frame is a WebP poster; two-wave loading; LRU of 12 decoded bitmaps; DPR capped at 1.5. `hero-boot.js` sets the mode before paint; `hero.js` scrubs. Reduced motion or no JS: three static chapters with their keyframe stills (`public/hero/kf`).
- **Chrome:** navy `#090D14` surface, text `#E7ECF3` (16.6:1), blue `#2563EB` fills / `#5B9BFF` links for actions, red `#C81E1E` / `#FF6B6E` only for Patch now urgency and chapter 01. Type: Archivo (variable, condensed for display) and JetBrains Mono, self-hosted (OFL, licences in `public/fonts`); CSP adds `font-src 'self'`.
- Everything below the hero is the same live data as v1: Stack Watch (the operating proof), today's lead and hardening check, the ruled index, the numbered spine with the last run, the signup.

## v1, 2026-11-28 (superseded look; structure and evidence rules still apply)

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
