// Patchline scroll hero: scrubs a frame sequence on a sticky stage as you scroll.
// Two <img> buffers: the next frame decodes in the back buffer, then the buffers swap, so there is no flicker.
// Progressive enhancement: without JS, or with prefers-reduced-motion, the three chapters render as static panels.
(function () {
  "use strict";
  var hero = document.querySelector("[data-hero]");
  if (!hero) return;
  var root = document.documentElement;
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  var bufs = [].slice.call(hero.querySelectorAll(".hero-frames img"));
  if (reduce.matches || bufs.length !== 2 || !window.fetch || !("decode" in bufs[0])) { root.classList.remove("scrub"); return; }

  var phoneQ = window.matchMedia("(max-width: 760px) and (orientation: portrait)");
  var stage = hero.querySelector(".hero-stage");
  var chapters = [].slice.call(hero.querySelectorAll(".hero-chapter"));
  var fill = hero.querySelector(".rail-fill");
  var set, N, have, order, next, gen = 0, parked = false;
  var front = 0, shown = -1, want = 0, busy = false, ticking = false, visible = true;

  function url(i) { return "/hero/" + set + "/" + String(i + 1).padStart(3, "0") + ".webp"; }

  // Pick the frame set for the current orientation. Rotating a phone swaps sets in place; it never
  // reloads the page, so anything typed into Stack Watch below survives.
  function useSet(s) {
    var n = parseInt(hero.getAttribute("data-frames-" + s), 10) || 0;
    if (!n) return false;
    set = s; N = n; have = new Array(N); shown = -1; next = 0; gen++;
    // Wave 1: every 4th frame (scrubbable fast). Wave 2: the rest. Six requests in flight.
    order = [];
    for (var i = 0; i < N; i += 4) order.push(i);
    if (order[order.length - 1] !== N - 1) order.push(N - 1);
    wave1 = order.length;
    for (var j = 0; j < N; j++) if (order.indexOf(j) < 0) order.push(j);
    for (var c = 0; c < 6; c++) pump(gen);
    return true;
  }

  // Only the first wave (every 4th frame) loads up front; the rest wait until the visitor scrolls, so a
  // visitor who never scrolls downloads about a quarter of the frames.
  var wave1 = 0, scrolled = false;
  function pump(g) {
    if (g !== gen || next >= order.length) return;
    if (!scrolled && next >= wave1) { parked = true; return; }
    var k = order[next++];
    fetch(url(k)).then(function (r) { if (r.ok && g === gen) { have[k] = true; return r.blob(); } }).then(function () {
      if (g === gen && Math.abs(k - want) < 4) schedule();
    }).catch(function () {}).then(function () { pump(g); });
  }

  if (!useSet(phoneQ.matches ? "m" : "d")) { root.classList.remove("scrub"); return; }
  root.classList.add("scrub"); // hero-boot.js normally set this already, before first paint

  function nearest(i) {
    if (have[i]) return i;
    for (var d = 1; d < N; d++) {
      if (i - d >= 0 && have[i - d]) return i - d;
      if (i + d < N && have[i + d]) return i + d;
    }
    return -1;
  }

  function show(i) {
    if (busy || i === shown) return;
    busy = true;
    var back = bufs[1 - front], g = gen;
    back.src = url(i);
    back.decode().then(function () {
      if (g !== gen) return; // the frame set changed while this frame decoded
      back.classList.add("front"); bufs[front].classList.remove("front");
      front = 1 - front; shown = i;
    }).catch(function () {}).then(function () {
      busy = false;
      var n = nearest(want);
      if (n >= 0 && n !== shown) show(n);
    });
  }

  function progress() {
    var r = hero.getBoundingClientRect();
    var span = r.height - stage.clientHeight;
    return span > 0 ? Math.min(1, Math.max(0, -r.top / span)) : 0;
  }

  // Scroll -> frame, holding on the three keyframes so each chapter has time to be read.
  function frameAt(p) {
    var half = (N / 2) | 0;
    if (p < 0.08) return 0;
    if (p < 0.42) return Math.round((p - 0.08) / 0.34 * (half - 1));
    if (p < 0.58) return half - 1 + (p >= 0.5 ? 1 : 0);
    if (p < 0.92) return half + Math.round((p - 0.58) / 0.34 * (N - half - 1));
    return N - 1;
  }

  // Chapter windows: [fade in start, fully in, fade out start, fully out]
  var win = [[-1, -1, 0.22, 0.3], [0.33, 0.4, 0.6, 0.67], [0.74, 0.8, 2, 2]];
  function opacity(p, w) {
    if (p <= w[0] || p >= w[3]) return 0;
    if (p < w[1]) return (p - w[0]) / (w[1] - w[0]);
    if (p > w[2]) return 1 - (p - w[2]) / (w[3] - w[2]);
    return 1;
  }
  var colors = [[255, 107, 110], [180, 189, 203], [91, 155, 255]];
  function mix(p) {
    var a = p < 0.5 ? colors[0] : colors[1], b = p < 0.5 ? colors[1] : colors[2], t = p < 0.5 ? p * 2 : (p - 0.5) * 2;
    return "rgb(" + a.map(function (v, k) { return Math.round(v + (b[k] - v) * t); }).join(",") + ")";
  }

  function render() {
    ticking = false;
    var p = progress();
    want = frameAt(p);
    chapters.forEach(function (el, k) {
      var o = opacity(p, win[k]);
      el.style.opacity = o.toFixed(3);
      el.style.transform = "translate3d(0," + ((1 - o) * 18).toFixed(1) + "px,0)";
      el.classList.toggle("on", o > 0.5);
    });
    if (fill) { fill.style.transform = "scaleY(" + p.toFixed(4) + ")"; fill.style.backgroundColor = mix(p); }
    var n = nearest(want);
    if (n >= 0) show(n);
  }
  function schedule() { if (!ticking && visible) { ticking = true; requestAnimationFrame(render); } }

  if ("IntersectionObserver" in window) {
    new IntersectionObserver(function (es) { visible = es[0].isIntersecting; if (visible) schedule(); }).observe(hero);
  }
  window.addEventListener("scroll", function () {
    if (!scrolled) { scrolled = true; if (parked) { parked = false; for (var c = 0; c < 6; c++) pump(gen); } }
    schedule();
  }, { passive: true });
  window.addEventListener("resize", schedule);
  if (phoneQ.addEventListener) phoneQ.addEventListener("change", function (e) { useSet(e.matches ? "m" : "d"); schedule(); });
  if (reduce.addEventListener) reduce.addEventListener("change", function (e) {
    if (!e.matches) return;
    root.classList.remove("scrub");
    chapters.forEach(function (el) { el.style.opacity = ""; el.style.transform = ""; });
    window.removeEventListener("scroll", schedule);
  });
  schedule();
})();
