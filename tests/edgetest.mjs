import { isolateHome, scratchDir } from "./_env.mjs";
import { mod } from "./_env.mjs";
import { existsSync, mkdirSync, rmSync, readdirSync, writeFileSync } from "node:fs";
const HOME = isolateHome(); // reports go to a scratch $HOME/slop-reports
let pass = 0, fail = 0;
const ok = (n, c, x = "") => { c ? pass++ : fail++; console.log(c ? "PASS" : "FAIL", n, c ? "" : x); };
// 1. clean code -> empty top_files, md renders
const C1 = scratchDir("clean1-");
const OUT = scratchDir("out-");
writeFileSync(`${C1}/a.py`, "def add(a, b):\n    return a + b\n");
const clean = (await mod.measure({ cwd: C1, mode: "path", path: C1 })).report;
ok("clean scope GOOD", mod.verdictWord(clean) === "GOOD", mod.verdictLine(clean));
ok("clean file explains why it is good", clean.top_files.length === 1 && clean.top_files[0].verdict === "good"
   && /clean: no flagged lines/.test(clean.top_files[0].reasons[0]), JSON.stringify(clean.top_files));
const cleanMd = mod.markdownReport(clean, C1);
ok("md explains the clean file", /### \u2705 `a.py` \u2014 GOOD/.test(cleanMd) && /clean: no flagged lines/.test(cleanMd), cleanMd.slice(-200));
// 2. topN > available
const big = (await mod.measure({ cwd: C1, mode: "path", path: C1, topN: 99 })).report;
ok("topN > available is safe", big.top_files.length === 1 && big.top_eroded.length === 1, JSON.stringify([big.top_files.length, big.top_eroded.length]));
// 3. --to-file pointing at a directory
try { mod.writeReport(clean, OUT, C1); ok("to-file dir rejected", false, "no throw"); }
catch (e) { ok("to-file dir rejected", /EISDIR|illegal operation|directory/i.test(e.message), e.message.slice(0, 60)); }
// 4. --to-file with ~
const home = mod.writeReport(clean, OUT, "~/slop-reports/tilde-test.md");
ok("to-file expands ~", home === HOME + "/slop-reports/tilde-test.md" && existsSync(home), home);

// 5. stale-temp sweep: reclaims dead sessions' dirs, never touches live ones
{
  const { spawnSync } = await import("node:child_process");
  const deadPid = spawnSync("true").pid;          // exited immediately: guaranteed dead
  const sb = scratchDir("slop-sweep-sandbox-");
  mkdirSync(`${sb}/pi-slop-commit-${deadPid}-1-0/pkg`, { recursive: true });
  writeFileSync(`${sb}/pi-slop-rules-${deadPid}-1-0.yaml`, "x");
  mkdirSync(`${sb}/pi-slop-commit-${process.pid}-1-0`, { recursive: true });   // live: must survive
  mkdirSync(`${sb}/unrelated-dir`, { recursive: true });                      // not ours: must survive
  const removed = mod.sweepStaleTemp(sb).sort();
  const left = readdirSync(sb).sort();
  ok("sweep removes dead-pid dirs+files", removed.length === 2 && removed.every(n => n.includes(String(deadPid))), JSON.stringify(removed));
  ok("sweep keeps live-pid + unrelated", left.length === 2 && left.includes(`pi-slop-commit-${process.pid}-1-0`) && left.includes("unrelated-dir"), JSON.stringify(left));
  rmSync(sb, { recursive: true, force: true });
}
console.log(`\n--- ${pass} pass, ${fail} fail ---`);
if (fail) process.exit(1);
