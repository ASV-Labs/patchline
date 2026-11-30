# Patchline runbook

Patchline is one Cloudflare Worker (`site/`) and one Hermes agent (`agent/`). The agent runs on a Mac mini under its own non-admin macOS user. It never runs on the VPS.

## 1. Mac mini setup (Jarvis)

Do everything as the dedicated user `patchline`.

1. **Keys.** Generate two ed25519 keys. Claude registers the public halves as deploy keys: `patchline-read` (read-only on ASV-Labs/patchline) and `patchline-data-write` (write on ASV-Labs/patchline-data).
   ```
   ssh-keygen -t ed25519 -N "" -C patchline-read -f ~/.ssh/patchline-read
   ssh-keygen -t ed25519 -N "" -C patchline-data-write -f ~/.ssh/patchline-data-write
   ```
   Add this to `~/.ssh/config`:
   ```
   Host gh-patchline
     HostName github.com
     User git
     IdentityFile ~/.ssh/patchline-read
     IdentitiesOnly yes
   Host gh-patchline-data
     HostName github.com
     User git
     IdentityFile ~/.ssh/patchline-data-write
     IdentitiesOnly yes
   ```
2. **Clone both repos.**
   ```
   git clone gh-patchline:ASV-Labs/patchline.git ~/patchline
   git clone gh-patchline-data:ASV-Labs/patchline-data.git ~/patchline-data
   git -C ~/patchline-data config user.name "Patchline Agent"
   git -C ~/patchline-data config user.email patchline-agent@asv-labs.com
   mkdir -p ~/.patchline-work ~/.config/patchline && chmod 700 ~/.config/patchline
   ```
3. **Signing key.** Keymaster delivers the publish signing key. Store it at `~/.config/patchline/signing_key` with mode 600; it's the same value as the Worker secret `PUBLISH_SIGNING_KEY`. Then create `~/.config/patchline/env` (mode 600):
   ```
   export PATCHLINE_WORKER=https://patchline.asv-labs.com
   export PATCHLINE_KEY_FILE=$HOME/.config/patchline/signing_key
   export PATCHLINE_WRITE_OUTPUT_DIR=<the patchline-write job's output dir, see step 5>
   ```
4. **Scripts.** Symlink the wrappers into the profile's Hermes scripts dir (`~/.hermes/scripts`, or the `patchline` profile's own scripts dir):
   ```
   for s in collect prepare publish; do ln -sf ~/patchline/agent/bin/patchline-$s.sh ~/.hermes/scripts/patchline-$s.sh; done
   ```
   Requirements: Python 3.9 or later (standard library only) and git. Nothing to install.
5. **Cron jobs.** Create these in the `patchline` profile. Pin the timezone to America/Los_Angeles (in the profile config or the system TZ) and turn on catch-up. Confirm the exact flags against `hermes cron create --help` on the mini; flag names change between versions.

   | Job | Schedule (PT) | Mode | What |
   |---|---|---|---|
   | `patchline-collect` | `30 5,11,17,23 * * *` | `--no-agent --script patchline-collect.sh` | pull feeds, write fact files |
   | `patchline-write` | `35 5,11,17,23 * * *` | LLM job, `--script patchline-prepare.sh`, **no toolsets** (empty enabled toolsets), deliver local | the model writes copy as JSON |
   | `patchline-publish` | `50 5,11,17,23 * * *` | `--no-agent --script patchline-publish.sh`, deliver to the Command group | validate, commit, push, signal the Worker |

   Prompt for `patchline-write` (the script supplies all the instructions and data):
   > Follow the instructions in the context above exactly. Reply with only the JSON object it asks for, and nothing else.

   After creating it, set `PATCHLINE_WRITE_OUTPUT_DIR` in the env file to that job's output dir. Hermes saves each reply at `cron/output/<job_id>/<timestamp>.md` under the profile's Hermes home.
6. **Watchdog.** In Jarvis's own profile (not `patchline`), create an hourly no-agent job running `agent/bin/patchline-watchdog.sh` and delivering to the Command group. It alerts when patchline-data has had no commit for 7 hours, when any main page stops answering 200, and when there's no brief for today after 07:00 Pacific.

## 2. Verify before leaving it unattended

