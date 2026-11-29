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

  if (file) file.addEventListener("change", function () {
    var f = file.files && file.files[0];
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) { show(msg("That file is over 5 MB. Paste package.json instead.")); return; }
    f.text().then(function (t) { input.value = t; form.requestSubmit ? form.requestSubmit() : form.submit(); });
  });

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var parsed;
    try { parsed = parseManifest(input.value || ""); } catch (err) { show(msg(err.message)); return; }
    if (!parsed.packages.length) { show(msg("No packages with versions found. Paste a package-lock.json, package.json or requirements.txt with pinned versions.")); return; }
    var pkgs = parsed.packages.slice(0, 300);
    show(msg("Checking " + pkgs.length + " packages against OSV.dev…"));
    fetch("/api/stack", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ packages: pkgs }) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (res) {
        if (!res.ok) { show(msg(res.j.error || "Something went wrong.")); return; }
        render(res.j, parsed, pkgs.length < parsed.packages.length);
      })
      .catch(function () { show(msg("Couldn't reach Patchline. Try again.")); });
  });

  function parseManifest(text) {
    text = text.trim();
    if (!text) throw new Error("Paste a manifest or lockfile first.");
    var pkgs = [], note = "";
    if (text[0] === "{") {
      var j;
      try { j = JSON.parse(text); } catch (_) { throw new Error("That JSON doesn't parse. Check for a missing comma or bracket."); }
      if (j.packages && typeof j.packages === "object") { // package-lock v2/v3
        Object.keys(j.packages).forEach(function (k) {
          if (!k) return;
          var name = k.replace(/^.*node_modules\//, ""), v = j.packages[k] && j.packages[k].version;
          if (v && !j.packages[k].link) pkgs.push({ ecosystem: "npm", name: name, version: v });
        });
        note = "lockfile";
      } else if (j.dependencies && j.lockfileVersion) { // package-lock v1
        walkV1(j.dependencies, pkgs);
        note = "lockfile";
      } else {
        ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"].forEach(function (s) {
          var d = j[s] || {};
          Object.keys(d).forEach(function (name) {
            var v = lowest(d[name]);
            if (v) pkgs.push({ ecosystem: "npm", name: name, version: v });
          });
        });
        note = "manifest";
      }
    } else {
      text.split(/\r?\n/).forEach(function (line) {
        line = line.replace(/#.*/, "").trim();
        var m = line.match(/^([A-Za-z0-9][A-Za-z0-9._-]*)(\[[^\]]*\])?\s*(==|>=|~=|===)\s*([0-9][0-9A-Za-z.+-]*)/);
        if (m) pkgs.push({ ecosystem: "PyPI", name: m[1], version: m[4] });
      });
      note = "requirements";
    }
    var seen = {};
    pkgs = pkgs.filter(function (p) { var k = p.name + "@" + p.version; if (seen[k]) return false; seen[k] = 1; return true; });
    return { packages: pkgs, kind: note };
  }

  function walkV1(deps, out) {
    Object.keys(deps).forEach(function (n) {
      var d = deps[n];
      if (d && d.version && /^\d/.test(d.version)) out.push({ ecosystem: "npm", name: n, version: d.version });
      if (d && d.dependencies) walkV1(d.dependencies, out);
    });
  }

  function lowest(spec) {
    if (typeof spec !== "string") return null;
    var m = spec.replace(/^npm:[^@]+@/, "").match(/(\d+)(?:\.(\d+|x|\*))?(?:\.(\d+|x|\*))?(-[0-9A-Za-z.-]+)?/);
    if (!m || /^(file|link|git|http|workspace):/.test(spec)) return null;
    var z = function (x) { return x && /\d/.test(x) ? x : "0"; };
    return m[1] + "." + z(m[2]) + "." + z(m[3]) + (m[4] || "");
  }

  function render(j, parsed, truncated) {
    var h = "";
    var label = { "patch-now": "Patch now", "this-week": "Patch this week", "when-convenient": "When convenient", watch: "Watch: no fix yet" };
    h += '<p class="result-sum">' + (j.affected ? esc(j.affected + " of " + j.checked + " packages have known advisories at the versions you gave.") : esc("No known advisories for the " + j.checked + " packages at the versions you gave.")) + "</p>";
    if (parsed.kind === "manifest") h += '<p class="honesty">You pasted a manifest, so version ranges were checked at their lowest version. Paste <span class="mono">package-lock.json</span> for exact answers.</p>';
    if (truncated) h += '<p class="honesty">Only the first 300 packages were checked.</p>';
    j.results.forEach(function (r) {
      h += '<div class="result-pkg"><h3>' + esc(r.name + " " + r.version) + ' <span class="sub">' + esc(r.count + " advisor" + (r.count === 1 ? "y" : "ies")) + "</span></h3><ul>";
      var rank = { "patch-now": 0, "this-week": 1, "when-convenient": 2, watch: 3 };
      var lib = r.hits.filter(function (x) { return x.inLibrary; }).sort(function (a, b) { return (a.urgency in rank ? rank[a.urgency] : 4) - (b.urgency in rank ? rank[b.urgency] : 4); });
      var old = r.hits.filter(function (x) { return !x.inLibrary; });
      lib.forEach(function (x) {
        h += '<li><span class="urg urg-' + esc(x.urgency) + '">' + esc(label[x.urgency] || x.urgency) + '</span> <a href="/a/' + encodeURIComponent(x.id) + '">' + esc(x.headline) + "</a>" + (x.fixed && x.fixed.length ? ' <span class="mono">fixed ' + esc(x.fixed.join(", ")) + "</span>" : "") + "</li>";
      });
      if (!lib.length) h += "<li>No advisories from the last 90 days; older ones below.</li>";
      h += "</ul>";
      if (old.length || r.more) {
        h += "<details><summary>" + esc((old.length + r.more) + " older advisor" + (old.length + r.more === 1 ? "y" : "ies") + " (before Patchline's 90-day library), on OSV.dev") + "</summary><ul>";
        old.forEach(function (x) { h += '<li><a href="' + esc(x.url) + '" rel="noopener">' + esc(x.id) + "</a></li>"; });
        if (r.more) h += "<li>…and " + esc(String(r.more)) + " more</li>";
        h += "</ul></details>";
      }
      h += "</div>";
    });
    h += '<p class="fine">Checked live against OSV.dev. Nothing you pasted was stored. Each linked advisory has a fix prompt for your coding agent.</p>';
    show(h);
  }

  function msg(t) { return '<p class="note">' + esc(t) + "</p>"; }
  function show(h) { out.innerHTML = h; }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
})();
