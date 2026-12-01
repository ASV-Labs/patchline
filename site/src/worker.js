// Patchline: Cloudflare Worker. Server-rendered pages, Stack Watch API, signup, signed publish hook.
// Content is read from the public ASV-Labs/patchline-data repo at an exact commit SHA (never a branch
// name once the agent has published), so cached copies can never be stale or mixed.

import { renderPage, esc, fmtDate, ago, sevLabel, urgencyLabel, layerLabel } from "./render.js";
import { baseScore, severity as cvssSeverity } from "./cvss.js";

const DATA_REPO = "ASV-Labs/patchline-data";
const SITE = "https://patchline.asv-labs.com";
const EMAIL_DAILY_CAP = 90; // Resend free plan: 100/day; keep headroom
const MAX_STACK_BODY = 32 * 1024;
const MAX_STACK_PKGS = 300; // per request; the page sends bigger lockfiles in batches
const HERO_FRAMES = { d: 96, m: 72 }; // scroll-hero frame counts in public/hero/{d,m}/NNN.webp
const OSV_BATCH = "https://api.osv.dev/v1/querybatch";

const CFG_KEYS = ["EMAIL_FROM", "POSTAL_ADDRESS", "SPONSOR_PAYMENT_LINK", "SPONSOR_PAYMENT_LINK_ID", "SPONSOR_REVIEW_EMAIL", "TURNSTILE_SITEKEY", "CF_BEACON_TOKEN"];
// The live $29 Stripe payment link (not a secret: its URL is on /sponsor). cfg:SPONSOR_PAYMENT_LINK_ID overrides it.
const SPONSOR_PLINK = "plink_1UgzKWPXkmSGPbXBnzOpExad";
const SPONSOR_DAYS = 7;
const SPONSOR_REVIEWER = "saltyengineer@asv-labs.com";

// Non-secret settings can live in D1 (meta key "cfg:NAME") so they change without a redeploy.
// Secrets (RESEND_API_KEY, PUBLISH_SIGNING_KEY, TURNSTILE_SECRET, STRIPE_WEBHOOK_SECRET, IP_SALT) only ever come from Worker secrets.
async function withConfig(env) {
  const out = Object.create(env);
  try {
    const rows = (await env.DB.prepare("SELECT key, value FROM meta WHERE key LIKE 'cfg:%'").all()).results || [];
    for (const r of rows) {
      const k = r.key.slice(4);
      if (CFG_KEYS.includes(k) && !env[k]) out[k] = r.value;
    }
  } catch (_) {}
  return out;
}

export default {
  async fetch(request, rawEnv, ctx) {
    const url = new URL(request.url);
    const env = await withConfig(rawEnv);
    try {
      const res = await route(request, env, ctx, url);
      return withHeaders(res, url);
    } catch (err) {
      console.error("unhandled", url.pathname, String(err && err.stack || err).slice(0, 500));
      return withHeaders(html(500, renderPage({ title: "Something broke", body: `<section class="wrap narrow"><h1 class="display">Something broke on our side.</h1><p>The error is logged. Try again in a minute, or read the <a href="https://github.com/${DATA_REPO}">raw data</a> meanwhile.</p></section>` })), url);
    }
  },
};

// ---------------------------------------------------------------- routing
async function route(request, env, ctx, url) {
  const p = url.pathname.replace(/\/+$/, "") || "/";
  const m = request.method;

  if (p === "/internal/publish") return m === "POST" ? publishHook(request, env, ctx) : text(405, "Method not allowed");
  if (p === "/api/stripe/webhook") return m === "POST" ? stripeWebhook(request, env, ctx) : text(405, "Method not allowed");
  if (p === "/sponsor/review") return sponsorReview(request, env, url);
  if (p === "/api/stack" && m === "POST") return stackWatchApi(request, env);
  if (p === "/api/advisories" && m === "POST") return advisoryInfoApi(request, env);
  if (p === "/subscribe" && m === "POST") return subscribe(request, env, url);
  if (p === "/confirm") return confirm(request, env, url);
  if (p === "/unsubscribe") return unsubscribe(request, env, url);
  if (m !== "GET" && m !== "HEAD") return text(405, "Method not allowed");

  if (p === "/") return home(env, url);
  if (p === "/today") return briefPage(env, null);
  if (p.startsWith("/brief/")) return briefPage(env, p.slice(7));
  if (p.startsWith("/a/")) return advisoryPage(env, decodeURIComponent(p.slice(3)));
  if (p === "/library") return libraryPage(env, url);
  if (p === "/stack-watch") return stackPage(env);
  if (p === "/log") return logPage(env);
  if (p === "/sponsor") return sponsorPage(env);
  if (p === "/about") return aboutPage(env);
  if (p === "/privacy") return privacyPage(env);
  if (p === "/terms") return termsPage(env);
  if (p === "/rss.xml") return rss(env);
  if (p === "/sitemap.xml") return sitemap(env);
  if (p === "/robots.txt") return text(200, `User-agent: *\nAllow: /\nDisallow: /internal/\nDisallow: /confirm\nDisallow: /unsubscribe\nSitemap: ${SITE}/sitemap.xml\n`);
  if (p === "/llms.txt") return llms(env);
  if (p === "/healthz") return json(200, { ok: true, sha: await currentSha(env) });
  return notFound();
}

// ---------------------------------------------------------------- data access
async function currentSha(env) {
  try {
    const row = await env.DB.prepare("SELECT value FROM meta WHERE key = 'data_sha'").first();
    if (row && /^[0-9a-f]{40}$/.test(row.value)) return row.value;
  } catch (_) { /* table missing before migration */ }
  return env.DATA_SHA || "main";
}

async function dataFile(env, path, sha) {
  sha = sha || (await currentSha(env));
  const base = env.DATA_BASE || `https://raw.githubusercontent.com/${DATA_REPO}`;
  const u = `${base}/${sha}/${path}`;
  const immutable = /^[0-9a-f]{40}$/.test(sha);
  const cache = caches.default;
  const key = new Request(u);
  let res = await cache.match(key);
  // The edge cache is shared with fetch()'s cf cache, so a hit can be a stored upstream 404.
  // Never parse a non-200 as data: a missing optional file (e.g. sponsors.json) is null, not a 500.
  if (res && res.status === 404) return null;
  if (!res || !res.ok) {
    res = await fetch(u, { cf: { cacheTtlByStatus: { "200-299": immutable ? 86400 : 60, "404": 60, "500-599": 0 } } });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`data fetch ${res.status} ${path}`);
    res = new Response(res.body, res);
    res.headers.set("Cache-Control", immutable ? "public, max-age=86400" : "public, max-age=60");
    await cache.put(key, res.clone());
  }
  try {
    return await res.json();
  } catch (_) {
    throw new Error(`data parse failed ${path}`);
  }
}

async function index(env) { return (await dataFile(env, "index.json")) || { advisories: [], count: 0 }; }
async function runs(env) { return (await dataFile(env, "runs/index.json")) || { runs: [] }; }
async function hardening(env) { return (await dataFile(env, "hardening.json")) || []; }
// Sponsors live in D1 (written by the Stripe webhook, approved by a person), not in the data repo.
async function sponsors(env) {
  try {
    await ensureSponsorSchema(env);
    return ((await env.DB.prepare("SELECT sponsor_name AS name, sponsor_url AS url, sponsor_line AS line, start, end FROM sponsor_orders WHERE status = 'approved' AND end >= ? ORDER BY start").bind(ptDate()).all()).results || [])
      .map((r) => ({ ...r, approved: true }));
  } catch (e) {
    console.error("sponsors", String(e).slice(0, 200));
    return [];
  }
}
async function briefDates(env) { return ((await dataFile(env, "briefs/index.json")) || { dates: [] }).dates; }

