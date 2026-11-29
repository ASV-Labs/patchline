// Patchline client script: copy buttons and Stack Watch. No dependencies, no inline script (strict CSP).
(function () {
  "use strict";

  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("button.copy");
    if (!b) return;
    var el = document.getElementById(b.getAttribute("data-copy"));
    if (!el || !navigator.clipboard) return;
    navigator.clipboard.writeText(el.textContent).then(function () {
      var t = b.textContent;
      b.textContent = "Copied";
      setTimeout(function () { b.textContent = t; }, 1600);
    });
  });

  var form = document.getElementById("stack-form");
  if (!form) return;
  var input = document.getElementById("stack-input");
  var file = document.getElementById("stack-file");
  var out = document.getElementById("stack-result");
  var BATCH = 300, MAX_PKGS = 3000;
  var LABEL = { "patch-now": "Patch now", "this-week": "Patch this week", "when-convenient": "When convenient", watch: "Watch: no fix yet" };
  var RANK = { "patch-now": 0, "this-week": 1, "when-convenient": 2, watch: 3 };
  var SEV = { CRITICAL: "Critical", HIGH: "High", MODERATE: "Moderate", LOW: "Low", NONE: "None", UNKNOWN: "Unrated" };

  if (file) file.addEventListener("change", function () {
    var f = file.files && file.files[0];
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) { show(msg("That file is over 5 MB. Paste package.json instead.")); return; }
    f.text().then(function (t) { input.value = t; input.setAttribute("data-filename", f.name); form.requestSubmit ? form.requestSubmit() : form.submit(); });
  });

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var parsed;
    try { parsed = parseManifest(input.value || "", input.getAttribute("data-filename") || ""); } catch (err) { show(msg(err.message)); return; }
    if (!parsed.packages.length) { show(msg("No packages with versions found. Paste a lockfile, package.json or requirements.txt with pinned versions.")); return; }
    // direct dependencies first, so the ones you chose are always checked even if a batch fails
    var pkgs = parsed.packages.slice().sort(function (a, b) { return (b.direct ? 1 : 0) - (a.direct ? 1 : 0); });
    var truncated = pkgs.length > MAX_PKGS;
    pkgs = pkgs.slice(0, MAX_PKGS).map(function (p) { return { ecosystem: p.ecosystem, name: p.name, version: p.version }; });
    var batches = [];
    for (var i = 0; i < pkgs.length; i += BATCH) batches.push(pkgs.slice(i, i + BATCH));
    var agg = { checked: 0, results: [], failed: 0, pages: 0 };
    var step = function (k) {
      if (k >= batches.length) return enrich(agg, parsed, truncated);
      show(msg("Checking " + pkgs.length + " packages against OSV.dev" + (batches.length > 1 ? " (batch " + (k + 1) + " of " + batches.length + ")" : "") + "…"));
      return post("/api/stack", { packages: batches[k] }).then(function (res) {
        if (!res.ok) { if (k === 0) throw new Error(res.j.error || "Something went wrong."); agg.failed += batches[k].length; return step(k + 1); }
        agg.checked += res.j.checked; agg.pages += res.j.pages_not_followed || 0;
        agg.results = agg.results.concat(res.j.results);
        return step(k + 1);
      });
    };
    step(0).catch(function (err) { show(msg(err && err.message ? err.message : "Couldn't reach Patchline. Try again.")); });
  });

  function post(url, body) {
    return fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, j: j }; }); });
  }

  // Hits outside Patchline's library get their severity and fixed versions from OSV, 25 at a time, so every hit is ranked.
  function enrich(agg, parsed, truncated) {
    var want = [];
    agg.results.forEach(function (r) { r.hits.forEach(function (h) { if (!h.inLibrary) want.push({ id: h.id, ecosystem: r.ecosystem, name: r.name, hit: h }); }); });
    render(agg, parsed, truncated, want.length ? "Rating " + want.length + " advisories that aren't in Patchline's library…" : "");
    var chunks = [];
    for (var i = 0; i < want.length; i += 25) chunks.push(want.slice(i, i + 25));
    var step = function (k) {
      if (k >= chunks.length) { render(agg, parsed, truncated, ""); return; }
      return post("/api/advisories", { items: chunks[k].map(function (w) { return { id: w.id, ecosystem: w.ecosystem, name: w.name }; }) }).then(function (res) {
        if (res.ok) (res.j.results || []).forEach(function (info, j) { var h = chunks[k][j] && chunks[k][j].hit; if (h && !info.error) { h.info = info; h.urgency = urgencyOf(info); } });
        render(agg, parsed, truncated, k + 1 < chunks.length ? "Rating advisories outside the library (" + Math.min((k + 1) * 25, want.length) + " of " + want.length + ")…" : "");
        return step(k + 1);
      }, function () { render(agg, parsed, truncated, ""); });
    };
    return step(0);
  }

  // Same floor as the agent's urgency_floor(): no fix -> watch; critical -> patch now; high or unrated -> this week.
  function urgencyOf(info) {
    if (!info.fixed || !info.fixed.length) return "watch";
    if (info.severity === "CRITICAL") return "patch-now";
    if (info.severity === "HIGH" || info.severity === "UNKNOWN") return "this-week";
    return "when-convenient";
  }

  function parseManifest(text, filename) {
    text = text.replace(/^﻿/, "").trim();
    if (!text) throw new Error("Paste a manifest or lockfile first.");
    var pkgs = [], kind = "manifest";
    var add = function (eco, name, v, direct) { if (name && v && /^\d/.test(v)) pkgs.push({ ecosystem: eco, name: name, version: v, direct: !!direct }); };
    if (/^lockfileVersion:/m.test(text) && /^(packages|importers|snapshots):/m.test(text)) { kind = "lockfile"; parsePnpm(text, add); }
    else if (/^# yarn lockfile v1/m.test(text) || /^__metadata:/m.test(text) || (/^"?@?[^\s"]+@[^\s"]+"?(,\s*"?@?[^\s"]+@[^\s"]+"?)*:\s*$/m.test(text) && /^\s+version:? "?\d/m.test(text))) { kind = "lockfile"; parseYarn(text, add); }
    else if (/^\[\[package\]\]/m.test(text)) { kind = "lockfile"; parseTomlLock(text, add); }
    else if (text[0] === "{") {
      var j = parseJsonish(text);
      if (j._meta && (j.default || j.develop)) { // Pipfile.lock
        kind = "lockfile";
        ["default", "develop"].forEach(function (s) { Object.keys(j[s] || {}).forEach(function (n) { var v = String((j[s][n] || {}).version || "").replace(/^==/, ""); add("PyPI", n, v, true); }); });
      } else if (j.lockfileVersion !== undefined && j.workspaces && j.packages && !Array.isArray(j.packages) && Object.keys(j.packages).some(function (k) { return Array.isArray(j.packages[k]); })) { // bun.lock
        kind = "lockfile";
        var direct = {};
        Object.keys(j.workspaces).forEach(function (w) { ["dependencies", "devDependencies", "optionalDependencies"].forEach(function (s) { Object.keys((j.workspaces[w] || {})[s] || {}).forEach(function (n) { direct[n] = 1; }); }); });
        Object.keys(j.packages).forEach(function (k) {
          var spec = Array.isArray(j.packages[k]) ? j.packages[k][0] : null, m = spec && String(spec).match(/^(@?[^@]+)@(?:npm:)?(\d[^@]*)$/);
          if (m) add("npm", m[1], m[2], direct[m[1]]);
        });
      } else if (j.packages && typeof j.packages === "object") { // package-lock v2/v3
        kind = "lockfile";
        var root = j.packages[""] || {}, d = {};
        ["dependencies", "devDependencies", "optionalDependencies"].forEach(function (s) { Object.keys(root[s] || {}).forEach(function (n) { d[n] = 1; }); });
        Object.keys(j.packages).forEach(function (k) {
          if (!k) return;
          var name = (j.packages[k] && j.packages[k].name) || k.replace(/^.*node_modules\//, ""), v = j.packages[k] && j.packages[k].version;
          if (v && !j.packages[k].link) add("npm", name, v, d[name] && k === "node_modules/" + name);
        });
      } else if (j.dependencies && j.lockfileVersion) { // package-lock v1
        kind = "lockfile";
        walkV1(j.dependencies, add, true);
      } else {
        ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"].forEach(function (s) {
          var dd = j[s] || {};
          Object.keys(dd).forEach(function (name) { add("npm", name, lowest(dd[name]), true); });
        });
      }
    } else {
      text.split(/\r?\n/).forEach(function (line) {
        line = line.replace(/#.*/, "").trim();
        var m = line.match(/^([A-Za-z0-9][A-Za-z0-9._-]*)(\[[^\]]*\])?\s*(==|>=|~=|===)\s*([0-9][0-9A-Za-z.+!-]*)/);
        if (m) add("PyPI", m[1], m[4], true);
      });
      kind = "requirements";
    }
    var seen = {};
    pkgs = pkgs.filter(function (p) { var k = p.ecosystem + ":" + p.name + "@" + p.version; if (seen[k]) { if (p.direct) seen[k].direct = true; return false; } seen[k] = p; return true; });
    return { packages: pkgs, kind: kind, filename: filename };
  }

  // JSON with comments and trailing commas (bun.lock is JSONC)
  function parseJsonish(text) {
    try { return JSON.parse(text); } catch (_) {}
    var outS = "", i = 0, inStr = false;
    while (i < text.length) {
      var c = text[i];
      if (inStr) { outS += c; if (c === "\\") { outS += text[i + 1] || ""; i += 2; continue; } if (c === '"') inStr = false; i++; continue; }
      if (c === '"') { inStr = true; outS += c; i++; continue; }
      if (c === "/" && text[i + 1] === "/") { while (i < text.length && text[i] !== "\n") i++; continue; }
      if (c === "/" && text[i + 1] === "*") { i = text.indexOf("*/", i + 2); i = i < 0 ? text.length : i + 2; continue; }
      outS += c; i++;
    }
    try { return JSON.parse(outS.replace(/,(\s*[}\]])/g, "$1")); } catch (_) { throw new Error("That JSON doesn't parse. Check for a missing comma or bracket."); }
  }

  // pnpm-lock.yaml v5 to v9: keys under packages:/snapshots: like "/name@1.2.3", "name@1.2.3(peer@1.0.0)" or "'@scope/name@1.2.3'"
  function parsePnpm(text, add) {
    var section = "", direct = {};
    text.split(/\r?\n/).forEach(function (line) {
      var top = line.match(/^([a-zA-Z]+):\s*$/);
      if (top) { section = top[1]; return; }
      if (section === "importers" || section === "dependencies" || section === "devDependencies") {
        var dm = line.match(/^\s{2,6}'?(@?[^\s:'@][^\s:']*)'?:\s*(?:\S+)?\s*$/);
        if (dm && !/^(dependencies|devDependencies|optionalDependencies|specifier|version|\.)$/.test(dm[1])) direct[dm[1]] = 1;
        return;
      }
      if (section !== "packages" && section !== "snapshots") return;
      var m = line.match(/^ {2}['"]?\/?((?:@[^\/\s'"]+\/)?[^@\s'"\/(]+)[@\/](\d[^\s'"(:_]*)/);
      if (m) add("npm", m[1], m[2], direct[m[1]]);
    });
  }

  // yarn.lock v1 ("name@^1.0.0", name@~1.0.0:\n  version "1.2.3") and berry ("name@npm:^1.0.0":\n  version: 1.2.3)
  function parseYarn(text, add) {
    var name = null;
    text.split(/\r?\n/).forEach(function (line) {
      if (/^\S/.test(line) && /:\s*$/.test(line) && !/^__metadata/.test(line)) {
        var first = line.replace(/:\s*$/, "").split(/,\s*/)[0].replace(/^"|"$/g, "");
        var at = first.lastIndexOf("@");
        name = at > 0 ? first.slice(0, at) : null;
        if (name && /@(workspace|patch|link|portal|file):/.test(first)) name = null;
        return;
      }
      var v = line.match(/^\s+version:?\s+"?([^"\s]+)"?\s*$/);
      if (v && name) { add("npm", name, v[1], false); name = null; }
    });
  }

  // poetry.lock and uv.lock: [[package]] tables with name = "x" and version = "1.2.3"
  function parseTomlLock(text, add) {
    text.split(/^\[\[package\]\]\s*$/m).slice(1).forEach(function (blk) {
      var head = blk.split(/^\[/m)[0];
      var n = head.match(/^name\s*=\s*"([^"]+)"/m), v = head.match(/^version\s*=\s*"([^"]+)"/m);
      if (n && v && !/^source\s*=\s*\{\s*(editable|virtual)/m.test(head)) add("PyPI", n[1], v[1], false);
    });
  }

  function walkV1(deps, add, top) {
    Object.keys(deps).forEach(function (n) {
      var d = deps[n];
      if (d && d.version && /^\d/.test(d.version)) add("npm", n, d.version, top && !d.dev);
      if (d && d.dependencies) walkV1(d.dependencies, add, false);
    });
  }

  function lowest(spec) {
    if (typeof spec !== "string") return null;
    var m = spec.replace(/^npm:[^@]+@/, "").match(/(\d+)(?:\.(\d+|x|\*))?(?:\.(\d+|x|\*))?(-[0-9A-Za-z.-]+)?/);
    if (!m || /^(file|link|git|http|workspace):/.test(spec)) return null;
    var z = function (x) { return x && /\d/.test(x) ? x : "0"; };
    return m[1] + "." + z(m[2]) + "." + z(m[3]) + (m[4] || "");
  }

  function hitRank(h) { return h.urgency in RANK ? RANK[h.urgency] : 4; }

  function render(agg, parsed, truncated, status) {
    var h = "", all = [];
    agg.results.forEach(function (r) { r.hits.forEach(function (x) { all.push(x); }); });
    var counts = { "patch-now": 0, "this-week": 0 };
    all.forEach(function (x) { if (x.urgency in counts) counts[x.urgency]++; });
    if (agg.results.length) {
      h += '<p class="result-sum">' + esc(agg.results.length + " of " + agg.checked + " packages have known advisories at the versions you gave.") +
        (counts["patch-now"] || counts["this-week"] ? " " + esc([counts["patch-now"] ? counts["patch-now"] + " to patch now" : "", counts["this-week"] ? counts["this-week"] + " to patch this week" : ""].filter(Boolean).join(", ") + ".") : "") + "</p>";
    } else {
      h += '<p class="result-sum">' + esc("No known advisories for the " + agg.checked + " packages at the versions you gave.") + "</p>";
    }
    if (status) h += '<p class="note">' + esc(status) + "</p>";
    if (parsed.kind === "manifest") h += '<p class="honesty">You pasted a manifest, so version ranges were checked at their lowest version. Paste the lockfile for exact answers.</p>';
    if (truncated) h += '<p class="honesty">' + esc("Only the first " + MAX_PKGS + " packages were checked, direct dependencies first.") + "</p>";
    if (agg.failed) h += '<p class="honesty">' + esc(agg.failed + " packages couldn't be checked (rate limit or network). Try again in a few minutes.") + "</p>";
    if (agg.pages) h += '<p class="honesty">Some packages have more advisories than one check returns; the counts below are a minimum.</p>';
    var results = agg.results.slice().sort(function (a, b) {
      var ra = Math.min.apply(null, a.hits.map(hitRank).concat([4])), rb = Math.min.apply(null, b.hits.map(hitRank).concat([4]));
      return ra - rb || a.name.localeCompare(b.name);
    });
    results.forEach(function (r) {
      var hits = r.hits.slice().sort(function (a, b) { return hitRank(a) - hitRank(b); });
      h += '<div class="result-pkg"><h3>' + esc(r.name + " " + r.version) + ' <span class="sub">' + esc(r.count + " advisor" + (r.count === 1 ? "y" : "ies")) + "</span></h3><ul>";
      hits.forEach(function (x) {
        if (x.inLibrary) {
          h += '<li><span class="urg urg-' + esc(x.urgency) + '">' + esc(LABEL[x.urgency] || x.urgency) + '</span> <a href="/a/' + encodeURIComponent(x.id) + '">' + esc(x.headline) + "</a>" +
            (x.fixed && x.fixed.length ? ' <span class="mono">fixed ' + esc(x.fixed.join(", ")) + "</span>" : "") + ' <span class="sub">fix prompt on the page</span></li>';
        } else if (x.info) {
          h += '<li><span class="urg urg-' + esc(x.urgency) + '">' + esc(LABEL[x.urgency] || x.urgency) + '</span> <a href="' + esc(x.url) + '" rel="noopener">' + esc(x.info.summary || x.id) + "</a>" +
            ' <span class="mono">' + esc(x.id) + " · " + esc(SEV[x.info.severity] || "Unrated") + (x.info.fixed.length ? " · fixed " + esc(x.info.fixed.join(", ")) : "") + "</span>" +
            ' <span class="sub">on OSV.dev' + (x.info.published ? ", " + esc(x.info.published) : "") + (x.info.severity_source === "cvss" ? ", severity scored from its CVSS vector" : "") + "</span></li>";
        } else {
          h += '<li><span class="urg">Not rated yet</span> <a href="' + esc(x.url) + '" rel="noopener">' + esc(x.id) + '</a> <span class="sub">on OSV.dev</span></li>';
        }
      });
      if (r.more) h += "<li>" + esc("…and " + r.more + " more on OSV.dev") + "</li>";
      h += "</ul></div>";
    });
    h += '<p class="fine">Checked live against OSV.dev. Nothing you pasted was stored. Advisories in Patchline\'s library link to a plain-English page with a fix prompt; the rest link to OSV.dev, with severity and fixed versions from the feed.</p>';
    show(h);
  }

  function msg(t) { return '<p class="note">' + esc(t) + "</p>"; }
  function show(h) { out.innerHTML = h; }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
})();
