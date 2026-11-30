// Checks site/src/cvss.js against agent/cvss.py on every CVSS 4.0 and 3.x base vector. Run from site/: node test/cvss-parity.mjs
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const here = dirname(fileURLToPath(import.meta.url));
// load cvss.js with its JSON import resolved by hand (plain node has no JSON module default import without assertions)
const src = readFileSync(join(here, "../src/cvss.js"), "utf8").replace('import V4 from "./cvss4_lookup.json";', `const V4 = ${readFileSync(join(here, "../src/cvss4_lookup.json"), "utf8")};`);
const mod = await import("data:text/javascript;base64," + Buffer.from(src).toString("base64"));
const product = (...a) => a.reduce((acc, xs) => acc.flatMap((p) => [...xs].map((x) => [...p, x])), [[]]);
const v4keys = ["AV", "AC", "AT", "PR", "UI", "VC", "VI", "VA", "SC", "SI", "SA"];
const v4 = product("NALP", "LH", "NP", "NLH", "NPA", "HLN", "HLN", "HLN", "HLN", "HLN", "HLN").map((c) => "CVSS:4.0/" + c.map((x, i) => `${v4keys[i]}:${x}`).join("/"));
const v3keys = ["AV", "AC", "PR", "UI", "S", "C", "I", "A"];
const v3 = ["3.0", "3.1"].flatMap((ver) => product("NALP", "LH", "NLH", "NR", "UC", "HLN", "HLN", "HLN").map((c) => `CVSS:${ver}/` + c.map((x, i) => `${v3keys[i]}:${x}`).join("/")));
const all = [...v4, ...v3, "CVSS:4.0/AV:N/AC:L/AT:N/PR:L/UI:N/VC:N/VI:N/VA:H/SC:N/SI:N/SA:N/E:X/CR:X/IR:X/AR:X/MAV:X", "CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N/E:U", "CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N/E:P/CR:L/MSI:S", "garbage", "CVSS:3.1/AV:N"];
const py = execFileSync("python3", ["-c", "import sys,json;sys.path.insert(0,sys.argv[1]);from cvss import base_score;print(json.dumps([base_score(v) for v in json.load(sys.stdin)]))", join(here, "../../agent")], { input: JSON.stringify(all), maxBuffer: 1 << 26 }).toString();
const want = JSON.parse(py);
let bad = 0;
all.forEach((v, i) => { const got = mod.baseScore(v); if (got !== want[i]) { if (bad < 5) console.log("DIFF", v, got, want[i]); bad++; } });
console.log(`${all.length} vectors, ${bad} differences`);
process.exit(bad ? 1 : 0);