function activeSponsor(list, date) {
  return (list || []).find((s) => s && s.approved === true && typeof s.url === "string" && /^https:\/\/[^\s"<>]+$/.test(s.url)
    && typeof s.name === "string" && typeof s.line === "string" && s.line.length <= 160 && s.start <= date && date <= s.end) || null;
}

function ptDate(d = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

async function lastPublish(env) {
  try {
    return await env.DB.prepare("SELECT sha, run_id, received_at FROM publishes ORDER BY id DESC LIMIT 1").first();
  } catch (_) { return null; }
}

async function subscriberCount(env) {
  try {
    const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM subscribers WHERE status = 'active'").first();
    return r ? r.n : 0;
  } catch (_) { return 0; }
}

// ---------------------------------------------------------------- pages
async function home(env, url) {
  const [idx, rs, checks, dates, last, subs] = await Promise.all([index(env), runs(env), hardening(env), briefDates(env), lastPublish(env), subscriberCount(env)]);
  const latestDate = dates[0];
  const brief = latestDate ? await dataFile(env, `briefs/${latestDate}.json`) : null;
  const byId = Object.fromEntries(idx.advisories.map((a) => [a.id, a]));
  const top = brief && brief.top ? byId[brief.top] : idx.advisories[0];
  const check = brief ? checks.find((c) => c.id === brief.hardening) : checks[0];
  const lastRun = rs.runs[0];
  const week = idx.advisories.filter((a) => Date.now() - Date.parse(a.published) < 7 * 864e5).length;
  const month = idx.advisories.filter((a) => Date.now() - Date.parse(a.published) < 30 * 864e5).length;
  const recent = idx.advisories.slice(0, 14);
  const subscribed = url.searchParams.get("s");

  const pk = esc(String(countPackages(idx)));
  const body = `
${heroSection(pk, lastRun, idx)}

<section class="wrap tool" id="stack-watch" aria-labelledby="sw-h" data-wdi-product-proof="runnable-dom" data-wdi-source-ref="ASV-Labs/patchline site/public/app.js component:stack-watch">
  <div class="tool-head"><p class="eyebrow"><b>01</b> Stack Watch</p><h2 id="sw-h" class="section-h">What hits <em>your</em> app?</h2>
  <p>Paste or drop a lockfile: npm, pnpm, yarn, bun, uv, poetry or Pipfile, or a <span class="mono">package.json</span> or <span class="mono">requirements.txt</span>. It's parsed in your browser. Only package names and versions are sent, checked live against OSV.dev. The list isn't saved.</p>
  <p class="fine">Every hit is rated and ranked. Hits in Patchline's library link to a plain-English page with a fix prompt for your coding agent; older ones link to OSV.dev with their severity and fixed version.</p></div>
  ${stackForm()}
</section>

<section class="wrap desk" aria-labelledby="lead-h">
  <p class="eyebrow"><b>02</b> On the desk ${esc(fmtDate(latestDate || ptDate()))}</p>
  <div class="lead-grid">
  <article class="lead">
    <p class="kicker" id="lead-h">${brief && !brief.quiet ? "Today's lead" : "Most serious this fortnight"}</p>
    ${top ? `<h2 class="headline"><a href="/a/${encodeURIComponent(top.id)}">${esc(top.headline)}</a></h2>
    <p class="meta">${urgencyBadge(top.urgency)} <span>${esc(sevLabel(top.severity))}</span> <span class="mono">${esc(pkgLine(top))}</span> <span>${esc(fmtDate(top.published))}</span></p>` : `<p>No advisories yet.</p>`}
    <p class="honesty"><strong>${week === 0 ? "Quiet week." : `${week} new this week.`}</strong> ${week === 0 ? "No new advisories hit the watched packages in the last 7 days. That's normal; most days are quiet. " : ""}${month} in the last 30 days, ${idx.count} in the library. <a href="https://github.com/${DATA_REPO}">Every record is public.</a></p>
  </article>
  ${check ? `<aside class="check" aria-labelledby="check-h">
    <p class="kicker" id="check-h">Today's hardening check</p>
    <h3>${esc(check.title)}</h3>
    <p>${esc(check.why)}</p>
    <details><summary>Prompt for your coding agent</summary><pre class="prompt" id="check-prompt">${esc(check.prompt)}</pre><button class="copy" data-copy="check-prompt" type="button">Copy prompt</button></details>
  </aside>` : ""}
  </div>
</section>

<section class="wrap" aria-labelledby="recent-h">
  <div class="row-head"><div><p class="eyebrow"><b>03</b> The record</p><h2 id="recent-h" class="section-h">Latest advisories</h2></div><a class="more" href="/library">Full library (${idx.count}) →</a></div>
  ${advisoryTable(recent)}
</section>

<section class="wrap spine-wrap" aria-labelledby="how-h">
  <p class="eyebrow"><b>04</b> How one agent runs the desk</p>
  <h2 id="how-h" class="section-h">Four steps. <em>Every run public.</em></h2>
  <ol class="spine">
    <li><span class="n">01</span><div><h3>Collect</h3><p>Scheduled four times a day (5:30, 11:30, 17:30 and 23:30 Pacific), a script pulls the OSV.dev feed, which carries the GitHub Advisory Database, for ${pk} watched packages, scores any advisory the feed left unrated from its CVSS vector, and flags anything on CISA's known-exploited list. No model involved.</p></div></li>
    <li><span class="n">02</span><div><h3>Write</h3><p>A Hermes agent with no tools reads advisories as data, newest and most serious first, and writes a headline, a plain-English explanation and who's exposed. It never writes links or fixes, and may mention a version only if the advisory data has it.</p></div></li>
    <li><span class="n">03</span><div><h3>Check</h3><p>A validator rejects links, code, commands, invented version numbers and urgency below what the data says. Rejected copy falls back to the facts alone, and the run log says why.</p></div></li>
    <li><span class="n">04</span><div><h3>Publish</h3><p>Each run is a public commit in <a href="https://github.com/${DATA_REPO}/commits/main">patchline-data</a>. At 6 a.m. Pacific the brief goes out by email. ${lastRun ? `Last run: <a href="/log">${esc(ago(lastRun.finished))}</a>, ${esc(String(lastRun.written))} written, ${esc(String(lastRun.rejected))} rejected.` : ""}</p></div></li>
  </ol>
</section>

<section class="subscribe" id="subscribe" aria-labelledby="sub-h"><div class="wrap subscribe-in">
  <div><p class="eyebrow"><b>05</b> The 6 a.m. brief</p><h2 id="sub-h" class="section-h">Wake up to the fix.</h2><p>One short email a day: anything new that hits the stack, the most serious open item, and one hardening check. Quiet days say so. Every email has an unsubscribe link, and mail apps that support it show a one-click unsubscribe button.</p></div>
  ${subscribeForm(env, subscribed)}
</div></section>`;
  return html(200, renderPage({ title: "Patchline: the security desk for apps built with AI", description: "Plain-English security advisories for the vibe-coding stack, a fix prompt for your coding agent, and a 6 a.m. brief. Run by one AI agent.", path: "/", body, env }));
}

function heroSection(pk, lastRun, idx) {
  const kf = (n, alt, eager) => `<picture><source media="(max-width: 760px) and (orientation: portrait)" srcset="/hero/kf/m${n}.webp" width="900" height="1612"><img data-wdi-media-role="editorial-photography" data-wdi-provenance="generated still, Comfy Cloud (Nano Banana 2.1 + Kling v3), 2026-11-29; no product UI" src="/hero/kf/d${n}.webp" alt="${alt}" width="1600" height="893" ${eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async"></picture>`;
  return `<script src="/hero-boot.js?v=2"></script>
<section class="hero" id="hero" aria-label="The security desk for apps built with AI" data-hero data-frames-d="${HERO_FRAMES.d}" data-frames-m="${HERO_FRAMES.m}">
  <div class="hero-stage">
    <picture class="hero-poster" aria-hidden="true"><source media="(max-width: 760px) and (orientation: portrait)" srcset="/hero/kf/m1.webp"><img data-wdi-media-role="editorial-photography" data-wdi-provenance="generated still, Comfy Cloud (Nano Banana 2.1 + Kling v3), 2026-11-29; no product UI" src="/hero/kf/d1.webp" alt="" width="1600" height="893" fetchpriority="high" decoding="async"></picture>
    <div class="hero-frames" aria-hidden="true"><img data-wdi-media-role="editorial-photography" data-wdi-provenance="generated still, Comfy Cloud (Nano Banana 2.1 + Kling v3), 2026-11-29; no product UI" alt="" width="1600" height="894" decoding="async"><img data-wdi-media-role="editorial-photography" data-wdi-provenance="generated still, Comfy Cloud (Nano Banana 2.1 + Kling v3), 2026-11-29; no product UI" alt="" width="1600" height="894" decoding="async"></div>
    <div class="hero-rail" aria-hidden="true"><i class="rail-fill"></i><i class="rail-dot r1"></i><i class="rail-dot r2"></i><i class="rail-dot r3"></i></div>
    <div class="hero-chapter ch-1" data-ch="1">${kf(1, "A developer hunched over a monitor in red light at 2 a.m., hood up, face hidden", true)}<div class="wrap"><div class="hero-copy">
      <p class="ch-label"><i></i><span data-n="01 / ">Exposure</span></p>
      <h1>You shipped with AI. You inherited hundreds of packages.</h1>
      <p class="hero-body">Next.js, Supabase, Stripe, the AI SDKs, MCP. When one of them gets a security hole, nobody tells you. Patchline does.</p>
      <p class="hero-body">Free: check your lockfile against every known advisory in seconds, and get a short 6 a.m. email when a new one hits the vibe-coding stack.</p>
      <p class="hero-cue" aria-hidden="true">Scroll ↓</p>
    </div></div></div>
    <div class="hero-chapter ch-2" data-ch="2">${kf(2, "The same developer, hood down, upright in flat gray pre-dawn light, reading the screen", false)}<div class="wrap"><div class="hero-copy">
      <p class="ch-label"><i></i><span data-n="02 / ">Triage</span></p>
      <h2>One agent reads the feeds four times a day.</h2>
      <p class="hero-body">It pulls new advisories from OSV.dev and CISA, writes each one up in plain English, and a validator checks its work. Every run is a public git commit.</p>
    </div></div></div>
    <div class="hero-chapter ch-3" data-ch="3">${kf(3, "The same developer, calm and composed in blue 6 a.m. light", false)}<div class="wrap"><div class="hero-copy">
      <p class="ch-label"><i></i><span data-n="03 / ">Defense</span></p>
      <h2>Wake up to the fix, not the fire.</h2>
      <p class="hero-body">A 6 a.m. brief, and for every advisory a fix prompt for your coding agent, built from the advisory data and never invented by the model.</p>
      <div class="hero-cta"><a class="button primary" href="#stack-watch">Check my stack</a><a class="button" href="#subscribe">Get the 6 a.m. brief</a></div>
      <p class="hero-receipt"><a href="/library">${idx.count} advisories in the library</a>${lastRun ? ` · agent last ran <a href="/log">${esc(ago(lastRun.finished))}</a>` : ""} · <a href="https://github.com/${DATA_REPO}/commits/main">every run on GitHub</a></p>
    </div></div></div>
  </div>
</section>
<script src="/hero.js?v=4" defer></script>`;
}

function countPackages(idx) {
  return idx.watched || 255;
}

function pkgLine(a) {
  const p = a.packages[0];
  const fixed = [...new Set(a.packages.flatMap((x) => x.fixed))];
  return `${p.name}${a.packages.length > 1 && a.packages.some((x) => x.name !== p.name) ? " +" : ""} ${fixed.length ? "fixed " + fixed.join(", ") : "no fix yet"}`;
}

function urgencyBadge(u) {
  return `<span class="urg urg-${esc(u)}">${esc(urgencyLabel(u))}</span>`;
}

function advisoryTable(rows) {
  if (!rows.length) return `<p class="honesty">Nothing matches.</p>`;
  return `<table class="index">
  <thead><tr><th scope="col">#</th><th scope="col">Advisory</th><th scope="col">Package</th><th scope="col">Fixed in</th><th scope="col">Urgency</th><th scope="col">Published</th></tr></thead>
  <tbody>${rows.map((a, i) => `<tr>
    <td class="num mono">${String(i + 1).padStart(2, "0")}</td>
    <td data-label="Advisory"><a href="/a/${encodeURIComponent(a.id)}">${esc(a.headline)}</a><span class="sub mono">${esc(a.id)} · ${esc(sevLabel(a.severity))}${a.kev ? " · known exploited" : ""}</span></td>
    <td data-label="Package" class="mono">${esc([...new Set(a.packages.map((p) => p.name))].join(", "))}<span class="sub">${esc(layerLabel(a.packages[0].layer))}</span></td>
    <td data-label="Fixed in" class="mono">${esc([...new Set(a.packages.flatMap((p) => p.fixed))].join(", ") || "no fix yet")}</td>
    <td data-label="Urgency">${urgencyBadge(a.urgency)}</td>
    <td data-label="Published" class="mono">${esc((a.published || "").slice(0, 10))}</td>
  </tr>`).join("")}</tbody></table>`;
}

function stackForm() {
  return `<form class="stack-form" id="stack-form" action="/stack-watch" method="get" novalidate>
    <label for="stack-input">Your manifest or lockfile</label>
    <textarea id="stack-input" name="manifest" rows="9" spellcheck="false" placeholder='{ "dependencies": { "next": "15.4.0", "@supabase/supabase-js": "2.45.0" } }'></textarea>
    <div class="form-row"><label class="file">Or choose a file <input type="file" id="stack-file" accept=".json,.txt,.lock,.yaml,.yml,.toml,text/plain,application/json"></label>
    <button type="submit" class="primary">Check my stack</button></div>
    <p class="fine">Ranges like <span class="mono">^15.4.0</span> are checked at their lowest version. Paste the lockfile for exact answers. Runs in JavaScript; with it off, use the <a href="/library">library</a>.</p>
  </form>
  <div id="stack-result" class="stack-result" aria-live="polite"></div>
  <noscript><p class="note">Stack Watch runs in your browser and needs JavaScript. Without it, search the <a href="/library">library</a> by package name.</p></noscript>`;
}

function subscribeForm(env, state) {
  const msg = state === "check" ? `<p class="note ok" role="status">Check your inbox for a confirmation link.</p>`
    : state === "confirmed" ? `<p class="note ok" role="status">You're subscribed. The next brief arrives at 6 a.m. Pacific.</p>`
    : state === "cap" ? `<p class="note warn" role="status">Today's confirmation emails are used up (we're on a free email plan). Try again tomorrow, or follow the <a href="/rss.xml">RSS feed</a>.</p>`
    : state === "bad" ? `<p class="note warn" role="status">That email address doesn't look right.</p>`
    : state === "human" ? `<p class="note warn" role="status">We couldn't confirm you're human. Complete the check below and try again.</p>`
    : state === "slow" ? `<p class="note warn" role="status">Too many attempts. Try again in an hour.</p>` : "";
  // After a confirm (or a signup), say so in place of the form: an empty form with a small note under it reads as "nothing happened".
  if (state === "confirmed" || state === "check") {
    const head = state === "confirmed" ? "You're subscribed." : "Check your inbox.";
    const body = state === "confirmed" ? "The next brief arrives at 6 a.m. Pacific. Every email has a one-click unsubscribe link."
      : "We sent a confirmation link. It works once, for 7 days. No email? Check spam, or sign up again tomorrow.";
    return `<div class="sub-form sub-done" role="status"><p class="sub-done-h">${head}</p><p>${body}</p></div>`;
  }
  const ts = env && env.TURNSTILE_SITEKEY ? `<div class="cf-turnstile" data-sitekey="${esc(env.TURNSTILE_SITEKEY)}"></div>` : "";
  return `<form class="sub-form" method="post" action="/subscribe">
    ${msg}
    <label for="email">Email</label>
    <div class="form-row"><input id="email" name="email" type="email" autocomplete="email" required maxlength="254"><button class="primary" type="submit">Get the brief</button></div>
    <input type="text" name="website" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">
    ${ts}
    <p class="fine">Double opt-in. We store your email address, whether you've confirmed, and when, plus a one-way hash of your IP address for rate limiting. <a href="/privacy">Privacy</a> has the details.</p>
  </form>`;
}

async function briefPage(env, date) {
  const dates = await briefDates(env);
  date = date || dates[0];
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return notFound();
  const brief = await dataFile(env, `briefs/${date}.json`);
  if (!brief) return notFound();
  const [idx, checks, sp] = await Promise.all([index(env), hardening(env), sponsors(env)]);
  const byId = Object.fromEntries(idx.advisories.map((a) => [a.id, a]));
  const check = checks.find((c) => c.id === brief.hardening);
  const top = brief.top ? byId[brief.top] : null;
  const sponsor = activeSponsor(sp, date);
  const i = dates.indexOf(date);
  const body = `<section class="wrap narrow brief">
  <p class="dateline"><span>Brief</span><span>${esc(fmtDate(date))}</span><span>${brief.counts.library} in library</span></p>
  <h1 class="display">${brief.quiet ? "Nothing new in the last 24 hours." : `${brief.new.length} new advisor${brief.new.length === 1 ? "y" : "ies"} for the stack.`}</h1>
  ${brief.quiet ? `<p class="honesty">No new advisories hit the watched packages since yesterday's brief. Quiet days are normal. Below: the most serious open item and today's check.</p>` : ""}
  ${brief.new.length ? `<h2 class="section-h">New</h2>${advisoryTable(brief.new.map((id) => byId[id]).filter(Boolean))}` : ""}
  ${top ? `<h2 class="section-h">Most serious this fortnight</h2><p class="headline"><a href="/a/${encodeURIComponent(top.id)}">${esc(top.headline)}</a></p><p class="meta">${urgencyBadge(top.urgency)} <span class="mono">${esc(pkgLine(top))}</span></p>` : ""}
  ${check ? `<h2 class="section-h">Hardening check: ${esc(check.title)}</h2><p>${esc(check.why)}</p><pre class="prompt" id="bp">${esc(check.prompt)}</pre><button class="copy" data-copy="bp" type="button">Copy prompt</button>` : ""}
  ${sponsor ? `<p class="sponsor">Sponsor: <a href="${esc(safeHref(sponsor.url, "#"))}" rel="sponsored noopener">${esc(sponsor.name)}</a>, ${esc(sponsor.line)}</p>` : ""}
  <nav class="pager">${dates[i + 1] ? `<a href="/brief/${dates[i + 1]}">← ${esc(fmtDate(dates[i + 1]))}</a>` : "<span></span>"}${i > 0 ? `<a href="/brief/${dates[i - 1]}">${esc(fmtDate(dates[i - 1]))} →</a>` : ""}</nav>
  </section>`;
  return html(200, renderPage({ title: `Patchline brief, ${fmtDate(date)}`, description: brief.quiet ? "Quiet day on the vibe-coding stack, plus today's hardening check." : `${brief.new.length} new advisories for the vibe-coding stack.`, path: `/brief/${date}`, body, env }));
}

async function advisoryPage(env, id) {
  if (!/^[A-Za-z0-9-]{6,64}$/.test(id)) return notFound();
  const f = await dataFile(env, `advisories/${id}.json`);
  if (!f) return notFound();
  if (f.moved_to && /^[A-Za-z0-9-]{6,64}$/.test(f.moved_to)) return Response.redirect(`${SITE}/a/${encodeURIComponent(f.moved_to)}`, 301);
  if (f.withdrawn) {
    return html(410, renderPage({ title: `${f.id} withdrawn | Patchline`, path: `/a/${f.id}`, noindex: true, env, body: `<section class="wrap narrow"><h1 class="display">Withdrawn by the source.</h1>
    <p>${esc(f.id)} was withdrawn upstream, so it's no longer in the library. <a href="${esc(safeHref(f.source && f.source.url, "https://osv.dev"))}" rel="noopener">The source record</a> says why.</p></section>` }));
  }
  const c = f.copy || {};
  const refs = (f.references || []).filter((r) => r && safeHref(r.url));
  const sevNote = f.severity_source && !String(f.severity_source).startsWith("feed")
    ? `<p class="fine">The feed gives no severity label for this one. Patchline scored it from the feed's CVSS vector (${esc(f.severity_source.replace(/ \(.*\)$/, ""))}).</p>` : "";
  const writer = c.source === "agent" ? `Written by ${esc(c.writer || "the Patchline agent")}, checked by the validator.` : "Plain copy from feed data only; the agent hasn't written this one yet.";
  const rows = f.affected.map((a) => `<tr><td class="mono">${esc(a.package)}</td><td>${esc(a.ecosystem)}</td><td class="mono">${esc(a.introduced.join(", ") || "0")}</td><td class="mono">${esc(a.fixed.join(", ") || "none yet")}${a.last_affected.length ? `<span class="sub">last affected ${esc(a.last_affected.join(", "))}</span>` : ""}</td></tr>`).join("");
  const body = `<article class="wrap narrow advisory">
  <p class="dateline"><span class="mono">${esc(f.id)}</span>${f.cves.length ? `<span class="mono">${esc(f.cves.join(" "))}</span>` : ""}<span>${esc(fmtDate(f.published))}</span></p>
  <h1 class="display">${esc(c.headline || f.feed_summary || f.id)}</h1>
  <p class="meta">${urgencyBadge(c.urgency || "when-convenient")} <span>${esc(sevLabel(f.severity))}</span>${f.kev ? ` <strong class="kev">Known exploited (CISA)</strong>` : ""}</p>
  <p class="lede">${esc(c.plain || "")}</p>
  <h2 class="section-h">Who's exposed</h2><p>${esc(c.who || "")}</p>
  <h2 class="section-h">Fix prompt for your coding agent</h2>
  <pre class="prompt" id="fp">${esc(f.fix_prompt || "")}</pre><button class="copy" data-copy="fp" type="button">Copy prompt</button>
  <p class="fine">Built from the feed data only, never written by a model. Review the change before you ship it.</p>
  <h2 class="section-h">Facts from the feed</h2>
  <table class="facts"><thead><tr><th scope="col">Package</th><th scope="col">Registry</th><th scope="col">Introduced</th><th scope="col">Fixed</th></tr></thead><tbody>${rows}</tbody></table>
  ${f.cvss ? `<p class="fine mono">CVSS ${esc(f.cvss)}</p>` : ""}${sevNote}
  <p class="fine">Published ${esc(fmtDate(f.published))}${f.first_seen ? `, first seen by Patchline ${esc(fmtDate(f.first_seen))}` : ""}${f.modified ? `, last changed upstream ${esc(fmtDate(f.modified))}` : ""}. Sources: <a href="${esc(safeHref(f.source && f.source.url, "https://osv.dev"))}" rel="noopener">${esc((f.source && f.source.name) || "OSV.dev")}</a>; CISA's known-exploited list, rechecked on every run.</p>
  <h2 class="section-h">Source summary</h2>
  <blockquote class="source"><p>${esc(f.feed_summary || "")}</p>${f.feed_details ? `<details><summary>Full source text</summary><div class="source-text">${esc(f.feed_details).replace(/\n/g, "<br>")}</div></details>` : ""}</blockquote>
  <p class="fine">Source: <a href="${esc(safeHref(f.source && f.source.url, "https://osv.dev"))}" rel="noopener">${esc(f.source.name)}</a>, licensed CC-BY 4.0. ${writer}</p>
  ${refs.length ? `<h2 class="section-h">References</h2><ul class="refs">${refs.map((r) => `<li><a href="${esc(safeHref(r.url))}" rel="noopener nofollow">${esc(shortUrl(r.url))}</a> <span class="sub">${esc(String(r.type || "web").toLowerCase())}</span></li>`).join("")}</ul>` : ""}
  </article>`;
  return html(200, renderPage({ title: `${c.headline || f.id} | Patchline`, description: (c.plain || f.feed_summary || "").slice(0, 160), path: `/a/${f.id}`, body, env }));
}

function shortUrl(u) {
  try { const x = new URL(u); return (x.host + x.pathname).replace(/\/$/, "").slice(0, 80); } catch (_) { return u.slice(0, 80); }
}

async function libraryPage(env, url) {
  const idx = await index(env);
  const layer = url.searchParams.get("layer") || "";
  const sev = url.searchParams.get("severity") || "";
  const q = (url.searchParams.get("q") || "").trim().toLowerCase().slice(0, 80);
  let rows = idx.advisories;
  if (layer) rows = rows.filter((a) => a.packages.some((p) => p.layer === layer));
  if (sev) rows = rows.filter((a) => a.severity === sev);
  if (q) rows = rows.filter((a) => a.headline.toLowerCase().includes(q) || a.id.toLowerCase().includes(q) || a.packages.some((p) => p.name.toLowerCase().includes(q)));
  const layers = ["framework", "auth", "database", "payments", "ai-sdk", "mcp", "build-and-tooling"];
  const counts = Object.fromEntries(layers.map((l) => [l, idx.advisories.filter((a) => a.packages.some((p) => p.layer === l)).length]));
  const body = `<section class="wrap">
  <h1 class="display">The library</h1>
  <p class="lede">Advisories that hit a watched package, newest first: everything published in the 90 days before launch, and everything since. ${idx.count} records.</p>
  ${idx.awaiting_copy ? `<p class="honesty">${esc(String(idx.agent_written))} of ${idx.count} have plain-English copy from the agent so far. The other ${esc(String(idx.awaiting_copy))} show the facts from the feed until it gets to them, newest and most serious first.</p>` : ""}
  <form class="filters" method="get" action="/library">
    <label for="q">Search</label><input id="q" name="q" value="${esc(q)}" placeholder="package or GHSA id">
    <label for="severity">Severity</label><select id="severity" name="severity"><option value="">Any</option>${["CRITICAL", "HIGH", "MODERATE", "LOW"].map((s) => `<option value="${s}"${s === sev ? " selected" : ""}>${sevLabel(s)}</option>`).join("")}</select>
    <input type="hidden" name="layer" value="${esc(layer)}"><button type="submit">Filter</button>
  </form>
  <nav class="layers" aria-label="Filter by layer"><a href="/library"${!layer ? ' aria-current="page"' : ""}>All</a>${layers.map((l) => `<a href="/library?layer=${l}"${l === layer ? ' aria-current="page"' : ""}>${esc(layerLabel(l))} <span class="mono">${counts[l]}</span></a>`).join("")}</nav>
  ${advisoryTable(rows.slice(0, 400))}
  </section>`;
  return html(200, renderPage({ title: "Advisory library | Patchline", description: "Every recent security advisory for the vibe-coding stack, in plain English.", path: "/library", body, env }));
}

async function stackPage(env) {
  const body = `<section class="wrap tool" data-wdi-product-proof="runnable-dom" data-wdi-source-ref="ASV-Labs/patchline site/public/app.js component:stack-watch"><div class="tool-head"><p class="kicker">Stack Watch</p><h1 class="display">What affects your app?</h1>
  <p>Paste or drop a lockfile: npm, pnpm, yarn, bun, uv, poetry or Pipfile, or a <span class="mono">package.json</span> or <span class="mono">requirements.txt</span>. It's parsed in your browser. Only package names and versions are sent, checked live against OSV.dev. The list isn't saved.</p>
  <p class="fine">Every hit is rated and ranked. Hits in Patchline's library link to a plain-English page with a fix prompt for your coding agent; older ones link to OSV.dev with their severity and fixed version. Big lockfiles are checked in batches of 300, direct dependencies first.</p></div>${stackForm()}</section>`;
  return html(200, renderPage({ title: "Stack Watch | Patchline", description: "Paste your package.json or lockfile and see which security advisories affect your app.", path: "/stack-watch", body, env }));
}

async function logPage(env) {
  const rs = await runs(env);
  let pubs = [], sends = [];
  try { pubs = (await env.DB.prepare("SELECT sha, run_id, received_at FROM publishes ORDER BY id DESC LIMIT 500").all()).results || []; } catch (_) {}
  try { sends = (await env.DB.prepare("SELECT date, status, recipients, sent_at FROM sends ORDER BY date DESC LIMIT 60").all()).results || []; } catch (_) {}
  const shaByRun = Object.fromEntries(pubs.map((p) => [p.run_id, p.sha]));
  const scheduled = rs.runs.filter((r) => r.label === "scheduled").length;
  const first = rs.runs.filter((r) => r.label === "scheduled").slice(-1)[0];
  const sendLabel = { sent: "sent", "partial-cap": "sent to part of the list (daily email cap)", "no-subscribers": "no subscribers yet", "not-configured": "not sent: email not set up", failed: "not sent: email provider error, retried next run", "failed-partly": "sent to some; provider error", "no-brief": "not sent: brief missing", sending: "sending" };
  const body = `<section class="wrap">
  <h1 class="display">Run log</h1>
  <p class="lede">Every run of the agent, newest first. Each one is a commit in the public <a href="https://github.com/${DATA_REPO}/commits/main">patchline-data</a> repo, with a record of what was collected, written and rejected, and why.</p>
  <p class="honesty">${scheduled} scheduled run${scheduled === 1 ? "" : "s"}${first ? ` since ${esc(fmtDateTime(first.started))}` : ""}, and ${rs.runs.length - scheduled} started by hand (labelled below). Commit times come from the agent's machine. This is a public record, not a tamper-proof one.</p>
  <table class="index log"><thead><tr><th scope="col">#</th><th scope="col">Run</th><th scope="col">New</th><th scope="col">Written</th><th scope="col">Rejected</th><th scope="col">Model</th><th scope="col">Site updated</th></tr></thead><tbody>
  ${rs.runs.slice(0, 120).map((r, i) => `<tr><td class="num mono"><a href="${runUrl(r)}">${String(rs.runs.length - i).padStart(3, "0")}</a></td>
  <td data-label="Run"><a href="${runUrl(r)}">${esc(fmtDateTime(r.finished))}</a><span class="sub">${r.label === "scheduled" ? "scheduled" : `started by hand (${esc(r.label)})`}${r.brief ? " · built the brief" : ""}</span></td>
  <td data-label="New" class="mono"><a href="${runUrl(r)}">${esc(String(r.new))}</a></td><td data-label="Written" class="mono"><a href="${runUrl(r)}">${esc(String(r.written))}</a></td><td data-label="Rejected" class="mono"><a href="${runUrl(r)}">${esc(String(r.rejected))}</a></td>
  <td data-label="Model">${esc(modelLabel(r.model))}</td>
  <td data-label="Site updated" class="mono">${shaByRun[r.run_id] ? `<a href="https://github.com/${DATA_REPO}/commit/${esc(shaByRun[r.run_id])}">yes · ${esc(shaByRun[r.run_id].slice(0, 7))}</a>` : `<span class="sub">no signal received</span>`}</td></tr>`).join("")}
  </tbody></table>
  <h2 class="section-h">Brief emails</h2>
  ${sends.length ? `<table class="index log"><thead><tr><th scope="col">Brief</th><th scope="col">Result</th><th scope="col">Recipients</th><th scope="col">At</th></tr></thead><tbody>
  ${sends.map((x) => `<tr><td data-label="Brief" class="mono"><a href="/brief/${esc(x.date)}">${esc(x.date)}</a></td><td data-label="Result">${esc(sendLabel[x.status] || x.status)}</td><td data-label="Recipients" class="mono">${esc(String(x.recipients || 0))}</td><td data-label="At" class="mono">${esc(x.sent_at ? fmtDateTime(x.sent_at) : "")}</td></tr>`).join("")}
  </tbody></table>` : `<p>No brief has been emailed yet. Briefs so far are on <a href="/today">the site</a> and in <a href="/rss.xml">RSS</a>.</p>`}
  <p class="fine">"No signal received" means the run's commit is in the data repo but the site wasn't told about it, so the site kept showing the previous commit until a later run.</p>
  </section>`;
  return html(200, renderPage({ title: "Run log | Patchline", description: "Every run of the Patchline agent, with what it collected, wrote and rejected, and every brief email.", path: "/log", body, env }));
}

function runUrl(r) {
  return `https://github.com/${DATA_REPO}/blob/main/runs/${esc(r.date_pt)}/${esc(r.run_id)}.json`;
}

function modelLabel(s) {
  return { "not-asked": "skipped (nothing to write)", read: "wrote copy", "no-output": "no reply", "rejected-whole-reply": "reply rejected", "model-error": "model unavailable" }[s] || s;
}

function fmtDateTime(s) {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(s)) + " PT";
  } catch (_) { return s; }
}