1. `hermes cron run patchline-collect`. Expect no output, and `~/patchline-data/state/last_collect.json` updated.
2. `hermes cron run patchline-write`. If there's nothing to write, the script prints `{"wakeAgent": false}` and no model runs. Otherwise a new `.md` appears in the output dir containing one JSON object.
3. **No-tools check:** `grep -c tool_call` on that reply's session log should be 0. If the job ran tools, it is misconfigured; stop and fix the toolsets.
4. `hermes cron run patchline-publish`. Expect no output (success). Check the new commit on GitHub, then `https://patchline.asv-labs.com/log` should show the run.

## 3. First deploy of the Worker (site-deploy on the box)

The profile `patchline` is in ASV-Labs/site-deploy. Keymaster's token goes at `deploy/patchline/cf-token`. The hostname `patchline.asv-labs.com` had no DNS record before, so `FIRST_DEPLOY_REPLACE_DNS` is not needed.
```
DRY_RUN=1 FIRST_DEPLOY=1 site-deploy.sh deploy patchline ASV-Labs/patchline <main sha>
DRY_RUN=0 FIRST_DEPLOY=1 site-deploy.sh deploy patchline ASV-Labs/patchline <main sha>
```
Then Keymaster sets the Worker secrets `RESEND_API_KEY`, `PUBLISH_SIGNING_KEY`, `TURNSTILE_SECRET`, `IP_SALT` (32+ random bytes) and `STRIPE_WEBHOOK_SECRET`.

The D1 database `patchline` (id `41362187-32b2-49c0-a07a-2c4e4f73823e`) already exists with its schema applied. Non-secret config lives in D1 `meta` as `cfg:EMAIL_FROM`, `cfg:POSTAL_ADDRESS`, `cfg:SPONSOR_PAYMENT_LINK`, `cfg:SPONSOR_PAYMENT_LINK_ID` (optional; defaults to the live link's id), `cfg:SPONSOR_REVIEW_EMAIL` (optional) and `cfg:TURNSTILE_SITEKEY`. The Worker creates its sponsor tables itself on first use. Changing these needs no redeploy.

## 4. Day to day

- **Sponsors:** the sponsor pays through the Stripe payment link (`cfg:SPONSOR_PAYMENT_LINK`), entering their name, link and line at checkout. Stripe calls `POST /api/stripe/webhook`; the Worker stores the order in D1 `sponsor_orders` as `paid` and emails the reviewer (`cfg:SPONSOR_REVIEW_EMAIL`, default saltyengineer@asv-labs.com) a one-click review link. **Approve** schedules the next open 7-day slot and emails the buyer the dates. **Decline** marks it declined and links to the payment in Stripe; a person issues the refund there, and the `charge.refunded` event marks the order refunded. Sponsors are no longer kept in patchline-data.
  - One-time setup (Charles / Keymaster): in Stripe, add a webhook endpoint `https://patchline.asv-labs.com/api/stripe/webhook` for `checkout.session.completed`, `checkout.session.async_payment_succeeded` and `charge.refunded`. Keymaster stores its signing secret as the Worker secret `STRIPE_WEBHOOK_SECRET`. Until it is set the endpoint answers 503 and nothing is recorded.
  - The payment link needs three text custom fields with keys `sponsorname` (max 60), `sponsorurl` (max 200) and `sponsorline` (max 120).
- **Social:** the agent drafts `social/<date>.json` every morning. A person or the social bot posts it.
- **Email cap:** Resend's free plan allows 100 emails a day. The Worker stops at 90 and tells new signups to use RSS. Upgrading is spend, so it's Charles's call.
- **Something wrong:** the publish job prints to the Command group, and the watchdog fires after 7 quiet hours. Each run record in `runs/` says what was rejected and why.

## Upgrades

- **Collector v2 (Nov 29, 2026).** The first collect after the upgrade sees advisory files written before source parts existed and rebuilds them from OSV once: about 90 seconds and one larger commit. Written copy and first-seen dates are kept; copy is redone only where the facts it describes changed. Nothing to do by hand.
- The agent jobs now share a lock at `~/.patchline-work/lock`. A crash leaves the directory behind; it's treated as stale after 45 minutes.

## Fallbacks

| Problem | Do this |
|---|---|
| Hermes profile not ready | Run the three scripts from Jarvis's existing profile with the same schedules, and move them later |
| Model sign-in missing | The write job gets no reply, so publish uses data-only copy. The site stays correct, just plainer |
| Worker signal fails | The site keeps serving the previous commit. Fix the key, then rerun the publish job |
| Resend not verified | Briefs still publish to `/today` and RSS |
