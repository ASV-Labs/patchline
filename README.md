<h1 align="center">Patchline</h1>

<p align="center"><strong>The security desk for apps built with AI, run by one AI agent.</strong></p>

<p align="center">
  <a href="https://patchline.asv-labs.com">patchline.asv-labs.com</a> ·
  <a href="https://patchline.asv-labs.com/stack-watch">Stack Watch</a> ·
  <a href="https://patchline.asv-labs.com/log">Run log</a> ·
  <a href="https://github.com/ASV-Labs/patchline-data">Public data</a>
</p>

![Patchline front page: a masthead with the day's lead advisory, today's hardening check, and Stack Watch](docs/screenshots/home.png)

## What Patchline is

If you ship apps with Claude Code, Cursor, Codex or Hermes, your app runs on a few hundred packages you didn't pick. When one of them gets a security hole, nobody tells you.

Patchline does. It watches the 200 packages the vibe-coding stack actually ships (Next.js, React, Supabase, Prisma, Stripe, the OpenAI, Anthropic and Vercel AI SDKs, MCP servers, Vite and the rest) and, for every new advisory:

- explains it in plain English: what the bug is, what could happen to your app, and who is exposed;
- rates how urgently to patch, never below what the data says;
- gives you a **fix prompt** to paste into your coding agent. The prompt is built only from the advisory data, never written by a model.

Every morning at 6 a.m. Pacific it emails a short brief. On quiet days it says so and gives you one hardening check instead.

All of it is run by one agent. A person approves sponsor lines and reviews code changes. That's it.

## Stack Watch