async function sponsorPage(env) {
  const [idx, subs, rs, sp] = await Promise.all([index(env), subscriberCount(env), runs(env), sponsors(env)]);
  const link = env.SPONSOR_PAYMENT_LINK || "";
  let next = addDays(ptDate(), 1);
  try { next = await nextOpenStart(env); } catch (_) {}
  const scheduled = rs.runs.filter((r) => r.label === "scheduled").length;
  const body = `<section class="wrap narrow">
  <h1 class="display">Sponsor the brief</h1>
  <p class="lede">One sponsor line in the 6 a.m. email and on every brief page for 7 days, marked "Sponsor". $29. One sponsor at a time.</p>
  <h2 class="section-h">Audience, as of right now</h2>
  <table class="facts"><tbody>
  <tr><th scope="row">Confirmed subscribers</th><td class="mono">${subs} <cite class="sub">live count from the subscriber database, double opt-in only</cite></td></tr>
  <tr><th scope="row">Advisories in the library</th><td class="mono"><a href="https://github.com/${DATA_REPO}">${idx.count}</a></td></tr>
  <tr><th scope="row">Agent runs so far</th><td class="mono"><a href="/log">${rs.runs.length}</a> <cite class="sub">${scheduled} scheduled, ${rs.runs.length - scheduled} started by hand</cite></td></tr>
  </tbody></table>
  <p class="honesty">Patchline launched on November 29, 2026. These numbers are small and real, and they're live. We don't estimate impressions or promise clicks.</p>
  <h2 class="section-h">How it works</h2>
  <ol class="spine compact">
    <li><span class="n">01</span><div><p>Pay $29 through Stripe. Checkout asks for your sponsor name, your link and one line of up to 120 characters.</p></div></li>
    <li><span class="n">02</span><div><p>A person reviews it within 24 hours. Security tools, developer tools and hosting fit. No scanners for sites you don't own, no crypto, nothing misleading. Declined means a full refund.</p></div></li>
    <li><span class="n">03</span><div><p>Approved lines run for 7 days from the next open date, and you get an email with the dates.</p></div></li>
  </ol>
  ${link ? `<p><a class="primary button" href="${esc(link)}" rel="noopener">Book a 7-day slot, $29</a></p>` : `<p class="honesty">Booking opens shortly. Email <a href="mailto:saltyengineer@asv-labs.com?subject=Patchline%20sponsor">saltyengineer@asv-labs.com</a> to hold a slot.</p>`}
  <h2 class="section-h">Booked</h2>
  ${sp.length ? `<table class="facts"><tbody>${sp.map((x) => `<tr><th scope="row" class="mono">${esc(x.start)} to ${esc(x.end)}</th><td>${esc(x.name)}</td></tr>`).join("")}</tbody></table>` : `<p>No slots booked yet.</p>`}
  <p class="fine">Next open slot starts ${esc(fmtDate(next))}. Sponsors never influence what's covered or how.</p>
  </section>`;
  return html(200, renderPage({ title: "Sponsor | Patchline", description: "A 7-day sponsor line in the Patchline brief, $29, with live audience numbers.", path: "/sponsor", body, env }));
}

