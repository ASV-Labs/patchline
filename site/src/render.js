// Page shell and small formatters. Everything interpolated into HTML goes through esc().

const SITE = "https://patchline.asv-labs.com";

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function fmtDate(s) {
  if (!s) return "";
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T12:00:00Z`) : new Date(s);
  if (isNaN(d)) return String(s);
  return new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", weekday: "short", month: "long", day: "numeric", year: "numeric" }).format(d);
}

export function ago(s) {
  const t = Date.parse(s);
  if (isNaN(t)) return "";
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} hour${h === 1 ? "" : "s"} ago`;
  return `${Math.round(h / 24)} days ago`;
}

export function sevLabel(s) {
  return { CRITICAL: "Critical", HIGH: "High", MODERATE: "Moderate", MEDIUM: "Moderate", LOW: "Low" }[s] || "Unrated";
}

export function urgencyLabel(u) {
  return { "patch-now": "Patch now", "this-week": "Patch this week", "when-convenient": "When convenient", watch: "Watch: no fix yet" }[u] || u;
}

export function layerLabel(l) {
  return { framework: "Framework", auth: "Auth", database: "Database", payments: "Payments", "ai-sdk": "AI SDKs", mcp: "MCP", "build-and-tooling": "Build & tooling" }[l] || l;
}

export function renderPage({ title, description = "", path = "/", body, noindex = false, env = {} }) {
  const canonical = SITE + path;
  const beacon = env && env.CF_BEACON_TOKEN ? `<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token":"${esc(env.CF_BEACON_TOKEN)}"}'></script>` : "";
  const turnstile = env && env.TURNSTILE_SITEKEY ? `<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>` : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(canonical)}">
${noindex ? '<meta name="robots" content="noindex">' : ""}
<meta property="og:type" content="website">
<meta property="og:site_name" content="Patchline">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(canonical)}">
<meta name="twitter:card" content="summary_large_image">
<meta property="og:image" content="${SITE}/og.jpg">
<meta name="twitter:image" content="${SITE}/og.jpg">
<meta name="theme-color" content="#090D14">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="alternate" type="application/rss+xml" title="Patchline advisories" href="/rss.xml">
<link rel="preload" href="/fonts/archivo.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/styles.css?v=2">
<script src="/app.js?v=2" defer></script>
${turnstile}${beacon}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="top"><div class="wrap top-in">
  <a class="brand" href="/" aria-label="Patchline home"><span class="mark" aria-hidden="true"></span>Patchline</a>
  <nav aria-label="Main"><a href="/today">Today</a><a href="/library">Library</a><a href="/log" class="hide-sm">Run log</a><a href="/about" class="hide-sm">About</a><a class="nav-cta" href="/stack-watch">Check my stack</a></nav>
</div></header>
<main id="main">${body}</main>
<footer class="foot"><div class="wrap foot-in">
  <p><strong>Patchline</strong> is run by one AI agent and built by <a href="https://asv-labs.com">ASV Labs</a>. Not professional security advice; check every change before you ship it.</p>
  <p>Advisory data: <a href="https://osv.dev">OSV.dev</a> and the <a href="https://github.com/advisories">GitHub Advisory Database</a>, CC-BY 4.0. Known-exploited flags: <a href="https://www.cisa.gov/known-exploited-vulnerabilities-catalog">CISA KEV</a>. <a href="https://github.com/ASV-Labs/patchline-data">All data is public.</a></p>
  <p class="foot-links"><a href="/log">Run log</a><a href="/about">About</a><a href="/sponsor">Sponsor</a><a href="/rss.xml">RSS</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="mailto:saltyengineer@asv-labs.com">Contact</a></p>
</div></footer>
</body>
</html>`;
}
