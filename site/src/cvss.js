// CVSS 3.0/3.1/4.0 base scores, a port of agent/cvss.py (see that file for sources). Used by Stack Watch to rate
// advisories that aren't in Patchline's library. test/cvss-parity.mjs checks it against the Python version on
// every CVSS 4.0 base vector and every CVSS 3.x base vector.
import V4 from "./cvss4_lookup.json";

export function severity(score) {
  if (score === null || score === undefined || Number.isNaN(score)) return "UNKNOWN";
  if (score === 0) return "NONE";
  if (score < 4) return "LOW";
  if (score < 7) return "MODERATE";
  if (score < 9) return "HIGH";
  return "CRITICAL";
}

function parse(vector) {
  if (typeof vector !== "string" || vector.length > 400) return null;
  const parts = vector.trim().split("/");
  const head = parts[0];
  if (!["CVSS:3.0", "CVSS:3.1", "CVSS:4.0"].includes(head)) return null;
  const m = Object.create(null);
  for (const p of parts.slice(1)) {
    const i = p.indexOf(":");
    if (i < 0) return null;
    const k = p.slice(0, i), v = p.slice(i + 1);
    if (k in m) return null;
    m[k] = v;
  }
  return [head.slice(5), m];
}

export function baseScore(vector) {
  const p = parse(vector);
  if (!p) return null;
  try {
    const s = p[0].startsWith("3") ? score3(p[1]) : score4(p[1]);
    return Number.isFinite(s) ? s : null;
  } catch (_) { return null; }
}

const W3 = { AV: { N: 0.85, A: 0.62, L: 0.55, P: 0.2 }, AC: { L: 0.77, H: 0.44 }, UI: { N: 0.85, R: 0.62 }, C: { H: 0.56, L: 0.22, N: 0 } };
const req = (o, k) => { if (!(k in o)) throw new Error(k); return o[k]; };

function roundup(x) {
  const i = Math.round(x * 100000);
  if (i % 10000 === 0) return i / 100000;
  return (Math.floor(i / 10000) + 1) / 10;
}

function score3(m) {
  const changed = req({ U: false, C: true }, m.S);
  const pr = req({ N: 0.85, L: changed ? 0.68 : 0.62, H: changed ? 0.5 : 0.27 }, m.PR);
  const [c, i, a] = ["C", "I", "A"].map((k) => req(W3.C, m[k]));
  const iss = 1 - (1 - c) * (1 - i) * (1 - a);
  const impact = changed ? 7.52 * (iss - 0.029) - 3.25 * Math.pow(iss - 0.02, 15) : 6.42 * iss;
  const exploit = 8.22 * req(W3.AV, m.AV) * req(W3.AC, m.AC) * pr * req(W3.UI, m.UI);
  if (impact <= 0) return 0;
  return changed ? roundup(Math.min(1.08 * (impact + exploit), 10)) : roundup(Math.min(impact + exploit, 10));
}

const LV = {
  AV: { N: 0, A: 0.1, L: 0.2, P: 0.3 }, PR: { N: 0, L: 0.1, H: 0.2 }, UI: { N: 0, P: 0.1, A: 0.2 }, AC: { L: 0, H: 0.1 }, AT: { N: 0, P: 0.1 },
  VC: { H: 0, L: 0.1, N: 0.2 }, VI: { H: 0, L: 0.1, N: 0.2 }, VA: { H: 0, L: 0.1, N: 0.2 },
  SC: { H: 0.1, L: 0.2, N: 0.3 }, SI: { S: 0, H: 0.1, L: 0.2, N: 0.3 }, SA: { S: 0, H: 0.1, L: 0.2, N: 0.3 },
  CR: { H: 0, M: 0.1, L: 0.2 }, IR: { H: 0, M: 0.1, L: 0.2 }, AR: { H: 0, M: 0.1, L: 0.2 },
};
const ALLOWED4 = { AV: "NALP", AC: "LH", AT: "NP", PR: "NLH", UI: "NPA", VC: "HLN", VI: "HLN", VA: "HLN", SC: "HLN", SI: "HLN", SA: "HLN" };

function m4(m, k) {
  const v = m[k] ?? "X";
  if (k === "E" && v === "X") return "A";
  if ((k === "CR" || k === "IR" || k === "AR") && v === "X") return "H";
  const mv = m["M" + k] ?? "X";
  return mv !== "X" ? mv : v;
}