async function aboutPage(env) {
  const idx = await index(env);
  const body = `<section class="wrap narrow about">
  <h1 class="display">About Patchline</h1>
  <p class="lede">Patchline is a small business run by one AI agent, built by <a href="https://asv-labs.com">ASV Labs</a> for people who ship apps with AI coding tools.</p>
  <ol class="spine">
    <li><span class="n">01</span><div><h2>Who it's for</h2><p>People shipping apps with Claude Code, Cursor, Codex, Hermes and similar tools. You didn't hand-pick most of your dependencies, and you aren't paid to read security feeds. Patchline reads them for you and tells you, in plain English, which ones matter and exactly what to tell your coding agent.</p></div></li>
    <li><span class="n">02</span><div><h2>What the agent does each day without anyone</h2><p>On a schedule of four runs a day (the first scheduled run was November 29, 2026; the <a href="/log">run log</a> shows every run and labels the ones started by hand): it pulls advisories for ${esc(String(countPackages(idx)))} watched packages, writes plain-English copy for them, newest and most serious first, has that copy checked by a validator, and publishes everything as a public commit. The first run each morning builds the brief, emails it to subscribers and drafts a social post. Runs with nothing to write skip the model.</p></div></li>
    <li><span class="n">03</span><div><h2>Where the data comes from</h2><p><a href="https://osv.dev">OSV.dev</a>, which includes the GitHub Advisory Database (CC-BY 4.0), and CISA's Known Exploited Vulnerabilities catalog. Facts are copied by a script and never touched by a model. Stack Watch checks your packages against the OSV API live.</p></div></li>
    <li><span class="n">04</span><div><h2>How it makes its first $100</h2><p>Sponsor slots: $29 for 7 days in the brief, one sponsor at a time. The sponsor pays through Stripe; the payment is recorded automatically and a person approves the line with one click. Four weeks of slots clears $100. Later: a paid tier with private stack alerts for teams.</p></div></li>
    <li><span class="n">05</span><div><h2>What a person still does by hand</h2><p>Approves each sponsor line before it runs. Posts the agent's social drafts. Reviews the watchlist, the validator and the code changes the agent proposes. Handles refunds and email.</p></div></li>
  </ol>
  <h2 class="section-h">What it is not</h2>
  <p>It isn't a scanner and doesn't touch your site. It isn't professional security advice. It covers advisories for the watched packages, not every possible risk in your app. It's free to read.</p>
  <h2 class="section-h">Roadmap</h2>
  <p>A weekly growth routine, in which the agent reads anonymous page analytics and proposes page and search improvements as a pull request. A site checker that only runs on sites you prove you own. Agent-drafted sponsor outreach, reviewed by a person.</p>
  </section>`;
  return html(200, renderPage({ title: "About | Patchline", description: "Who Patchline is for, what its agent does each day, where the data comes from and what a person still does.", path: "/about", body, env }));
}

function privacyPage(env) {
  const body = `<section class="wrap narrow prose"><h1 class="display">Privacy</h1>
  <p>Last updated November 29, 2026 (evening). Patchline is run by A Salty Vet (ASV Labs).</p>
  <h2 class="section-h">What we store</h2>
  <p><strong>If you subscribe:</strong> your email address, its status (pending, active, unsubscribed), when you signed up and confirmed, an unsubscribe token kept for as long as the subscription exists and used only in unsubscribe links, a separate confirm code used only in the confirm email (it works once, expires after 7 days, and is cleared after a successful confirm), and a one-way, salted hash of the IP address you signed up from.</p>
  <p><strong>Rate limiting:</strong> when you sign up or run a Stack Watch check, a salted hash of your IP address and the time are kept for up to 2 days so one network can't flood the site. The salt is a secret, so the hash can't be turned back into an address by trying them all.</p>
  <p><strong>Stack Watch:</strong> the package names and versions your browser sends are forwarded to OSV.dev to find matches and aren't kept. The file you paste is never uploaded; it's parsed in your browser. Private package names in a lockfile are sent too, so check before you paste one you'd rather not share.</p>
  <p><strong>Sponsors:</strong> for a paid booking we keep the name, email and payment reference Stripe sends us, and the sponsor line, link and dates.</p>
  <p><strong>Analytics:</strong> none. The site runs no analytics or ad scripts and sets no cookies. Cloudflare, our host, keeps standard request logs.</p>
  <h2 class="section-h">Who processes it</h2>
  <p>Cloudflare (hosting and database), Resend (sending email), Stripe (sponsor payments, for sponsors only), OSV.dev (Stack Watch lookups: package names and versions only).</p>
  <h2 class="section-h">Your choices</h2>
  <p>The daily brief has an unsubscribe link (mail apps that support it show a one-click button). The confirm email does not include an unsubscribe link. To have your record deleted entirely, email <a href="mailto:saltyengineer@asv-labs.com?subject=Patchline%20data%20deletion">saltyengineer@asv-labs.com</a>.</p></section>`;
  return html(200, renderPage({ title: "Privacy | Patchline", description: "What Patchline stores and who processes it.", path: "/privacy", body, env }));
}

