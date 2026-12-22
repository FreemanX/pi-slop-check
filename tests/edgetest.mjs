import { isolateHome, scratchDir, SCRATCH } from "./_env.mjs";
import { mod } from "./_env.mjs";
import { existsSync, mkdirSync, chmodSync, readFileSync, rmSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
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

// 6. topEroded/topFiles under a symlinked cwd: paths stay relative (no "..")
{
  const real = scratchDir("edge-real-");
  writeFileSync(`${real}/a.py`, "def add(a, b):\n    return a + b\n");
  const link = `${scratchDir("edge-linkp-")}/link`;
  symlinkSync(real, link);
  const r = await mod.measure({ cwd: link, mode: "path", path: link });
  const eroded = r.report.top_eroded.map((f) => f.file);
  const files = r.report.top_files.map((f) => f.file);
  ok("topEroded symlink cwd stays relative", eroded.length > 0 && eroded.every((f) => !f.startsWith("..")), JSON.stringify(eroded));
  ok("topFiles symlink cwd stays relative", files.every((f) => !f.startsWith("..")), JSON.stringify(files));
}

// 7. empty or whitespace-only scope values are rejected, never silently cwd
{
  const cases = [["target empty", { target: "" }], ["target whitespace", { target: "   " }],
    ["path empty", { path: "" }], ["commit empty", { commit: "" }], ["file empty", { files: [""] }]];
  for (const [name, params] of cases) {
    try { mod.toolScope(params, SCRATCH); ok(`reject ${name}`, false, "no throw"); }
    catch (e) { ok(`reject ${name}`, /nothing to measure|empty/.test(e.message), e.message.slice(0, 80)); }
  }
  try { mod.parseCommandArgs('""', SCRATCH); ok("reject /slop empty quote", false, "no throw"); }
  catch (e) { ok("reject /slop empty quote", /nothing to measure|empty/.test(e.message), e.message.slice(0, 80)); }
}

// 8. uppercase .PY reaches ast-grep: a stub ast-grep records the hit the fixed
// filter passes through (real ast-grep ignores unknown extensions itself).
{
  const d = scratchDir("edge-upperext-");
  writeFileSync(`${d}/Upper.PY`, "def f(x):\n    return x\n");
  const bin = scratchDir("edge-bin-");
  const hit = JSON.stringify({ file: `${d}/Upper.PY`, ruleId: "stub-rule", severity: "warning",
    range: { start: { line: 0 }, end: { line: 0 } } });
  writeFileSync(`${bin}/ast-grep`, `#!/bin/sh\necho '${hit}'\n`);
  chmodSync(`${bin}/ast-grep`, 0o755);
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`;
  let r = null, err = null;
  try { r = await mod.measure({ cwd: d, mode: "path", path: d }); } catch (e) { err = e; }
  process.env.PATH = oldPath;
  ok("uppercase .PY reaches ast-grep (hit counted)", !err && r.report.ast_grep_flagged_loc > 0,
    err ? String(err).slice(0, 140) : JSON.stringify(r.report.ast_grep_flagged_loc));
}

// 9. single-file mode: "path" + mutate derives the directory, so the overlay is
// built (not ENOTDIR) and the mutation line is produced.
{
  const d = scratchDir("edge-mutfile-");
  writeFileSync(`${d}/m.py`, "def h(a):\n    return a > 1 and a > 2\n");
  const r = await mod.measure({ cwd: d, mode: "path", path: `${d}/m.py`, mutate: true, testCommand: "true" });
  ok("single-file path + mutate succeeds",
    r.report.files_scanned === 1 && r.report.reference.lines.some((l) => l.id === "mut"),
    JSON.stringify(r.report.files_scanned));
}

// 10. BRDA-only coverage with every site run must not emit a spurious
// "0 uncovered sites" mutation candidate.
{
  const d = scratchDir("edge-brda-");
  writeFileSync(`${d}/risky.py`, "def risky(a, b):\n    return a > b\n");
  writeFileSync(`${d}/risky.lcov`, "TN:brda\nSF:risky.py\nDA:2,1\nBRDA:2,0,0,1\nBRDA:2,0,1,-\nend_of_record\n");
  const r = await mod.measure({ cwd: d, mode: "files", files: [`${d}/risky.py`], coverage: [`${d}/risky.lcov`],
    mutate: true, testCommand: "true" });
  const unc = r.report.reference.candidates.filter((c) => c.kind === "uncovered");
  ok("BRDA + 0 uncovered sites: no spurious row", unc.length === 0,
    JSON.stringify(unc.map((c) => c.computed)));
}

// 11. same-second report names collide: jsonReportPath inserts a counter.
{
  const rep = { scope: { mode: "path", target: "/tmp/edge-collide" }, top_files: [] };
  const now = new Date();
  const p1 = mod.jsonReportPath(rep, now);
  mkdirSync(dirname(p1), { recursive: true });
  writeFileSync(p1, "{}");
  const p2 = mod.jsonReportPath(rep, now);
  ok("same-second jsonReportPath collision is distinct", p1 !== p2 && basename(p1) !== basename(p2),
    `${basename(p1)} vs ${basename(p2)}`);
  ok("collision inserts a counter before the timestamp", /-\d+-\d{4}-\d{2}-\d{2}_/.test(basename(p2)), basename(p2));
  rmSync(p1, { force: true }); rmSync(p2, { force: true });
}

// 12. writeJsonReport writes to an explicit custom path (creating its parent).
{
  const custom = join(scratchDir("edge-json-"), "nested", "out.json");
  const got = mod.writeJsonReport({ scope: { mode: "path" } }, custom);
  ok("writeJsonReport custom path", got === custom && existsSync(custom) &&
    JSON.parse(readFileSync(custom, "utf8")).scope.mode === "path", got);
}

// 13. target/ is excluded by default.
{
  const d = scratchDir("edge-target-");
  mkdirSync(`${d}/target`, { recursive: true });
  writeFileSync(`${d}/main.py`, "def main():\n    return 1\n");
  writeFileSync(`${d}/target/gen.py`, "def gen():\n    return 2\n");
  const r = await mod.measure({ cwd: d, mode: "path", path: d });
  ok("target/ excluded by default",
    r.report.files_scanned === 1 && r.report.files.every((f) => !f.file.startsWith("target/")),
    JSON.stringify(r.report.files.map((f) => f.file)));
}

// 14. a Python syntax error is surfaced in report.warnings (not silently lost).
{
  const d = scratchDir("edge-syntax-");
  writeFileSync(`${d}/bad.py`, "def broken(:\n");
  writeFileSync(`${d}/ok.py`, "def fine():\n    return 1\n");
  const r = await mod.measure({ cwd: d, mode: "path", path: d });
  ok("python syntax error surfaced in warnings",
    (r.report.warnings ?? []).some((w) => /could not be analyzed/.test(w) && /bad\.py/.test(w)),
    JSON.stringify(r.report.warnings));
}

// 15. quoteArg/splitArgs round-trip a command holding both quote kinds.
{
  const d = scratchDir("edge-quote-");
  writeFileSync(`${d}/q.py`, "def h(a):\n    return a > 1 and a > 2\n");
  const tc = `python3 -c "print('hi')"`;
  const r = await mod.measure({ cwd: d, mode: "files", files: [`${d}/q.py`], mutate: true, testCommand: tc });
  const rm = r.report.reference.remeasure;
  const back = mod.parseCommandArgs(rm.command.replace(/^\/slop /, ""), d);
  ok("quoteArg/splitArgs round-trip both quotes", back.testCommand === tc,
    JSON.stringify([rm.command, back.testCommand]));
  ok("splitArgs unescapes a double-quoted backslash escape",
    JSON.stringify(mod.splitArgs(`"a'b\\"c"`)) === JSON.stringify([`a'b"c`]),
    JSON.stringify(mod.splitArgs(`"a'b\\"c"`)));
}

// 16. loadRuleData unescapes quotes inside a double-quoted YAML message.
{
  const d = scratchDir("edge-rules-");
  writeFileSync(`${d}/r.yaml`, 'id: escaped-msg\nseverity: warning\nmessage: "say \\"hi\\" now"\n');
  const data = mod.loadRuleData(d);
  ok("loadRuleData unescapes quoted message", data.messages.get("escaped-msg") === 'say "hi" now',
    JSON.stringify(data.messages.get("escaped-msg")));
}

// 17. a commit-ish starting with '-' is rejected (option injection).
{
  try { mod.classifyTarget("-deadbeef", SCRATCH); ok("classifyTarget rejects -commit", false, "no throw"); }
  catch (e) { ok("classifyTarget rejects -commit", /don't know what|nothing to measure/.test(e.message), e.message.slice(0, 80)); }
  try { await mod.measure({ cwd: SCRATCH, mode: "commit", commit: "-deadbeef" }); ok("commit -rejected", false, "no throw"); }
  catch (e) { ok("commit -rejected", /must not start with/.test(e.message), String(e.message).slice(0, 100)); }
}

// 18. askTarget quotes a spaced directory once, not twice.
{
  ok("targetArg quotes a spaced directory", mod.targetArg("A directory", "my dir") === '"my dir"',
    mod.targetArg("A directory", "my dir"));
  ok("targetArg keeps an already-quoted directory", mod.targetArg("A directory", '"my dir"') === '"my dir"',
    mod.targetArg("A directory", '"my dir"'));
  ok("targetArg keeps an already single-quoted directory", mod.targetArg("A directory", "'my dir'") === "'my dir'",
    mod.targetArg("A directory", "'my dir'"));
  ok("targetArg leaves other labels alone", mod.targetArg("A commit", "abc 123") === "abc 123",
    mod.targetArg("A commit", "abc 123"));
}

// 19. >200 JS files go through --files-json in analyze_generic.bundle.mjs.
{
  const d = scratchDir("edge-jsjson-");
  for (let i = 0; i < 201; i++)
    writeFileSync(`${d}/m_${i}.js`, `export function f_${i}(x) { return x + ${i}; }\n`);
  const r = await mod.measure({ cwd: d, mode: "path", path: d, topN: 3 });
  ok(">200 JS files measured via --files-json", r.report.files_scanned === 201 && r.report.total_functions === 201,
    JSON.stringify([r.report.files_scanned, r.report.total_functions]));
}
console.log(`\n--- ${pass} pass, ${fail} fail ---`);
if (fail) process.exit(1);
