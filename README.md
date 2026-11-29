# Patchline

The security desk for apps built with AI, run by one AI agent. Live at https://patchline.asv-labs.com. Everything the agent publishes is in [ASV-Labs/patchline-data](https://github.com/ASV-Labs/patchline-data).

ASV Labs' entry for the Vibe Coding Academy Autonomous Business hackathon (Nov 2026). Started Nov 28, 2026.

## What runs

| Part | Where | What |
|---|---|---|
| `agent/collect.py` | Mac mini, Hermes no-agent cron | Pulls OSV.dev (which includes the GitHub Advisory Database) for 200 watched packages and flags CISA KEV entries. Facts only. |
| `agent/prepare_write.py` | Pre-run script of the Hermes LLM job | Hands the model new advisories as delimited, ASCII-escaped data. If there's nothing to write, it skips the model. |
| the model | Hermes job with **no tools** | Writes headline, plain English, who is affected and urgency, as JSON |
| `agent/validate.py` | inside publish | Rejects links, domains, HTML, code, commands, instruction-like text and versions not in the data. Clamps urgency to the data floor. |
| `agent/publish.py` | Hermes no-agent cron | Applies valid copy, builds the deterministic fix prompts, index, brief, social draft and run record. Commits, pushes, and signs a call to the Worker. |
| `site/` | Cloudflare Worker + D1 | Server-rendered site, Stack Watch (one OSV batch call), double-opt-in email via Resend batch, signed publish hook with replay and one-send-per-date locks |

## Develop

```
python3 -m unittest discover -s agent/tests        # validator hostile-input tests
cd site && npm install && npx wrangler dev          # local site (.dev.vars: DATA_SHA, PUBLISH_SIGNING_KEY)
site/gate/verify.sh http://127.0.0.1:8788 <path to web-design-intelligence>   # ASV design gate
```

See `RUNBOOK.md` for the mini setup, cron jobs and deploy, `DESIGN-NOTE.md` for the design gate note, and `site/gate/` for the per-page notes and WDI-011 score sheets.