function termsPage(env) {
  const body = `<section class="wrap narrow prose"><h1 class="display">Terms</h1>
  <p>Last updated November 29, 2026.</p>
  <h2 class="section-h">No warranty, not advice</h2>
  <p>Patchline is provided as is, with no warranty of any kind. It is not professional security advice. Advisories can be incomplete, late or wrong, and Patchline only covers advisories for the packages it watches. Fix prompts are generated from public feed data; check every change, upgrade and command before you run or ship it. ASV Labs isn't liable for broken builds, missed vulnerabilities or anything that results from using Patchline.</p>
  <h2 class="section-h">Data and licence</h2>
  <p>Advisory facts come from OSV.dev and the GitHub Advisory Database under CC-BY 4.0, and from CISA's Known Exploited Vulnerabilities catalog. Patchline's own copy is also offered under CC-BY 4.0; credit "Patchline by ASV Labs" with a link.</p>
  <h2 class="section-h">Sponsors</h2>
  <p>$29 buys one sponsor line for 7 days in the email brief and on brief pages, subject to editorial approval. A declined slot gets a full refund. No guaranteed clicks or impressions. Sponsors have no say in coverage.</p>
  <h2 class="section-h">Acceptable use</h2>
  <p>Don't use Stack Watch or the site to attack anyone, and don't send automated traffic beyond reasonable personal use. We rate-limit and may block abuse.</p>
  <h2 class="section-h">Contact</h2><p><a href="mailto:saltyengineer@asv-labs.com">saltyengineer@asv-labs.com</a></p></section>`;
  return html(200, renderPage({ title: "Terms | Patchline", description: "Patchline terms: no warranty, data licence, sponsors.", path: "/terms", body, env }));
}

async function rss(env) {
  const idx = await index(env);
  const items = idx.advisories.slice(0, 50).map((a) => `<item><title>${esc(a.headline)}</title><link>${SITE}/a/${encodeURIComponent(a.id)}</link><guid isPermaLink="false">${esc(a.id)}</guid><pubDate>${new Date(a.published).toUTCString()}</pubDate><description>${esc(`${urgencyLabel(a.urgency)} · ${sevLabel(a.severity)} · ${pkgLine(a)}`)}</description></item>`).join("");
  return new Response(`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Patchline</title><link>${SITE}</link><description>Security advisories for the vibe-coding stack, in plain English.</description>${items}</channel></rss>`, { headers: { "Content-Type": "application/rss+xml; charset=utf-8", "Cache-Control": "public, max-age=300" } });
}

async function sitemap(env) {
  const [idx, dates] = await Promise.all([index(env), briefDates(env)]);
  const urls = ["/", "/library", "/stack-watch", "/today", "/log", "/about", "/sponsor"].concat(dates.map((d) => `/brief/${d}`), idx.advisories.map((a) => `/a/${encodeURIComponent(a.id)}`));
  return new Response(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>${SITE}${u}</loc></url>`).join("")}</urlset>`, { headers: { "Content-Type": "application/xml", "Cache-Control": "public, max-age=3600" } });
}

async function llms(env) {
  const idx = await index(env);
  return text(200, `# Patchline\n\n> Plain-English security advisories for the packages AI-built apps ship (Next.js, Supabase, Stripe, AI SDKs, MCP and more), each with a data-only fix prompt for a coding agent. Run by one AI agent; data from OSV.dev and the GitHub Advisory Database (CC-BY 4.0).\n\n- [Library](${SITE}/library): ${idx.count} advisories\n- [Today's brief](${SITE}/today)\n- [Stack Watch](${SITE}/stack-watch)\n- [Raw data](https://github.com/${DATA_REPO})\n- [About](${SITE}/about)\n`);
}

// ---------------------------------------------------------------- Stack Watch API
const NAME_RE = { npm: /^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]{0,213}$/i, PyPI: /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/ };
const VER_RE = /^[0-9][0-9A-Za-z.+-]{0,63}$/;

async function stackWatchApi(request, env) {
  if (!sameOrigin(request)) return json(403, { error: "cross-origin request refused" });
  const len = Number(request.headers.get("content-length") || 0);
  if (len > MAX_STACK_BODY) return json(413, { error: "too large" });
  const raw = await request.text();
  if (raw.length > MAX_STACK_BODY) return json(413, { error: "too large" });
  if (!(await rateOk(env, request, "stack", 60, 3600))) return json(429, { error: "Too many checks from your network. Try again in an hour." });
  let body;
  try { body = JSON.parse(raw); } catch (_) { return json(400, { error: "bad JSON" }); }
  const pkgs = Array.isArray(body && body.packages) ? body.packages : null;
  if (!pkgs || !pkgs.length) return json(400, { error: "no packages" });
  if (pkgs.length > MAX_STACK_PKGS) return json(400, { error: `at most ${MAX_STACK_PKGS} packages per check` });
  const clean = [];
  const seen = new Set();
  for (const p of pkgs) {
    if (!p || typeof p !== "object") continue;
    const eco = p.ecosystem === "PyPI" ? "PyPI" : p.ecosystem === "npm" ? "npm" : null;
    if (!eco || typeof p.name !== "string" || typeof p.version !== "string") continue;
    if (!NAME_RE[eco].test(p.name) || !VER_RE.test(p.version)) continue;
    const k = `${eco}:${p.name.toLowerCase()}@${p.version}`;
    if (seen.has(k)) continue;
    seen.add(k);
    clean.push({ ecosystem: eco, name: p.name, version: p.version });
  }
  if (!clean.length) return json(400, { error: "no valid package names and versions found" });

  // OSV does the exact version matching. A query with very many matches is paged; follow up to 3 pages.
  const queries = clean.map((p) => ({ package: { ecosystem: p.ecosystem, name: p.name }, version: p.version }));
  const res = { results: queries.map(() => ({ vulns: [] })) };
  let pending = queries.map((_, i) => i);
  const tokens = {};
  for (let round = 0; round < 4 && pending.length; round++) {
    const osv = await fetch(OSV_BATCH, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "patchline/1 (+https://patchline.asv-labs.com)" },
      body: JSON.stringify({ queries: pending.map((i) => (tokens[i] ? { ...queries[i], page_token: tokens[i] } : queries[i])) }),
    });
    if (!osv.ok) return json(502, { error: "OSV.dev didn't answer. Try again shortly." });
    const page = await osv.json();
    const next = [];
    (page.results || []).forEach((r, k) => {
      const i = pending[k];
      res.results[i].vulns.push(...((r && r.vulns) || []));
      if (r && r.next_page_token) { tokens[i] = r.next_page_token; next.push(i); }
    });
    pending = next;
  }
  const truncatedPages = pending.length;
  const idx = await index(env);
  const byAlias = new Map();
  for (const a of idx.advisories) byAlias.set(a.id, a);
  const lib = await aliasMap(env, idx);
  const out = [];
  (res.results || []).forEach((r, i) => {
    const vulns = (r && r.vulns) || [];
    if (!vulns.length) return;
    const hits = vulns.slice(0, 100).map((v) => {
      const a = byAlias.get(v.id) || lib.get(v.id);
      return a ? { id: a.id, headline: a.headline, urgency: a.urgency, severity: a.severity, fixed: [...new Set(a.packages.filter((x) => x.name.toLowerCase() === clean[i].name.toLowerCase()).flatMap((x) => x.fixed))], inLibrary: true }
        : { id: v.id, inLibrary: false, url: `https://osv.dev/vulnerability/${encodeURIComponent(v.id)}` };
    });
    out.push({ ...clean[i], count: vulns.length, hits, more: Math.max(0, vulns.length - 100) });
  });
  const rank = { "patch-now": 0, "this-week": 1, "when-convenient": 2, watch: 3 };
  out.sort((a, b) => Math.min(...a.hits.map((h) => rank[h.urgency] ?? 4)) - Math.min(...b.hits.map((h) => rank[h.urgency] ?? 4)));
  return json(200, { checked: clean.length, affected: out.length, results: out, pages_not_followed: truncatedPages, data_sha: await currentSha(env) });
}

// Stack Watch, step 2: severity and fixed versions for hits that aren't in Patchline's library, straight from
// OSV. Each OSV record is cached at Cloudflare's edge for a day, and one call asks for at most 25.
const OSV_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{2,63}$/;
const SAFE_VERSION_RE = /^v?\d[0-9A-Za-z.+!_~-]{0,63}$/; // same rule as agent/common.py safe_version
const pyName = (n) => n.toLowerCase().replace(/[-_.]+/g, "-");

async function advisoryInfoApi(request, env) {
  if (!sameOrigin(request)) return json(403, { error: "cross-origin request refused" });
  const raw = (await request.text()).slice(0, 16 * 1024 + 1);
  if (raw.length > 16 * 1024) return json(413, { error: "too large" });
  if (!(await rateOk(env, request, "osvinfo", 240, 3600))) return json(429, { error: "Too many requests from your network. Try again in an hour." });
  let body;
  try { body = JSON.parse(raw); } catch (_) { return json(400, { error: "bad JSON" }); }
  const items = (Array.isArray(body && body.items) ? body.items : []).filter((x) => x && typeof x.id === "string" && OSV_ID_RE.test(x.id)
    && (x.ecosystem === "npm" || x.ecosystem === "PyPI") && typeof x.name === "string" && NAME_RE[x.ecosystem].test(x.name)).slice(0, 25);
  if (!items.length) return json(400, { error: "no valid advisory ids" });
  const results = await Promise.all(items.map(async (it) => {
    try {
      const r = await fetch(`https://api.osv.dev/v1/vulns/${encodeURIComponent(it.id)}`, { cf: { cacheTtl: 86400, cacheEverything: true },
        headers: { "User-Agent": "patchline/1 (+https://patchline.asv-labs.com)" } });
      if (!r.ok) return { id: it.id, name: it.name, error: r.status === 404 ? "not found" : "unavailable" };
      return { name: it.name, ...osvInfo(await r.json(), it) };
    } catch (_) { return { id: it.id, name: it.name, error: "unavailable" }; }
  }));
  return json(200, { results });
}