function score4(m) {
  for (const k of Object.keys(ALLOWED4)) if (!m[k] || m[k].length !== 1 || !ALLOWED4[k].includes(m[k])) throw new Error(k);
  const g = (k) => m4(m, k);
  if (["VC", "VI", "VA", "SC", "SI", "SA"].every((k) => g(k) === "N")) return 0;
  const av = g("AV"), pr = g("PR"), ui = g("UI");
  const e1 = av === "N" && pr === "N" && ui === "N" ? 0 : (av === "N" || pr === "N" || ui === "N") && av !== "P" ? 1 : 2;
  const e2 = g("AC") === "L" && g("AT") === "N" ? 0 : 1;
  const vc = g("VC"), vi = g("VI"), va = g("VA");
  const e3 = vc === "H" && vi === "H" ? 0 : [vc, vi, va].includes("H") ? 1 : 2;
  const e4 = g("SI") === "S" || g("SA") === "S" ? 0 : [g("SC"), g("SI"), g("SA")].includes("H") ? 1 : 2;
  const e5 = req({ A: 0, P: 1, U: 2 }, g("E"));
  const e6 = (g("CR") === "H" && vc === "H") || (g("IR") === "H" && vi === "H") || (g("AR") === "H" && va === "H") ? 0 : 1;
  const mv = [e1, e2, e3, e4, e5, e6];
  const look = V4.lookup;
  let value = look[mv.join("")];
  const lower = (...d) => { const k = mv.map((x, i) => x + d[i]).join(""); return k in look ? look[k] : null; };
  const sEq1 = lower(1, 0, 0, 0, 0, 0), sEq2 = lower(0, 1, 0, 0, 0, 0);
  let sEq36;
  if (e3 === 0 && e6 === 0) { const l = lower(0, 0, 0, 0, 0, 1), r = lower(0, 0, 1, 0, 0, 0); sEq36 = l !== null && r !== null ? Math.max(l, r) : null; }
  else if (e3 === 1 && e6 === 0) sEq36 = lower(0, 0, 0, 0, 0, 1);
  else if (e6 === 1 && (e3 === 0 || e3 === 1)) sEq36 = lower(0, 0, 1, 0, 0, 0);
  else sEq36 = lower(0, 0, 1, 0, 0, 1);
  const sEq4 = lower(0, 0, 0, 1, 0, 0), sEq5 = lower(0, 0, 0, 0, 1, 0);
  const mc = V4.max_composed;
  const maxes = [];
  for (const a of mc.eq1[e1]) for (const b of mc.eq2[e2]) for (const c of mc.eq3[e3][e6]) for (const d of mc.eq4[e4]) for (const e of mc.eq5[e5]) maxes.push(a + b + c + d + e);
  let dist = {};
  for (const mx of maxes) {
    const mxm = Object.fromEntries(mx.replace(/\/$/, "").split("/").map((x) => x.split(":")));
    dist = Object.fromEntries(Object.keys(LV).map((k) => [k, LV[k][g(k)] - LV[k][mxm[k]]]));
    if (Object.values(dist).every((d) => d >= 0)) break;
  }
  const cur = { 1: dist.AV + dist.PR + dist.UI, 2: dist.AC + dist.AT, 36: dist.VC + dist.VI + dist.VA + dist.CR + dist.IR + dist.AR, 4: dist.SC + dist.SI + dist.SA };
  const ms = V4.max_severity;
  const maxSev = { 1: ms.eq1[e1] * 0.1, 2: ms.eq2[e2] * 0.1, 36: ms.eq3eq6[e3][e6] * 0.1, 4: ms.eq4[e4] * 0.1 };
  let n = 0, total = 0;
  for (const [eq, nxt] of [[1, sEq1], [2, sEq2], [36, sEq36], [4, sEq4]]) {
    if (nxt !== null && value - nxt >= 0) { n++; total += (value - nxt) * (cur[eq] / maxSev[eq]); }
  }
  if (sEq5 !== null && value - sEq5 >= 0) n++;
  value = Math.min(10, Math.max(0, value - (n ? total / n : 0)));
  // round half up to one decimal, like Python's Decimal(value + 1e-6).quantize(0.1, ROUND_HALF_UP)
  return Math.floor((value + 1e-6) * 10 + 0.5 + 1e-9) / 10;
}
