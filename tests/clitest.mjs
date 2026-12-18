import { FIX, NOREPO, isolateHome, scratchDir } from "./_env.mjs";
import { mod } from "./_env.mjs";
import { existsSync, readFileSync, rmSync, readdirSync } from "node:fs";
const HOME = isolateHome(); // reports go to a scratch $HOME/slop-reports
let pass = 0, fail = 0;
const ok = (n, c, x = "") => { c ? pass++ : fail++; console.log(c ? "PASS" : "FAIL", n, c ? "" : x); };

// ---------- 1. flag parsing ----------
const P = (a, cwd = NOREPO) => mod.parseCommandArgs(a, cwd);
ok("default topN=5", P("").topN === 5, JSON.stringify(P("").topN));
ok("--top-n 3", P("--top-n 3").topN === 3);
ok("--top-n bad rejected", (() => { try { P("--top-n 0"); return false; } catch { return true; } })());
ok("--top-n missing rejected", (() => { try { P("--top-n"); return false; } catch { return true; } })());
ok("--to-file bare", P("--to-file").toFile === true);
ok("--to-file path", P("--to-file /abs/x.md").toFile === "/abs/x.md");
ok("default report named after the scope label", mod.defaultReportPath({ scope: { mode: "path", target: ".../lib/hash" }, top_files: [{ file: "lib/hash/a.h" }] }).includes("/slop-lib-hash-"));
ok("--to-file commit hash keeps the commit as target", (() => { const o = P("--to-file 1b6c9b14"); return o.mode === "commit" && o.commit === "1b6c9b14" && o.toFile === true; })());
ok("--to-file report.md commit hash", (() => { const o = P("--to-file out/report.MD 1b6c9b14"); return o.commit === "1b6c9b14" && o.toFile === "out/report.MD"; })());
ok("--to-file directory keeps the directory as target", (() => { const o = P(`--to-file ${FIX}`); return o.mode === "path" && o.path === FIX && o.toFile === true; })());
ok("--include-tests", P("--include-tests").includeTests === true);
for (const flag of ["--bogus-flag", "--no-such-option"]) {
  ok(`unsupported ${flag}`, (() => { try { P(flag); return false; } catch (e) { return /unknown option|unsupported/.test(e.message); } })());
}
ok("unsupported id rejected naming supported targets", (() => { try { P("not-a-target"); return false; } catch (e) { return /don't know what/.test(e.message) && /commit hash/.test(e.message) && /directory/.test(e.message) && /files/.test(e.message); } })());
ok("--coverage default empty", JSON.stringify(P("").coverage) === "[]", JSON.stringify(P("").coverage));
ok("--coverage one", JSON.stringify(P("--coverage cov.lcov").coverage) === JSON.stringify(["cov.lcov"]));
ok("--coverage repeatable", JSON.stringify(P("--coverage a.lcov --coverage b.lcov").coverage) === JSON.stringify(["a.lcov", "b.lcov"]));
ok("--coverage missing rejected", (() => { try { P("--coverage"); return false; } catch (e) { return /--coverage needs/.test(e.message); } })());
ok("--coverage keeps a following target", (() => { const o = P(`--coverage cov.lcov ${FIX}`); return o.mode === "path" && JSON.stringify(o.coverage) === JSON.stringify(["cov.lcov"]); })());
ok("--mutate defaults", (() => { const o = P(""); return o.mutate === false && o.testCommand === undefined && o.timeoutFactor === 10 && o.maxWorkers === 1 && o.lines === undefined; })());
ok("--mutate forms", (() => { const o = P("--mutate --test-command CMD --mutate-timeout-factor 3 --mutate-max-workers 2 --mutate-lines 1,2"); return o.mutate === true && o.testCommand === "CMD" && o.timeoutFactor === 3 && o.maxWorkers === 2 && JSON.stringify(o.lines) === "[1,2]"; })());
for (const [args, re] of [["--test-command", /--test-command needs/], ["--mutate-timeout-factor", /--mutate-timeout-factor needs/],
    ["--mutate-timeout-factor 0", /positive integer/], ["--mutate-timeout-factor x", /positive integer/],
    ["1b6c9b14 --mutate-timeout-factor 0", /positive integer/], ["--mutate-max-workers 0", /positive integer/],
    ["--mutate-max-workers 2.5", /positive integer/], ["--mutate-lines", /--mutate-lines needs/],
    ["--mutate-lines 1,x", /positive integers/], ["--mutate-lines 0", /positive integers/], ["--mutate-lines 1,", /positive integers/]]) {
  ok(`reject ${args}`, (() => { try { P(args); return false; } catch (e) { return re.test(e.message); } })());
}
ok("target still auto-classified", (() => { const o = P(FIX + ""); return o.mode === "path" && o.path === FIX + ""; })());

// ---------- 2. topN in reports ----------
const r3 = (await mod.measure({ cwd: NOREPO, mode: "path", path: FIX + "", topN: 3, includeTests: true })).report;
ok("top_files length = topN", r3.top_files.length === 3, JSON.stringify(r3.top_files.length));
ok("top_eroded length <= topN", r3.top_eroded.length <= 3, JSON.stringify(r3.top_eroded.length));
ok("top_n echoed", r3.top_n === 3);
const rDef = (await mod.measure({ cwd: NOREPO, mode: "path", path: FIX + "", includeTests: true })).report;
ok("default topN=5 in report", rDef.top_n === 5 && rDef.top_files.length === 5, JSON.stringify([rDef.top_n, rDef.top_files.length]));
ok("top_files have per-file scores", rDef.top_files.every(f => "verbosity" in f && "erosion" in f && "flagged_loc" in f));
ok("top_files sorted by score", rDef.top_files.every((f, i, a) => i === 0 || a[i-1].score >= f.score));

// ---------- 3. markdown ----------
const md = mod.markdownReport(rDef, NOREPO, new Date("2026-01-02T03:04:05Z"));
ok("md has verdict heading", /^# Code quality report — verdict: (GOOD|WATCH|BAD)/.test(md), md.split("\n")[0]);
ok("md has scores table", md.includes("| verbosity |") && md.includes("| erosion |"));
ok("md has top files", md.includes("## Top 5 slop files"));
ok("md has functions", md.includes("## Top 5 eroded functions"));
const p1 = mod.defaultReportPath(rDef, new Date("2026-01-02T03:04:05Z"));
ok("default path under $HOME/slop-reports", p1.startsWith(HOME + "/slop-reports/") && p1.endsWith(".md"), p1);
ok("default path identifiable", /slop-.+-2026-01-02_03-04-05\.md$/.test(p1), p1);

// ---------- 3b. install dir with a space / non-ASCII name: the runtime files are found ----------
{
  const { pathToFileURL } = await import("node:url");
  const dir = "/opt/my pi/\u00fc";
  const got = typeof mod.moduleDir === "function" ? mod.moduleDir(pathToFileURL(`${dir}/index.ts`).href) : "(no moduleDir)";
  ok("moduleDir decodes %-escapes (not URL.pathname)", got === dir, got);
}

// ---------- 4. writeReport ----------
const reportsDir = `${scratchDir("slopreports-")}/sub`; // writeReport creates the missing parent
const w1 = mod.writeReport(rDef, NOREPO, `${reportsDir}/custom.md`);
ok("writeReport explicit path", w1 === `${reportsDir}/custom.md` && existsSync(w1), w1);
ok("written content matches", readFileSync(w1, "utf8").includes("# Code quality report"));
const w2 = mod.writeReport(rDef, NOREPO, true);
ok("writeReport default path", existsSync(w2) && w2.startsWith(HOME + "/slop-reports/"), w2);
rmSync(w2, { force: true });

// --- status line must name what was evaluated, not just the scores ---
{
  const cases = [
    [{ cwd: FIX, mode: "files", files: [FIX + "/god.py"] }, /^SLOP \w+ \[god\.py\]/],
    [{ cwd: FIX, mode: "files", files: [FIX + "/god.py", FIX + "/clones.py"] }, /\[god\.py \+1 more\]/],
    [{ cwd: NOREPO, mode: "path", path: FIX, includeTests: true }, /\[.*fixtures\]/],
  ];
  for (const [opts, re] of cases) {
    const { report } = await mod.measure(opts);
    const line = mod.verdictLine(report);
    ok("status line names scope " + re, re.test(line), line.slice(0, 70));
  }
  const scoped = (await mod.measure({ cwd: NOREPO, mode: "path", path: FIX, includeTests: true })).report;
  ok("scope.target recorded", typeof scoped.scope.target === "string" && scoped.scope.target.length > 0, JSON.stringify(scoped.scope));
}

// --- reference block honors --top-n; markdown carries ## Reference lines ---
{
  const cov = FIX + "/coverage/small.lcov";
  const files = [FIX + "/god.py", FIX + "/clones.py"];
  const full = (await mod.measure({ cwd: FIX, mode: "files", files, coverage: [cov] })).report;
  const one = (await mod.measure({ cwd: FIX, mode: "files", files, coverage: [cov], topN: 1 })).report;
  const rows = (r) => mod.referenceBlock(r).split("\n").filter((l) => /^  \S/.test(l) && !/and \d+ more/.test(l)).length;
  ok("reference lines list crap then dup", JSON.stringify(full.reference.lines.map((l) => l.id)) === JSON.stringify(["crap", "dup", "mut"]));
  ok("reference text shows all above within topN", rows(full) === 3, mod.referenceBlock(full));
  ok("reference text capped at topN 1", rows(one) === 1 && /and 2 more/.test(mod.referenceBlock(one)), mod.referenceBlock(one));
  ok("details.reference never truncated", full.reference.candidates.length === 3 && one.reference.candidates.length === 3);
  const md = mod.markdownReport(full, FIX);
  ok("markdown has ## Reference lines after ## Results",
    md.includes("## Reference lines") && md.indexOf("## Reference lines") > md.indexOf("## Results"));
  const md1 = mod.markdownReport(one, FIX);
  const refSection = md1.split("## Reference lines")[1].split("\n## ")[0];
  ok("markdown candidates capped at topN", (refSection.match(/^### `/gm) || []).length === 1 && /top 1 of 3/.test(refSection));
}
console.log(`\n--- ${pass} pass, ${fail} fail ---`);
if (fail) process.exit(1);