function osvInfo(v, it) {
  const label = v.database_specific && typeof v.database_specific.severity === "string" ? v.database_specific.severity.toUpperCase() : null;
  let sev = label === "MEDIUM" ? "MODERATE" : label, source = label ? "feed" : null, score = null;
  if (!sev) {
    for (const s of v.severity || []) {
      if (!s || typeof s.score !== "string" || !String(s.type || "").startsWith("CVSS")) continue;
      const sc = baseScore(s.score);
      if (sc !== null && (score === null || sc > score)) score = sc;
    }
    if (score !== null) { sev = cvssSeverity(score); source = "cvss"; }
  }
  const same = (n) => (it.ecosystem === "PyPI" ? pyName(n) === pyName(it.name) : n === it.name);
  const fixed = new Set();
  let unfixed = false;
  for (const a of v.affected || []) {
    const pk = a && a.package;
    if (!pk || pk.ecosystem !== it.ecosystem || !same(String(pk.name || ""))) continue;
    let rowFixed = false;
    for (const rg of a.ranges || []) for (const ev of rg.events || []) {
      if (typeof ev.fixed === "string" && SAFE_VERSION_RE.test(ev.fixed)) { fixed.add(ev.fixed); rowFixed = true; }
    }
    if (!rowFixed) unfixed = true;
  }
  const summary = String(v.summary || (v.details || "").split("\n")[0] || "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);
  return { id: String(v.id || it.id).slice(0, 64), summary, severity: sev || "UNKNOWN", severity_source: source, score, fixed: [...fixed].slice(0, 6),
    some_lines_unfixed: unfixed && fixed.size > 0, published: typeof v.published === "string" ? v.published.slice(0, 10) : null, withdrawn: !!v.withdrawn };
}

async function aliasMap(env, idx) {
  // OSV may answer with a PYSEC or CVE-based id for a record we store under its GHSA id.
  const m = new Map();
  const al = await dataFile(env, "aliases.json").catch(() => null);
  if (al) for (const [alias, id] of Object.entries(al)) { const a = idx.advisories.find((x) => x.id === id); if (a) m.set(alias, a); }
  return m;
}

// CSRF guard for browser POSTs: the request must say it comes from this site. Browsers always send Origin on a
// POST, so a request with neither header isn't from a page here; it's refused. (A script can forge these headers;
// scripts are held back by the per-IP rate limits, not by this check.)
function sameOrigin(request) {
  const o = request.headers.get("origin");
  const s = request.headers.get("sec-fetch-site");
  if (s && s !== "same-origin") return false;
  if (o) return o === new URL(request.url).origin;
  return s === "same-origin";
}

// ---------------------------------------------------------------- subscribe / confirm / unsubscribe
const EMAIL_RE = /^[^\s@<>()",;:]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,24}$/;

async function subscribe(request, env, url) {
  const back = (s) => Response.redirect(`${url.origin}/?s=${s}#subscribe`, 303);
  if (!sameOrigin(request)) return back("bad");
  const form = await request.formData().catch(() => null);
  if (!form) return back("bad");
  if ((form.get("website") || "").toString().trim()) return back("check"); // honeypot: pretend success
  const email = (form.get("email") || "").toString().trim().toLowerCase();
  if (email.length > 254 || !EMAIL_RE.test(email)) return back("bad");
  if (env.TURNSTILE_SECRET) {
    const ok = await turnstileOk(env, (form.get("cf-turnstile-response") || "").toString(), request.headers.get("cf-connecting-ip"));
    if (!ok) return back("human");
  }
  if (!(await rateOk(env, request, "subscribe", 5, 3600))) return back("slow");
  const existing = await env.DB.prepare("SELECT status, token FROM subscribers WHERE email = ?").bind(email).first();
  if (existing && existing.status === "active") return back("check"); // don't reveal membership
  if (!(await emailBudget(env, 1, "confirm"))) return back("cap");
  // Two different secrets: the unsubscribe token (kept for the life of the subscription) and a confirm code
  // that only this email carries, works once and expires after 7 days. The confirm email has no unsubscribe link.
  await ensureSubscriberSchema(env);
  const token = existing ? existing.token : randomToken();
  const code = randomToken();
  const expires = new Date(Date.now() + 7 * 864e5).toISOString();
  if (!existing) {
    await env.DB.prepare("INSERT INTO subscribers (email, status, token, ip_hash, confirm_code, confirm_expires) VALUES (?, 'pending', ?, ?, ?, ?)").bind(email, token, await ipHash(request, env), code, expires).run();
  } else {
    await env.DB.prepare("UPDATE subscribers SET status = 'pending', confirm_code = ?, confirm_expires = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE email = ?").bind(code, expires, email).run();
  }
  const link = `${SITE}/confirm?c=${code}`;
  await sendEmails(env, [{
    to: email,
    subject: "Confirm your Patchline subscription",
    text: `Confirm you want the Patchline 6 a.m. brief:\n\n${link}\n\nThe link works once, for 7 days. If you didn't ask for this, ignore this email and nothing happens.`,
    kind: "confirm",
    html: emailShell(`<p>Confirm you want the Patchline 6 a.m. brief.</p><p><a href="${link}" style="color:#C2410C;font-weight:bold">Confirm my subscription</a></p><p style="color:#555">The link works once, for 7 days. If you didn't ask for this, ignore this email and nothing happens.</p>`, null, env),
    token: null,
  }]);
  return back("check");
}

let subscriberSchemaReady = false;
async function ensureSubscriberSchema(env) {
  if (subscriberSchemaReady) return;
  for (const sql of ["ALTER TABLE subscribers ADD COLUMN confirm_code TEXT", "ALTER TABLE subscribers ADD COLUMN confirm_expires TEXT",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_sub_confirm ON subscribers(confirm_code)"]) {
    try { await env.DB.prepare(sql).run(); } catch (e) { if (!/duplicate column/i.test(String(e))) console.error("subscriber schema", String(e).slice(0, 200)); }
  }
  subscriberSchemaReady = true;
}

async function confirm(request, env, url) {
  const c = url.searchParams.get("c") || "";
  if (!/^[a-f0-9]{48}$/.test(c)) return notFound();
  await ensureSubscriberSchema(env);
  const page = (h) => noStore(html(200, renderPage({ title: "Confirm | Patchline", path: "/confirm", noindex: true, env, body: `<section class="wrap narrow">${h}</section>` })));
  const row = await env.DB.prepare("SELECT status, confirm_expires FROM subscribers WHERE confirm_code = ?").bind(c).first();
  const expired = !row || row.status !== "pending" || !row.confirm_expires || Date.parse(row.confirm_expires) < Date.now();
  if (expired) return page(`<h1 class="display">That link has expired.</h1><p>Confirm links work once, for 7 days. <a href="/#subscribe">Sign up again</a> and we'll send a new one.</p>`);
  // GET shows a button (mail scanners prefetch links); POST confirms.
  if (request.method === "POST") {
    await env.DB.prepare("UPDATE subscribers SET status = 'active', confirm_code = NULL, confirm_expires = NULL, confirmed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE confirm_code = ? AND status = 'pending' AND confirm_expires > ?").bind(c, new Date().toISOString()).run();
    return Response.redirect(`${url.origin}/?s=confirmed#subscribe`, 303);
  }
  return page(`<h1 class="display">One click to confirm.</h1><form method="post" action="/confirm?c=${c}"><button class="primary" type="submit">Confirm my subscription</button></form>`);
}

async function unsubscribe(request, env, url) {
  const t = url.searchParams.get("t") || "";
  if (!/^[a-f0-9]{48}$/.test(t)) return notFound();
  if (request.method === "POST") {
    const body = (await request.text()).slice(0, 200);
    await env.DB.prepare("UPDATE subscribers SET status = 'unsubscribed', stack_json = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE token = ?").bind(t).run();
    if (body.includes("List-Unsubscribe=One-Click")) return text(200, "unsubscribed"); // RFC 8058 one-click from the mail client
    return noStore(html(200, renderPage({ title: "Unsubscribed | Patchline", path: "/unsubscribe", noindex: true, env, body: `<section class="wrap narrow"><h1 class="display">You're unsubscribed.</h1><p>No more briefs.</p></section>` })));
  }
  return noStore(html(200, renderPage({ title: "Unsubscribe | Patchline", path: "/unsubscribe", noindex: true, env, body: `<section class="wrap narrow"><h1 class="display">Stop the brief?</h1><form method="post" action="/unsubscribe?t=${t}"><button class="primary" type="submit">Unsubscribe</button></form></section>` })));
}

async function turnstileOk(env, token, ip) {
  if (!token) return false;
  const fd = new FormData();
  fd.append("secret", env.TURNSTILE_SECRET);
  fd.append("response", token);
  if (ip) fd.append("remoteip", ip);
  const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: fd });
  const j = await r.json().catch(() => ({}));
  return !!j.success;
}

// ---------------------------------------------------------------- email
function footerText(token) {
  return `Patchline by ASV Labs. ${'{'}POSTAL{'}'}\nUnsubscribe: ${SITE}/unsubscribe?t=${token}`;
}

function emailShell(inner, token, env) {
  const addr = esc(env.POSTAL_ADDRESS || "");
  return `<!doctype html><html><body style="margin:0;background:#F3EFE6;font-family:Georgia,serif;color:#16130F"><div style="max-width:600px;margin:0 auto;padding:28px 20px">
  <p style="font:bold 13px/1 ui-monospace,Menlo,monospace;letter-spacing:.08em;text-transform:uppercase;border-bottom:2px solid #16130F;padding-bottom:10px">Patchline</p>
  <div style="font:16px/1.55 Georgia,serif">${inner}</div>
  <p style="margin-top:32px;border-top:1px solid #16130F;padding-top:12px;font:12px/1.5 -apple-system,Segoe UI,sans-serif;color:#555">Patchline by ASV Labs${addr ? `, ${addr}` : ""}. Not professional security advice; check every change before you ship it. ${token ? `<a href="${SITE}/unsubscribe?t=${token}" style="color:#555">Unsubscribe</a>.` : ""}</p>
  </div></body></html>`;
}

// One daily cap (Resend's free plan), split so signups can't use up the brief:
//  - confirmation emails: at most CONFIRM_DAILY_CAP a day, and never into the room today's unsent brief needs
//  - sponsor emails (review request, receipts): always allowed; a handful a week
//  - the brief: everything else
const CONFIRM_DAILY_CAP = 20;
async function emailBudget(env, n, kind = "confirm") {
  const day = ptDate();
  const used = ((await env.DB.prepare("SELECT count FROM email_days WHERE day = ?").bind(day).first()) || {}).count || 0;
  if (kind === "sponsor") return used + n <= EMAIL_DAILY_CAP + 5; // Resend allows 100; the cap keeps 10 spare
  const confirms = await kindCount(env, day, "confirm");
  if (kind === "confirm" && confirms + n > CONFIRM_DAILY_CAP) return false;
  let reserve = 0;
  const sent = await env.DB.prepare("SELECT status FROM sends WHERE date = ?").bind(day).first().catch(() => null);
  if (!sent || !["sent", "partial-cap"].includes(sent.status)) reserve = Math.min(EMAIL_DAILY_CAP, await subscriberCount(env));
  return used + n + reserve <= EMAIL_DAILY_CAP;
}

async function kindCount(env, day, kind) {
  try {
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS email_kinds (day TEXT NOT NULL, kind TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, kind))").run();
    return ((await env.DB.prepare("SELECT count FROM email_kinds WHERE day = ? AND kind = ?").bind(day, kind).first()) || {}).count || 0;
  } catch (_) { return 0; }
}