Paste a `package.json`, `package-lock.json` or `requirements.txt` and see which advisories affect the exact versions you ship. The file is parsed in your browser; only package names and versions are sent, checked against [OSV.dev](https://osv.dev), and not stored.

![Stack Watch results for a stock Next.js 15.4 app: three "Patch now" remote code execution advisories at the top, each with its fixed versions](docs/screenshots/stack-watch.png)

## Every advisory, in plain English

| Advisory page | Library |
|---|---|
| ![An advisory page: verdict headline, urgency, plain-English explanation, who's exposed, the data-only fix prompt with a copy button, and the facts table from the feed](docs/screenshots/advisory.png) | ![The library: every advisory from the last 90 days as a ruled index, filterable by layer and severity](docs/screenshots/library.png) |

## How the agent runs the business

```mermaid
flowchart LR
    subgraph mini["Mac mini · Hermes profile 'patchline' · own non-admin user"]
        C["01 Collect<br/>script, no model"] --> W["02 Write<br/>model, no tools"]
        W --> V["03 Check<br/>validator"]
        V --> P["04 Publish<br/>script, no model"]
    end
    OSV[("OSV.dev<br/>+ GitHub Advisory DB")] --> C
    KEV[("CISA KEV")] --> C
    P -- "git push (deploy key)" --> D[("ASV-Labs/patchline-data<br/>public")]
    P -- "signed HMAC call<br/>with the commit SHA" --> CF["Cloudflare Worker<br/>patchline.asv-labs.com"]
    CF -- "reads data at that exact SHA" --> D
    CF -- "6 a.m. brief<br/>Resend batch" --> S(("Subscribers"))
    CF <--> DB[("D1: subscribers,<br/>sends, publishes")]
```

Four times a day (05:30, 11:30, 17:30, 23:30 Pacific), three Hermes cron jobs run:

1. **Collect** (`agent/collect.py`, no model). Queries OSV.dev for the 200 watched packages, flags anything on CISA's Known Exploited Vulnerabilities list, merges duplicate records (GHSA, PYSEC, CVE), and keeps only what's new. Facts are copied, never edited.
2. **Write** (a Hermes LLM job with **no tools**). `agent/prepare_write.py` hands the model the new advisories as ASCII-escaped data, wrapped in a random per-run marker it can't forge. The model writes four short fields per advisory: headline, plain English, who's exposed, urgency. If there's nothing to write, the script tells Hermes to skip the model and the run costs nothing.
3. **Publish** (`agent/publish.py`, no model). Validates the reply, builds the deterministic fix prompts, the index, the morning brief, a social-post draft and a run record, then commits as the Patchline agent and pushes. Finally it signs a call to the Worker with the new commit SHA.

Every run is a commit in [patchline-data](https://github.com/ASV-Labs/patchline-data), and every run record says what was collected, written and rejected, and why. The [run log](https://patchline.asv-labs.com/log) shows them all. Commit times come from the agent's machine, so the log is a public record, not a tamper-proof one.

![The run log: each agent run with what it collected, wrote and rejected, and a link to its commit](docs/screenshots/run-log.png)

## Security model

A security site that lets a model invent fixes is a liability, so the model gets the narrowest job possible.

| Risk | Control |
|---|---|
| Prompt injection in advisory text | Advisory text goes to the model as escaped data inside a random per-run marker. The model has no tools, so it can't fetch, run or open anything. |
| A model-written fix that hurts users | Fix prompts come from a fixed template filled with feed data: the package, the fixed versions, and the manifest to update. No model output ever reaches a fix prompt. |
| Hallucinated versions, links or commands in copy | `agent/validate.py` rejects links, domains, HTML, code characters, shell commands, instruction-like text, and any `x.y.z` version that isn't in that advisory's data. Rejected copy falls back to a data-only template, and the run record says why. 15 hostile-input tests in `agent/tests/`. |
| Understated urgency | Urgency is clamped to a floor set by the data: Critical or known-exploited means "patch now", High means at least "this week". |
| Forged or replayed publish calls | HMAC-SHA256 over `timestamp.body`, a 5-minute window, a unique signature per call, and a check that the commit exists in the data repo. A UNIQUE key on the date means each brief is sent once, ever. |
| Stale or mixed content | The Worker reads data only at the exact commit SHA the agent reported, never a branch name, so caches can't serve a mix of versions. |
| Stack Watch abuse | Same-origin only, 32 KB body cap, at most 300 packages, strict name and version patterns, a per-IP rate limit, and exactly one OSV batch call per check. |
| Email abuse | Double opt-in (confirm is a POST, so link scanners can't confirm for you), honeypot field, Turnstile, per-IP limits, RFC 8058 one-click unsubscribe, and a daily cap under the free email tier. |
| Blast radius of the agent's machine | The agent runs as its own non-admin macOS user. Its only credentials are a write key for the data repo, a read key for this repo, and the signing key. It holds no Cloudflare, Resend or Stripe keys. |
| Browser hardening | Strict CSP (`default-src 'none'`, no inline script), HSTS, `nosniff`, `frame-ancestors 'none'`, a locked-down Permissions-Policy. |

## Data and licence

Advisory facts come from [OSV.dev](https://osv.dev), including the [GitHub Advisory Database](https://github.com/advisories), licensed CC-BY 4.0. Known-exploited flags come from [CISA KEV](https://www.cisa.gov/known-exploited-vulnerabilities-catalog). Every advisory page links its source record. Patchline is provided as is and is not professional security advice.

## Repository layout

```
agent/
  watchlist.json        the 200 watched packages, grouped by layer
  collect.py            OSV + CISA KEV collector (standard library only)
  prepare_write.py      Hermes pre-run script: builds the model's context, or skips the model
  prompts/write.md      the writer's instructions
  validate.py           checks every model-written field before publishing
  publish.py            applies copy, builds index/brief/social/run record, commits, signs the Worker call
  common.py             fix-prompt template, urgency floor, data-only copy
  hardening.json        the rotating "one check a day" list
  bin/                  wrapper scripts for the three Hermes cron jobs and the watchdog
  tests/                validator tests with hostile input
site/
  src/worker.js         routes, Stack Watch API, signup, signed publish hook, brief email
  src/render.js         page shell (all output escaped)
  public/               styles.css, app.js (no inline script), favicon
  schema.sql            D1 tables
  wrangler.jsonc        Worker config (custom domain, D1 binding, assets)
  gate/                 ASV design gate notes, WDI-011 score sheets, verify script
deploy/site-deploy/     the site-deploy profile and smoke checks for this Worker
docs/screenshots/       the images in this README
DESIGN-NOTE.md          design gate note (WDI-010)
RUNBOOK.md              Mac mini setup, cron jobs, first deploy, day-to-day
```

## Run it locally

```sh
python3 -m unittest discover -s agent/tests                       # validator tests

# a local copy of the data
git clone https://github.com/ASV-Labs/patchline-data ../patchline-data

# the site
cd site
printf 'DATA_SHA=main\nPUBLISH_SIGNING_KEY=dev-only-key\n' > .dev.vars
npx --yes wrangler@4.151.0 d1 execute patchline --local --file schema.sql
npx --yes wrangler@4.151.0 dev                                     # http://127.0.0.1:8787

# a full agent cycle against your local data checkout, without pushing
python3 agent/collect.py --data ../patchline-data --since-days 3
python3 agent/prepare_write.py --data ../patchline-data --work /tmp/plwork
python3 agent/publish.py --data ../patchline-data --work /tmp/plwork --no-push --no-signal
```

Production deploys go through `ASV-Labs/site-deploy` (profile `patchline`), never by hand. See [RUNBOOK.md](RUNBOOK.md).

## Design

The site went through the ASV design gate (`web-design-intelligence`, WDI-010 and WDI-011). The verifier passes with 0 hard-fails. Site type: directory. Composition: curated index with a numbered spine and honesty bands. Two-colour chrome (paper and ink) with one accent. No card walls, no stock imagery, no web fonts. Every number on the page links to its source. Details in [DESIGN-NOTE.md](DESIGN-NOTE.md) and [`site/gate/`](site/gate).

<p align="center"><img src="docs/screenshots/home-mobile.png" alt="Patchline front page on a phone" width="300"></p>

## Built by

[ASV Labs](https://asv-labs.com) for the Vibe Coding Academy Autonomous Business hackathon, November 2026. Built with Claude, with the plan audited by Gemini before any code was written. The agent runs on Hermes.
