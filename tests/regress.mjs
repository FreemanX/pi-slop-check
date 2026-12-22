import { EXT, FIX, PKG, NOREPO } from "./_env.mjs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { mod } from "./_env.mjs";
const { measure, verdictWord } = mod;
const expect = [];
// Fixture expectations
const cases = [
  [FIX + "/clones.py", (r) => r.clone_loc > 0 || "no clones"],
  [FIX + "/god.py", (r) => (r.erosion === 1 && r.high_cc_functions === 1) || "erosion wrong"],
  [FIX + "/wrap.py", (r) => (r.structural_rule_findings === 1) || "wrapper wrong"],
  [FIX + "/dir.py", (r) => (r.verbosity === 0) || "directives wrong"],
  [FIX + "/ui.js", (r) => (r.total_functions === 2) || "js funcs wrong"],
];
for (const [f, check] of cases) {
  const { report } = await measure({ cwd: FIX + "", mode: "files", files: [f] });
  const res = check(report);
  console.log(res === true ? "PASS" : "FAIL", f, res === true ? "" : res);
  expect.push(res === true);
}
// baseline on self
const { report } = await measure({ cwd: NOREPO, mode: "path", path: PKG });
console.log("SELF:", JSON.stringify({ v: +report.verbosity.toFixed(3), e: +report.erosion.toFixed(3),
  cog: +report.cog_erosion.toFixed(3), files: report.files_scanned, loc: report.total_loc,
  funcs: report.total_functions, high: report.high_cc_functions, mass: report.total_mass, highMass: report.high_cc_mass }));
console.log("TOP:", report.top_eroded.map(f => `${f.file.split("/").pop()} ${f.name}:${f.line} cc${f.cc} m${f.mass}`).join(" | "));
// package hygiene: only shell scripts may carry the executable bit
{
  const { readdirSync, statSync } = await import("node:fs");
  const { join, relative } = await import("node:path");
  const root = PKG;
  const bad = [];
  const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) {
    const f = join(d, e.name);
    if (e.isDirectory()) { if (!["node_modules", "fixtures", ".git"].includes(e.name)) walk(f); continue; }
    if ((statSync(f).mode & 0o111) && !f.endsWith(".sh")) bad.push(relative(root, f));
  } };
  walk(root);
  console.log(bad.length ? "FAIL" : "PASS", "only shell scripts are executable", bad.join(", "));
  expect.push(bad.length === 0);
}
// Self-check: the extension must score GOOD on itself
const self = verdictWord(report);
console.log(self === "GOOD" ? "PASS" : "FAIL", "self-score is GOOD", self === "GOOD" ? "" : self);
expect.push(self === "GOOD");
// Without --coverage the self-measurement carries a crap na line and no crap candidates
const refLine = report.reference && report.reference.lines && report.reference.lines[0];
const refOk = refLine && refLine.id === "crap" && refLine.status === "na" &&
  refLine.checked === 0 && refLine.above === 0 &&
  report.reference.candidates.filter((c) => c.metric === "crap").length === 0;
console.log(refOk ? "PASS" : "FAIL", "self reference is crap na", refOk ? "" : JSON.stringify(refLine));
expect.push(refOk === true);
// The self-measurement lists a computed dup line, deterministically.
// Pinned: analyze.py is the only measured Python file in the package;
// the unit count is cross-checked in-run against the analyzer's own
// dup_units over analyze.py. The count is 83 (82 before _read_files_json,
// 81 before _real_match).
// If pi-slop-check's own Python grows near-duplicates, update these numbers
// deliberately; do not change pi-slop-check's code only to dodge them.
const dupLine = report.reference && report.reference.lines && report.reference.lines[1];
const analyzerDupUnits = JSON.parse(execFileSync("python3", ["-W", "ignore",
  join(EXT, "analyze.py"), join(EXT, "analyze.py")], { encoding: "utf8" })).dup_units;
const dupOk = dupLine && dupLine.id === "dup" && dupLine.status === "within" &&
  dupLine.checked === 83 && analyzerDupUnits === 83 && dupLine.above === 0 && report.reference.candidates
    .filter((c) => c.metric === "similarity").length === 0;
console.log(dupOk ? "PASS" : "FAIL", "self reference lists dup line", dupOk ? "" : JSON.stringify(dupLine));
expect.push(dupOk === true);
const again = (await measure({ cwd: NOREPO, mode: "path", path: PKG })).report;
const detOk = JSON.stringify(again.reference) === JSON.stringify(report.reference);
console.log(detOk ? "PASS" : "FAIL", "self reference deterministic", detOk ? "" : "differs");
expect.push(detOk === true);
if (!expect.every(Boolean)) process.exit(1);