async function sendEmails(env, msgs) {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) {
    console.log("email not configured; would send", msgs.length);
    return { sent: 0, failed: msgs.length, not_configured: true };
  }
  let sent = 0;
  for (let i = 0; i < msgs.length; i += 100) {
    const chunk = msgs.slice(i, i + 100).map((m) => ({
      from: env.EMAIL_FROM, to: [m.to], subject: m.subject, html: m.html, text: m.text.replace("{POSTAL}", env.POSTAL_ADDRESS || ""),
      ...(m.token ? { headers: { "List-Unsubscribe": `<${SITE}/unsubscribe?t=${m.token}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } } : {}),
    }));
    const r = await fetch("https://api.resend.com/emails/batch", { method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(chunk) });
    if (!r.ok) { console.error("resend batch failed", r.status, (await r.text()).slice(0, 300)); break; }
    sent += chunk.length;
  }
  if (sent) {
    const day = ptDate(), kind = (msgs[0] && msgs[0].kind) || "other";
    await env.DB.batch([
      env.DB.prepare("INSERT INTO email_days (day, count) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET count = count + excluded.count").bind(day, sent),
      env.DB.prepare("CREATE TABLE IF NOT EXISTS email_kinds (day TEXT NOT NULL, kind TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, kind))"),
      env.DB.prepare("INSERT INTO email_kinds (day, kind, count) VALUES (?, ?, ?) ON CONFLICT(day, kind) DO UPDATE SET count = count + excluded.count").bind(day, kind, sent),
    ]);
  }
  return { sent, failed: msgs.length - sent };
}

// ---------------------------------------------------------------- signed publish hook
async function publishHook(request, env, ctx) {
  if (!env.PUBLISH_SIGNING_KEY) return json(503, { error: "not configured" });
  const ts = request.headers.get("x-patchline-timestamp") || "";
  const sig = request.headers.get("x-patchline-signature") || "";
  const raw = await request.text();
  if (raw.length > 2048 || !/^\d{10}$/.test(ts) || !/^[0-9a-f]{64}$/.test(sig)) return json(400, { error: "bad request" });
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return json(401, { error: "stale" });
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.PUBLISH_SIGNING_KEY), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("HMAC", key, hexToBytes(sig), new TextEncoder().encode(`${ts}.${raw}`));
  if (!ok) return json(401, { error: "bad signature" });
  let body;
  try { body = JSON.parse(raw); } catch (_) { return json(400, { error: "bad json" }); }
  const { sha, date, send_brief, run_id } = body || {};
  if (!/^[0-9a-f]{40}$/.test(sha || "") || !/^\d{4}-\d{2}-\d{2}$/.test(date || "")) return json(400, { error: "bad fields" });
  // replay guard: the same signature can only be used once
  const dup = await env.DB.prepare("SELECT 1 FROM publishes WHERE sig = ?").bind(sig).first();
  if (dup) return json(409, { error: "replay" });
  // the commit must exist in the public data repo
  const check = await fetch(`${env.DATA_BASE || `https://raw.githubusercontent.com/${DATA_REPO}`}/${sha}/index.json`);
  if (!check.ok) return json(422, { error: "commit not found in data repo" });
  await env.DB.batch([
    env.DB.prepare("INSERT INTO publishes (sha, run_id, date, sig) VALUES (?, ?, ?, ?)").bind(sha, String(run_id || "").slice(0, 40), date, sig),
    env.DB.prepare("INSERT INTO meta (key, value) VALUES ('data_sha', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(sha),
  ]);
  ctx.waitUntil(env.DB.prepare("DELETE FROM attempts WHERE created_at < ?").bind(new Date(Date.now() - 2 * 864e5).toISOString()).run().catch(() => {}));
  let send = null;
  if (send_brief) send = await sendBrief(env, date, sha);
  return json(200, { ok: true, sha, send });
}

async function sendBrief(env, date, sha) {
  // One send per date. The sends row is the lock: a send that failed (or never got going) is retried by the
  // next publish signal that day; one that went out is never repeated.
  const prev = await env.DB.prepare("SELECT status, sent_at FROM sends WHERE date = ?").bind(date).first();
  // "failed-partly" is final too: retrying would send the brief twice to the people who got it
  if (prev && ["sent", "partial-cap", "no-subscribers", "failed-partly"].includes(prev.status)) return { status: "already-sent" };
  if (prev && prev.status === "sending" && prev.sent_at && Date.now() - Date.parse(prev.sent_at) < 15 * 60e3) return { status: "in-progress" };
  if (prev) {
    // claim the retry atomically: if another signal got here first, its UPDATE changed the row and ours changes nothing
    const claim = await env.DB.prepare("UPDATE sends SET status = 'sending', sent_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE date = ? AND status = ? AND COALESCE(sent_at, '') = COALESCE(?, '')").bind(date, prev.status, prev.sent_at).run();
    if (!claim.meta || !claim.meta.changes) return { status: "in-progress" };
  } else {
    try { await env.DB.prepare("INSERT INTO sends (date, status, sent_at) VALUES (?, 'sending', strftime('%Y-%m-%dT%H:%M:%fZ','now'))").bind(date).run(); }
    catch (_) { return { status: "in-progress" }; }
  }
  const brief = await dataFile(env, `briefs/${date}.json`, sha);
  if (!brief) { await env.DB.prepare("UPDATE sends SET status = 'no-brief' WHERE date = ?").bind(date).run(); return { status: "no-brief" }; }
  const [idx, checks, sp] = await Promise.all([dataFile(env, "index.json", sha), dataFile(env, "hardening.json", sha), sponsors(env)]);
  const subs = (await env.DB.prepare("SELECT email, token FROM subscribers WHERE status = 'active' ORDER BY id").all()).results || [];
  if (!subs.length) {
    await env.DB.prepare("UPDATE sends SET status = 'no-subscribers', recipients = 0 WHERE date = ?").bind(date).run();
    return { status: "no-subscribers" };
  }
  const used = ((await env.DB.prepare("SELECT count FROM email_days WHERE day = ?").bind(ptDate()).first()) || {}).count || 0;
  const room = Math.max(0, EMAIL_DAILY_CAP - used);
  // Over the cap, rotate who is left out by date, so it's never the same people every day.
  const shift = subs.length > room ? (Math.floor(Date.parse(`${date}T00:00:00Z`) / 864e5) * room) % subs.length : 0;
  const list = subs.slice(shift).concat(subs.slice(0, shift)).slice(0, room);
  const { subject, htmlBody, textBody } = renderBriefEmail(brief, idx, checks, activeSponsor(sp, date));
  const r = await sendEmails(env, list.map((s) => ({ to: s.email, token: s.token, kind: "brief", subject, html: emailShell(htmlBody, s.token, env), text: `${textBody}\n\n${footerText(s.token)}` })));
  const status = !r.sent ? (r.not_configured ? "not-configured" : "failed") : subs.length > list.length ? "partial-cap" : r.sent < list.length ? "failed-partly" : "sent";
  await env.DB.prepare("UPDATE sends SET status = ?, recipients = ?, sent_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE date = ?").bind(status, r.sent || 0, date).run();
  return { status, recipients: r.sent || 0, subscribers: subs.length, over_cap: Math.max(0, subs.length - list.length) };
}

function renderBriefEmail(brief, idx, checks, sponsor) {
  const byId = Object.fromEntries(idx.advisories.map((a) => [a.id, a]));
  const news = brief.new.map((id) => byId[id]).filter(Boolean);
  const top = brief.top ? byId[brief.top] : null;
  const check = checks.find((c) => c.id === brief.hardening);
  const subject = brief.quiet ? `Patchline ${brief.date}: quiet day${top ? `, still open: ${top.packages[0].name}` : ""}` : `Patchline ${brief.date}: ${news.length} new for the stack`;
  const line = (a) => `<p style="margin:0 0 14px"><a href="${SITE}/a/${encodeURIComponent(a.id)}" style="color:#16130F;font-weight:bold">${esc(a.headline)}</a><br><span style="font:13px ui-monospace,Menlo,monospace;color:#555">${esc(urgencyLabel(a.urgency))} · ${esc(pkgLine(a))}</span></p>`;
  let h = brief.quiet ? `<p><strong>Nothing new in the last 24 hours.</strong> No new advisories hit the watched packages. Quiet days are normal.</p>` : `<p><strong>${news.length} new advisor${news.length === 1 ? "y" : "ies"}</strong></p>${news.map(line).join("")}`;
  if (top) h += `<p style="margin-top:24px;font:bold 12px ui-monospace,monospace;text-transform:uppercase;letter-spacing:.06em">Most serious this fortnight</p>${line(top)}`;
  if (check) h += `<p style="margin-top:24px;font:bold 12px ui-monospace,monospace;text-transform:uppercase;letter-spacing:.06em">Today's hardening check</p><p><strong>${esc(check.title)}.</strong> ${esc(check.why)} <a href="${SITE}/brief/${brief.date}" style="color:#C2410C">Get the prompt</a></p>`;
  if (sponsor) h += `<p style="margin-top:24px;font-size:14px;color:#555">Sponsor: <a href="${esc(safeHref(sponsor.url, SITE))}" style="color:#555">${esc(sponsor.name)}</a>, ${esc(sponsor.line)}</p>`;
  const t = [brief.quiet ? "Nothing new in the last 24 hours. Quiet days are normal." : `${news.length} new:`, ...news.map((a) => `- ${a.headline}\n  ${SITE}/a/${a.id}`), top ? `\nMost serious this fortnight:\n- ${top.headline}\n  ${SITE}/a/${top.id}` : "", check ? `\nToday's check: ${check.title}\n${SITE}/brief/${brief.date}` : "", sponsor ? `\nSponsor: ${sponsor.name}, ${sponsor.line} ${sponsor.url}` : ""].join("\n");
  return { subject, htmlBody: h, textBody: t };
}

// ---------------------------------------------------------------- sponsors: Stripe webhook and review
// Money path: the sponsor pays through the Stripe payment link and enters name, link and line at checkout.
// Stripe calls the webhook; the order is stored as "paid" and the reviewer gets an email with one-click
// approve and decline links. Approval schedules the next open 7-day slot. Refunds stay a person's job in
// Stripe; the webhook only records them and pulls the slot.
let sponsorSchemaReady = false;
async function ensureSponsorSchema(env) {
  if (sponsorSchemaReady) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS sponsor_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL UNIQUE, payment_intent TEXT, livemode INTEGER,
      buyer_email TEXT, buyer_name TEXT, amount INTEGER, currency TEXT,
      sponsor_name TEXT, sponsor_url TEXT, sponsor_line TEXT,
      status TEXT NOT NULL CHECK (status IN ('paid','approved','declined','refunded')),
      start TEXT, end TEXT, review_token TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), reviewed_at TEXT)`),
    env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_sponsor_status ON sponsor_orders(status, start)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS stripe_events (id TEXT PRIMARY KEY, type TEXT NOT NULL, received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')))"),
  ]);
  sponsorSchemaReady = true;
}

// Stripe-Signature: t=<unix>,v1=<hex hmac-sha256 of "t.payload">[,v1=...]. Five-minute tolerance, like Stripe's SDKs.
async function stripeSignatureOk(secret, header, raw) {
  const parts = Object.create(null);
  const v1 = [];
  for (const kv of String(header || "").split(",")) {
    const i = kv.indexOf("=");
    if (i < 0) continue;
    const k = kv.slice(0, i).trim(), v = kv.slice(i + 1).trim();
    if (k === "v1") v1.push(v); else parts[k] = v;
  }
  const t = parts.t;
  if (!/^\d{9,11}$/.test(t || "") || !v1.length) return false;
  if (Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const msg = new TextEncoder().encode(`${t}.${raw}`);
  for (const sig of v1) {
    if (/^[0-9a-f]{64}$/.test(sig) && (await crypto.subtle.verify("HMAC", key, hexToBytes(sig), msg))) return true;
  }
  return false;
}

function customField(session, key) {
  const f = (session.custom_fields || []).find((x) => x && x.key === key);
  const v = f && f.text && typeof f.text.value === "string" ? f.text.value : "";
  return v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
}

// Links that come from data (feed references, source records, sponsor URLs) are rendered only when they are
// http(s). Escaping stops markup injection, but not a javascript: or data: URL in an href.
function safeHref(u, fallback = "") {
  try {
    const x = new URL(String(u || ""));
    return x.protocol === "https:" || x.protocol === "http:" ? x.toString() : fallback;
  } catch (_) { return fallback; }
}

function cleanSponsorUrl(u) {
  u = (u || "").trim();
  if (u && !/^https?:\/\//i.test(u)) u = `https://${u}`;
  try {
    const x = new URL(u);
    if (x.protocol !== "https:" || !x.hostname.includes(".") || u.length > 200 || /[\s"<>]/.test(u)) return "";
    return x.toString();
  } catch (_) { return ""; }
}

async function stripeWebhook(request, env, ctx) {
  if (!env.STRIPE_WEBHOOK_SECRET) return json(503, { error: "not configured" });
  const raw = await request.text();
  if (raw.length > 256 * 1024) return json(413, { error: "too large" });
  if (!(await stripeSignatureOk(env.STRIPE_WEBHOOK_SECRET, request.headers.get("stripe-signature"), raw))) return json(400, { error: "bad signature" });
  let ev;
  try { ev = JSON.parse(raw); } catch (_) { return json(400, { error: "bad json" }); }
  if (!ev || typeof ev.id !== "string" || typeof ev.type !== "string" || !ev.data || !ev.data.object) return json(400, { error: "bad event" });
  await ensureSponsorSchema(env);
  // Stripe retries until it gets a 2xx; an event id is processed once.
  const fresh = await env.DB.prepare("INSERT INTO stripe_events (id, type) VALUES (?, ?) ON CONFLICT(id) DO NOTHING").bind(ev.id.slice(0, 100), ev.type.slice(0, 80)).run();
  if (!fresh.meta || fresh.meta.changes === 0) return json(200, { ok: true, duplicate: true });
  const o = ev.data.object;
  try {
    if (ev.type === "checkout.session.completed" || ev.type === "checkout.session.async_payment_succeeded") {
      const plink = env.SPONSOR_PAYMENT_LINK_ID || SPONSOR_PLINK;
      if (o.payment_link !== plink) return json(200, { ok: true, ignored: "not the sponsor payment link" });
      if (o.payment_status !== "paid") return json(200, { ok: true, ignored: `payment_status ${o.payment_status}` });
      const token = randomToken();
      const order = {
        session_id: String(o.id).slice(0, 200), payment_intent: typeof o.payment_intent === "string" ? o.payment_intent.slice(0, 100) : null,
        livemode: o.livemode ? 1 : 0, buyer_email: ((o.customer_details && o.customer_details.email) || "").slice(0, 254),
        buyer_name: ((o.customer_details && o.customer_details.name) || "").slice(0, 120), amount: Number(o.amount_total) || 0,
        currency: String(o.currency || "").slice(0, 8), sponsor_name: customField(o, "sponsorname").slice(0, 60),
        sponsor_url: cleanSponsorUrl(customField(o, "sponsorurl")), sponsor_line: customField(o, "sponsorline").slice(0, 120),
      };
      const ins = await env.DB.prepare(`INSERT INTO sponsor_orders (session_id, payment_intent, livemode, buyer_email, buyer_name, amount, currency,
        sponsor_name, sponsor_url, sponsor_line, status, review_token) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'paid', ?) ON CONFLICT(session_id) DO NOTHING`)
        .bind(order.session_id, order.payment_intent, order.livemode, order.buyer_email, order.buyer_name, order.amount, order.currency,
          order.sponsor_name, order.sponsor_url, order.sponsor_line, token).run();
      if (!ins.meta || !ins.meta.changes) return json(200, { ok: true, order: "already recorded" });
      ctx.waitUntil(sponsorEmails(env, order, token).catch((e) => console.error("sponsor email", String(e).slice(0, 200))));
      return json(200, { ok: true, order: "recorded" });
    }
    if (ev.type === "charge.refunded" && typeof o.payment_intent === "string") {
      // Only a full refund pulls the slot. A partial refund leaves the order as it is (the money side is Cole's,
      // from Stripe's own amounts).
      const full = o.refunded === true || (Number(o.amount_refunded) > 0 && Number(o.amount_refunded) >= Number(o.amount));
      if (!full) return json(200, { ok: true, order: "partial refund, unchanged" });
      const up = await env.DB.prepare("UPDATE sponsor_orders SET status = 'refunded', reviewed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE payment_intent = ? AND status != 'refunded'").bind(o.payment_intent).run();
      if (!up.meta || !up.meta.changes) {
        // No matching order (a refund on another product, or the order event hasn't arrived): don't use up the
        // event id, so a redelivery from Stripe is processed once the order exists.
        await env.DB.prepare("DELETE FROM stripe_events WHERE id = ?").bind(ev.id.slice(0, 100)).run();
        return json(200, { ok: true, ignored: "no matching order" });
      }
      return json(200, { ok: true, order: "refunded" });
    }
    return json(200, { ok: true, ignored: ev.type });
  } catch (e) {
    // let Stripe retry: forget the event id so the retry is processed
    await env.DB.prepare("DELETE FROM stripe_events WHERE id = ?").bind(ev.id.slice(0, 100)).run().catch(() => {});
    throw e;
  }
}

async function sponsorEmails(env, order, token) {
  const review = `${SITE}/sponsor/review?t=${token}`;
  const reviewer = env.SPONSOR_REVIEW_EMAIL || SPONSOR_REVIEWER;
  const rows = [["Sponsor", order.sponsor_name || "(not given)"], ["Link", order.sponsor_url || "(not given or not https)"], ["Line", order.sponsor_line || "(not given)"],
    ["Paid", `${(order.amount / 100).toFixed(2)} ${order.currency.toUpperCase()}${order.livemode ? "" : " (TEST MODE)"}`], ["Buyer", `${order.buyer_name} <${order.buyer_email}>`]];
  const msgs = [{
    to: reviewer, token: null, kind: "sponsor",
    subject: `Patchline sponsor to review: ${order.sponsor_name || order.buyer_email || "new order"}`,
    text: `${rows.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\nApprove or decline (one click each): ${review}\nDecline means a full refund, which you issue in Stripe.`,
    html: `<table>${rows.map(([k, v]) => `<tr><td style="padding:2px 12px 2px 0;color:#555">${esc(k)}</td><td>${esc(v)}</td></tr>`).join("")}</table><p><a href="${review}" style="font-weight:bold">Review and approve or decline</a></p><p style="color:#555">Decline means a full refund, which you issue in Stripe.</p>`,
  }];
  if (order.buyer_email && EMAIL_RE.test(order.buyer_email)) msgs.push({
    to: order.buyer_email, token: null, kind: "sponsor",
    subject: "Patchline: we got your sponsor booking",
    text: `Thanks for booking a Patchline sponsor slot.\n\nA person reviews your line within 24 hours and emails you the dates. If it's declined you get a full refund.\n\nYour line: ${order.sponsor_line || "(none given: reply to this email with it)"}\nLink: ${order.sponsor_url || "(none given: reply with it)"}\n\nQuestions: reply to this email.`,
    html: `<p>Thanks for booking a Patchline sponsor slot.</p><p>A person reviews your line within 24 hours and emails you the dates. If it's declined you get a full refund.</p><p>Your line: ${esc(order.sponsor_line || "(none given: reply to this email with it)")}<br>Link: ${esc(order.sponsor_url || "(none given: reply with it)")}</p>`,
  });
  return sendEmails(env, msgs.map((m) => ({ ...m, html: emailShell(m.html, null, env) })));
}

// Next open 7-day slot: starts tomorrow (Pacific) or the day after the last booked slot ends.
async function nextOpenStart(env) {
  const tomorrow = addDays(ptDate(), 1);
  const r = await env.DB.prepare("SELECT MAX(end) AS e FROM sponsor_orders WHERE status = 'approved'").first();
  return r && r.e && r.e >= tomorrow ? addDays(r.e, 1) : tomorrow;
}

function addDays(d, n) {
  const t = new Date(`${d}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

async function sponsorReview(request, env, url) {
  const t = url.searchParams.get("t") || "";
  if (!/^[a-f0-9]{48}$/.test(t)) return notFound();
  await ensureSponsorSchema(env);
  const o = await env.DB.prepare("SELECT * FROM sponsor_orders WHERE review_token = ?").bind(t).first();
  if (!o) return notFound();
  const page = (h) => noStore(html(200, renderPage({ title: "Sponsor review | Patchline", path: "/sponsor/review", noindex: true, env, body: `<section class="wrap narrow">${h}</section>` })));
  if (request.method === "POST") {
    if (!sameOrigin(request)) return text(403, "Forbidden");
    const form = await request.formData().catch(() => null);
    const action = form && form.get("action");
    if (o.status !== "paid") return page(`<h1 class="display">Already ${esc(o.status)}.</h1>`);
    if (action === "approve") {
      if (!o.sponsor_url || !o.sponsor_line || !o.sponsor_name) return page(`<h1 class="display">Can't approve yet.</h1><p>The order is missing a name, an https link or a line. Get them from the buyer, then fix the row with Kit.</p>`);
      const start = await nextOpenStart(env);
      const end = addDays(start, SPONSOR_DAYS - 1);
      await env.DB.prepare("UPDATE sponsor_orders SET status = 'approved', start = ?, end = ?, reviewed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND status = 'paid'").bind(start, end, o.id).run();
      let mailed = { sent: 0 };
      if (o.buyer_email && EMAIL_RE.test(o.buyer_email)) mailed = await sendEmails(env, [{ to: o.buyer_email, token: null, kind: "sponsor", subject: "Patchline: your sponsor line is approved",
        text: `Approved. Your line runs ${start} to ${end} (Pacific), in the 6 a.m. brief and on the brief pages, marked "Sponsor".\n\n${o.sponsor_name}, ${o.sponsor_line} ${o.sponsor_url}`,
        html: emailShell(`<p>Approved. Your line runs <strong>${esc(start)} to ${esc(end)}</strong> (Pacific), in the 6 a.m. brief and on the brief pages, marked "Sponsor".</p><p>${esc(o.sponsor_name)}, ${esc(o.sponsor_line)}</p>`, null, env) }]);
      return page(`<h1 class="display">Approved.</h1><p>Runs ${esc(start)} to ${esc(end)}. ${mailed.sent ? "The buyer has been emailed the dates." : `The email to the buyer didn't go out; send them the dates by hand (${esc(o.buyer_email || "no email on the order")}).`}</p>`);
    }
    if (action === "decline") {
      await env.DB.prepare("UPDATE sponsor_orders SET status = 'declined', reviewed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND status = 'paid'").bind(o.id).run();
      const pi = o.payment_intent ? `https://dashboard.stripe.com/${o.livemode ? "" : "test/"}payments/${encodeURIComponent(o.payment_intent)}` : "https://dashboard.stripe.com/payments";
      return page(`<h1 class="display">Declined.</h1><p>Now refund it in full in Stripe: <a href="${esc(pi)}" rel="noopener">open the payment</a>. When Stripe confirms the refund, the order is marked refunded here automatically.</p>`);
    }
    return page(`<h1 class="display">Pick approve or decline.</h1>`);
  }
  const rows = [["Status", o.status], ["Sponsor", o.sponsor_name], ["Link", o.sponsor_url], ["Line", o.sponsor_line], ["Paid", `${(o.amount / 100).toFixed(2)} ${String(o.currency).toUpperCase()}${o.livemode ? "" : " (test mode)"}`], ["Buyer", `${o.buyer_name} <${o.buyer_email}>`], ["Slot", o.start ? `${o.start} to ${o.end}` : `next open: ${await nextOpenStart(env)}`]];
  return page(`<h1 class="display">Sponsor review</h1><table class="facts"><tbody>${rows.map(([k, v]) => `<tr><th scope="row">${esc(k)}</th><td>${esc(v || "(not given)")}</td></tr>`).join("")}</tbody></table>
  <p class="fine">Approve only security tools, developer tools and hosting. No scanners for sites the buyer doesn't own, no crypto, nothing misleading.</p>
  ${o.status === "paid" ? `<form method="post" action="/sponsor/review?t=${t}" class="form-row"><button class="primary" name="action" value="approve" type="submit">Approve</button><button name="action" value="decline" type="submit">Decline</button></form>` : ""}`);
}

function noStore(res) {
  const r = new Response(res.body, res);
  r.headers.set("Cache-Control", "no-store");
  return r;
}

// ---------------------------------------------------------------- utilities
// Per-IP limit. The insert and the count run in one D1 batch (a single transaction), so parallel requests can't
// all pass a check made before any of them was recorded. If our own database errors, signups fail closed
// (they send email) and Stack Watch fails open (it only reads public data).
async function rateOk(env, request, kind, max, windowSec) {
  try {
    const h = await ipHash(request, env);
    const since = new Date(Date.now() - windowSec * 1000).toISOString();
    const [, r] = await env.DB.batch([
      env.DB.prepare("INSERT INTO attempts (ip_hash, kind) VALUES (?, ?)").bind(h, kind),
      env.DB.prepare("SELECT COUNT(*) AS n FROM attempts WHERE ip_hash = ? AND kind = ? AND created_at > ?").bind(h, kind, since),
    ]);
    const n = r && r.results && r.results[0] ? r.results[0].n : 0;
    return n <= max;
  } catch (e) {
    console.error("rate limiter", String(e).slice(0, 200));
    return kind !== "subscribe";
  }
}

async function ipHash(request, env) {
  const ip = request.headers.get("cf-connecting-ip") || "0.0.0.0";
  // Salted with a secret, so the hash of an IPv4 address can't be reversed by hashing all 4 billion of them.
  // IP_SALT if set; otherwise derived from the publish signing key, which is also secret. Never a public constant.
  const salt = env.IP_SALT || (env.PUBLISH_SIGNING_KEY ? `derived:${env.PUBLISH_SIGNING_KEY}` : "");
  if (!salt) return "unsalted"; // misconfigured: rate limiting degrades to one shared bucket rather than storing a reversible hash
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`ip-hash:${salt}:${ip}`));
  return [...new Uint8Array(d)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function randomToken() {
  const b = new Uint8Array(24);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(h) {
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16);
  return out;
}

function html(status, body) {
  return new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": status === 200 ? "public, max-age=60" : "no-store" } });
}
function json(status, obj) {
  return new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
}
function text(status, s) {
  return new Response(s, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
function notFound() {
  return html(404, renderPage({ title: "Not found | Patchline", noindex: true, body: `<section class="wrap narrow"><h1 class="display">Not here.</h1><p>Try the <a href="/library">library</a> or <a href="/">today's desk</a>.</p></section>` }));
}

function withHeaders(res, url) {
  const r = new Response(res.body, res);
  const ts = "https://challenges.cloudflare.com";
  r.headers.set("Content-Security-Policy", `default-src 'none'; script-src 'self' ${ts} https://static.cloudflareinsights.com; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self' https://cloudflareinsights.com; frame-src ${ts}; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`);
  r.headers.set("X-Content-Type-Options", "nosniff");
  r.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  r.headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  r.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  r.headers.set("Cross-Origin-Opener-Policy", "same-origin");
  return r;
}
