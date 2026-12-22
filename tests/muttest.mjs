// Opt-in mutation mode: sites, overlay, baseline, run/kill, report.
//
// Fixture project tests/fixtures/mut/tests (hand-derived site inventory):
//   calc.py classify (1-4): gt-ge@2, zero-one@2 (`n > 1` passes every check:
//     SURVIVOR, untested boundary), one-zero@3, zero-one@4.
//   combine (7-8): and-or@8. total (11-15): zero-one@12, add-sub@14.
//   clamp (18-21): gt-ge@19 (SURVIVOR: boundary 100 untested).
//   ident (24-25): add-sub@25 (SURVIVOR: a-0 == a+0, equivalent),
//     zero-one@25 (killed). countdown (28-31): gt-ge@29 and zero-one@29
//     (both killed outright), sub-add@30 and one-zero@30 (infinite loops,
//     timeout-killed). Without coverage all 14 sites run: 11 killed
//     (2 by timeout), 3 survived.
//   full.lcov lists lines up to 26,
//     so countdown's span 28-31 holds no listed line and its 4 sites read
//     uncovered under full coverage; the other functions stay covered by
//     the statement-start rule (combine site@8 uses listed 7 hit, total
//     add-sub@14 uses listed 13 hit, clamp gt-ge@19 uses listed 18 hit).
//   partial.lcov lists lines 9-13 with 0 hits; only 11-13 fall in the
//     total span 11-15 (15 is hit, so total reads coverage 0.25):
//     its 2 sites uncovered-never-run, total gets an uncovered-function
//     candidate, score null. The uncovered row counts listed executable lines.
// ops.py ops() (lines 2-19): one site per listed operator, state below;
//   never(): **, <<, ~, +, @, f-string `and` are never sites.
// One mutant per site; one site per operator occurrence (a 3-term `and`
// chain is 2 sites); module-level and decorator-expression sites are dropped
// (outside every function span); f-string contents are skipped.
import { EXT, FIX, NOREPO } from "./_env.mjs";
import { mod } from "./_env.mjs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
let pass = 0, fail = 0;
const ok = (n, c, x = "") => { c ? pass++ : fail++; console.log(c ? "PASS" : "FAIL", n, c ? "" : x); };
const MUT = join(FIX, "mut/tests");
const ANALYZE = join(EXT, "analyze.py");
const F = (n) => join(MUT, n);
const py = (args, cwd) => JSON.parse(execFileSync("python3", ["-W", "ignore", ANALYZE, ...args],
  { encoding: "utf8", ...(cwd ? { cwd } : {}) }));
const CHECK = 'python3 -c "import check"'; // -c form: the overlay dir wins on every Python version
const sitesOf = (j) => j.mut_sites || [];
// Copy of the fixture project to run mutation against (overlay discipline
// means the committed fixtures are never touched, but tmp keeps it hermetic).
const mkproj = (tmp) => {
  for (const f of ["calc.py", "check.py", "full.lcov", "partial.lcov"]) cpSync(F(f), join(tmp, f));
  return { root: tmp, calc: join(tmp, "calc.py"), full: join(tmp, "full.lcov"), partial: join(tmp, "partial.lcov") };
};
const hashTree = (tmp) => {
  const h = {};
  for (const f of readdirSync(tmp).sort()) h[f] = createHash("sha256").update(readFileSync(join(tmp, f))).digest("hex");
  return JSON.stringify(h);
};
const mutLeftovers = () => readdirSync(tmpdir()).filter((f) => f.startsWith(`pi-slop-mut-${process.pid}-`));

// 1. fixture project present
for (const f of ["calc.py", "check.py", "full.lcov", "partial.lcov", "ops.py"])
  ok(`fixture ${f} present`, existsSync(F(f)));

// 2. operator table: one site per listed operator occurrence, exact tags
{
  const j = py(["--mut-sites", F("ops.py")]);
  const got = {};
  for (const s of sitesOf(j).filter((s) => s.function === "ops")) got[s.line] = [s.op, s.original, s.replacement];
  const want = {
    2: ["or-and", "or", "and"], 3: ["eq-ne", "==", "!="], 4: ["ne-eq", "!=", "=="],
    5: ["le-lt", "<=", "<"], 6: ["ge-gt", ">=", ">"], 7: ["sub-add", "-", "+"],
    8: ["mul-div", "*", "/"], 9: ["div-mul", "/", "*"], 10: ["floordiv-div", "//", "/"],
    11: ["mod-div", "%", "/"], 12: ["not-del", "not", ""], 13: ["neg-pos", "-", "+"],
    14: ["is-isnot", "is", "is not"], 15: ["isnot-is", "is not", "is"],
    16: ["in-notin", "in", "not in"], 17: ["notin-in", "not in", "in"],
    18: ["true-false", "True", "False"], 19: ["false-true", "False", "True"],
  };
  ok("18 operator sites exact", JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
  ok("never() has no sites", sitesOf(j).every((s) => s.function !== "never"),
    JSON.stringify(sitesOf(j).filter((s) => s.function === "never")));
  ok("covered null without coverage", sitesOf(j).every((s) => s.covered === null));
}

// 3. chains are per-junction sites; module-level and f-string sites skipped
{
  const tmp = mkdtempSync(join(tmpdir(), "slop-mut-"));
  try {
    writeFileSync(join(tmp, "chain.py"), "def chain(a, b, c):\n    return a and b and c\n");
    writeFileSync(join(tmp, "mod.py"), "X = True\ny = 0\n");
    writeFileSync(join(tmp, "fs.py"), "def f(a, b):\n    return f\"{a and b}\"\n");
    const j = py(["--mut-sites", join(tmp, "chain.py"), join(tmp, "mod.py"), join(tmp, "fs.py")]);
    const byFile = (n) => sitesOf(j).filter((s) => s.file.endsWith(n));
    ok("3-term and-chain is 2 sites", byFile("chain.py").length === 2 &&
      byFile("chain.py").every((s) => s.op === "and-or"), JSON.stringify(byFile("chain.py")));
    ok("module-level sites dropped", byFile("mod.py").length === 0);
    ok("f-string sites skipped", byFile("fs.py").length === 0);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

// 4. --apply-mutation splices exactly; mismatched original fails loudly
{
  const tmp = mkdtempSync(join(tmpdir(), "slop-mut-"));
  try {
    cpSync(F("calc.py"), join(tmp, "calc.py"));
    const site = { start_line: 2, start_col: 9, end_line: 2, end_col: 10, original: ">", replacement: ">=" };
    writeFileSync(join(tmp, "site.json"), JSON.stringify(site));
    execFileSync("python3", ["-W", "ignore", ANALYZE, "--apply-mutation", join(tmp, "site.json"), join(tmp, "calc.py")],
      { encoding: "utf8" });
    const line2 = readFileSync(join(tmp, "calc.py"), "utf8").split("\n")[1];
    ok("splice applies", line2 === "    if n >= 0:", JSON.stringify(line2));
    writeFileSync(join(tmp, "bad.json"), JSON.stringify({ ...site, original: "!=" }));
    let threw = "";
    try {
      execFileSync("python3", ["-W", "ignore", ANALYZE, "--apply-mutation", join(tmp, "bad.json"), join(tmp, "calc.py")],
        { encoding: "utf8" });
    } catch (e) { threw = String((e && e.stderr) || e); }
    ok("mismatched original exits 2", /mismatch|does not match/.test(threw), threw.slice(0, 120));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

// 5. full run: exact roll-up, 3 survivors (2 boundaries + equivalent), 11 killed
try {
  const tmp = mkdtempSync(join(tmpdir(), "slop-mut-"));
  try {
    const p = mkproj(tmp);
    const before = hashTree(tmp);
    const { report } = await mod.measure({ cwd: tmp, mode: "files", files: [p.calc],
      coverage: [p.full], mutate: true, testCommand: CHECK });
    const line = report.reference.lines.find((l) => l.id === "mut");
    ok("mut line 14 checked 7 above (3 survivors + 4 uncovered countdown)", line && line.status === "above" && line.checked === 14 && line.above === 7,
      JSON.stringify(line));
    const forms = {};
    for (const f of report.reference.mut_forms) forms[f.function] = [f.killed, f.survived, f.uncovered, f.sites, f.score];
    ok("roll-up exact", JSON.stringify(forms) === JSON.stringify({
      classify: [3, 1, 0, 4, 0.75], combine: [1, 0, 0, 1, 1.0], total: [2, 0, 0, 2, 1.0],
      clamp: [0, 1, 0, 1, 0.0], ident: [1, 1, 0, 2, 0.5], countdown: [0, 0, 4, 4, null],
    }), JSON.stringify(forms));
    const surv = report.reference.survivors;
    ok("survivors exact", surv.length === 3 &&
      surv[0].line === 2 && surv[0].op === "zero-one" && surv[0].original === "0" && surv[0].mutant === "1" &&
      surv[1].line === 19 && surv[1].op === "gt-ge" &&
      surv[2].line === 25 && surv[2].op === "add-sub", JSON.stringify(surv));
    const muts = report.reference.candidates.filter((c) => c.metric === "mutation");
    ok("candidate ids", JSON.stringify(muts.map((c) => c.id)) === JSON.stringify(
      ["MUT-calc.py-2-zero-one", "MUT-calc.py-19-gt-ge", "MUT-calc.py-25-add-sub"]), JSON.stringify(muts.map((c) => c.id)));
    ok("equivalent stays reported as survivor",
      muts[2].suggestion === "a test that fails when `+` becomes `-` at calc.py:25 would catch this mutant; " +
      "it may be an equivalent mutant (behavior unchanged), which cannot be killed." &&
      /equivalent/.test(muts[2].suggestion) && muts[2].function === "ident");
    ok("no suggestion repeats the consider prefix",
      muts.every((c) => !/consider/i.test(c.suggestion)),
      JSON.stringify(muts.map((c) => c.suggestion)));
    ok("computed rule string",
      muts[1].computed === "mutant >->>= at 19:9 survived `python3 -c \"import check\"`", JSON.stringify(muts[1].computed));
    ok("real tree byte-identical", hashTree(tmp) === before);
    ok("no overlay leftovers", mutLeftovers().length === 0, JSON.stringify(mutLeftovers()));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
} catch (e) { ok("section 5 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 6. partial coverage: total's sites uncovered-never-run, score null, uncovered-function row
try {
  const tmp = mkdtempSync(join(tmpdir(), "slop-mut-"));
  try {
    const p = mkproj(tmp);
    const { report } = await mod.measure({ cwd: tmp, mode: "files", files: [p.calc],
      coverage: [p.partial], mutate: true, testCommand: CHECK });
    const tot = report.reference.mut_forms.find((f) => f.function === "total");
    ok("total uncovered: 0/0/2/2/null",
      tot && tot.killed === 0 && tot.survived === 0 && tot.uncovered === 2 && tot.sites === 2 && tot.score === null,
      JSON.stringify(tot));
    const unc = report.reference.candidates.filter((c) => c.metric === "mutation" && /-uncovered$/.test(c.id));
    ok("uncovered-function row", unc.length === 1 && unc[0].id === "MUT-calc.py-11-uncovered" &&
      unc[0].value === 3 &&
      unc[0].computed === "function total lines 11-15 has 3 of 4 listed executable lines uncovered (coverage 0.25); 2 uncovered sites there never ran" &&
      unc[0].suggestion === "covering lines 11-15 of `total` would run these sites; uncovered code may be intentional." &&
      /may be intentional|intentional/.test(unc[0].suggestion) && !/consider/i.test(unc[0].suggestion),
      JSON.stringify(unc));
    const line = report.reference.lines.find((l) => l.id === "mut");
    ok("line above 9 of 14 (3 survivors + 2 total + 4 countdown never-run sites)", line && line.above === 9 && line.checked === 14, JSON.stringify(line));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
  // (i) No listed line in the span: no uncovered row, but the sites still
  // count uncovered in the roll-up. Hand counts from calc.py: clamp is
  // lines 18-21 (4 SLOC), 1 site at 19 (gt-ge). The lcov lists every
  // calc.py SLOC line except 18-21, all hit, so every other function is
  // fully covered and only clamp has an uncovered site.
  {
    const tmp2 = mkdtempSync(join(tmpdir(), "slop-mut-"));
    try {
      const p2 = mkproj(tmp2);
      const listed = [1, 2, 3, 4, 7, 8, 11, 12, 13, 14, 15, 24, 25, 28, 29, 30, 31];
      const lcov2 = join(tmp2, "nolist.lcov");
      writeFileSync(lcov2, "TN:no listed line in clamp span\nSF:calc.py\n" +
        listed.map((n) => `DA:${n},1`).join("\n") + "\nend_of_record\n");
      const { report: r2 } = await mod.measure({ cwd: tmp2, mode: "files", files: [p2.calc],
        coverage: [lcov2], mutate: true, testCommand: CHECK });
      const clamp = r2.reference.mut_forms.find((f) => f.function === "clamp");
      ok("6i no-listed: clamp roll-up uncovered === sites", clamp && clamp.killed === 0 && clamp.survived === 0 &&
        clamp.uncovered === 1 && clamp.sites === 1 && clamp.score === null, JSON.stringify(clamp));
      ok("6i no-listed: no uncovered row for clamp",
        !r2.reference.candidates.some((c) => c.id === "MUT-calc.py-18-uncovered"),
        JSON.stringify(r2.reference.candidates.map((c) => c.id)));
    } finally { rmSync(tmp2, { recursive: true, force: true }); }
  }
  // (ii) File absent from the report: uncovered row counted over SLOC
  // lines. Hand counts for other.py below: span 1-2, 2 SLOC lines, 2 sites
  // (add-sub and zero-one, both at line 2, never run). calc.py has no
  // uncovered row: every other function is fully listed and hit, and
  // countdown (28-31) holds no listed line in full.lcov, so it yields
  // no uncovered row (a span with no listed line is not checked).
  {
    const tmp3 = mkdtempSync(join(tmpdir(), "slop-mut-"));
    try {
      const p3 = mkproj(tmp3);
      const other = join(tmp3, "other.py");
      writeFileSync(other, "def other_fn(a):\n    return a + 0\n");
      writeFileSync(join(tmp3, "check.py"), "pass\n");
      const { report: r3 } = await mod.measure({ cwd: tmp3, mode: "files", files: [p3.calc, other],
        coverage: [p3.full], mutate: true, testCommand: CHECK });
      const unc3 = r3.reference.candidates.filter((c) => c.metric === "mutation" && /-uncovered$/.test(c.id));
      ok("6ii absent file: one uncovered row, over SLOC lines", unc3.length === 1 &&
        unc3[0].id === "MUT-other.py-1-uncovered" && unc3[0].value === 2 &&
        unc3[0].computed === "function other_fn lines 1-2 has 2 of 2 SLOC lines uncovered (coverage 0); 2 uncovered sites there never ran",
        JSON.stringify(unc3));
      const form3 = r3.reference.mut_forms.find((f) => f.function === "other_fn");
      ok("6ii absent file: roll-up 0/0/2/2/null", form3 && form3.killed === 0 && form3.survived === 0 &&
        form3.uncovered === 2 && form3.sites === 2 && form3.score === null, JSON.stringify(form3));
    } finally { rmSync(tmp3, { recursive: true, force: true }); }
  }
} catch (e) { ok("section 6 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 7. without coverage: uncovered is na, all sites run
try {
  const tmp = mkdtempSync(join(tmpdir(), "slop-mut-"));
  try {
    const p = mkproj(tmp);
    const { report } = await mod.measure({ cwd: tmp, mode: "files", files: [p.calc],
      mutate: true, testCommand: CHECK });
    ok("no uncovered rows without coverage",
      report.reference.candidates.every((c) => !/-uncovered$/.test(c.id)) &&
      report.reference.mut_forms.every((f) => f.uncovered === 0));
    const line = report.reference.lines.find((l) => l.id === "mut");
    ok("same 3 survivors", line && line.above === 3 && line.checked === 14, JSON.stringify(line));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
} catch (e) { ok("section 7 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 8. failing baseline: visible na, nothing runs, overlay cleaned
try {
  const tmp = mkdtempSync(join(tmpdir(), "slop-mut-"));
  try {
    const p = mkproj(tmp);
    const { report } = await mod.measure({ cwd: tmp, mode: "files", files: [p.calc],
      mutate: true, testCommand: "python3 -c \"import sys; sys.exit(3)\"" });
    const line = report.reference.lines.find((l) => l.id === "mut");
    ok("baseline-failed na", line && line.status === "na" && /baseline failed/.test(line.na_reason) &&
      /3/.test(line.na_reason) && report.reference.mut_forms.length === 0 &&
      report.reference.survivors.length === 0, JSON.stringify(line));
    ok("no overlay leftovers", mutLeftovers().length === 0, JSON.stringify(mutLeftovers()));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
} catch (e) { ok("section 8 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 9. abort mid-run: cancelled, tree identical, overlay cleaned
try {
  const tmp = mkdtempSync(join(tmpdir(), "slop-mut-"));
  try {
    const p = mkproj(tmp);
    const before = hashTree(tmp);
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 300);
    const prog = { stage() {}, checkCancelled() { if (ac.signal.aborted) throw new Error("slop cancelled"); }, signal: ac.signal };
    let threw = "";
    try {
      await mod.measure({ cwd: tmp, mode: "files", files: [p.calc], mutate: true, testCommand: "sleep 10" }, prog);
    } catch (e) { threw = String((e && e.message) || e); }
    ok("abort cancels", /cancelled/.test(threw), threw.slice(0, 120));
    ok("tree identical after abort", hashTree(tmp) === before);
    ok("no overlay leftovers after abort", mutLeftovers().length === 0, JSON.stringify(mutLeftovers()));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
} catch (e) { ok("section 9 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 10. overlay layout via the exported builder (symlinks + real dirs + private copy)
try {
  const tmp = mkdtempSync(join(tmpdir(), "slop-mut-"));
  try {
    mkdirSync(join(tmp, "sub"));
    writeFileSync(join(tmp, "a.py"), "x = 1\n");
    writeFileSync(join(tmp, "sub", "b.py"), "y = 2\n");
    writeFileSync(join(tmp, "data.txt"), "d\n");
    mkdirSync(join(tmp, "__pycache__"));
    writeFileSync(join(tmp, "__pycache__", "x.pyc"), "pyc");
    const ov = mod.createMutationOverlay(tmp, join(tmp, "sub", "b.py"), "t");
    try {
      const isLink = (f) => lstatSync(join(ov, f)).isSymbolicLink();
      ok("private copy is real with same bytes",
        !isLink(join("sub", "b.py")) && readFileSync(join(ov, "sub", "b.py"), "utf8") === "y = 2\n");
      ok("parent dirs real, rest symlinked",
        !isLink("sub") && isLink("a.py") && isLink("data.txt"));
      ok("pycache not mirrored", !existsSync(join(ov, "__pycache__")));
    } finally { rmSync(ov, { recursive: true, force: true }); }
  } finally { rmSync(tmp, { recursive: true, force: true }); }
} catch (e) { ok("section 10 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 11. commit scope + --mutate: rejected, test command never runs
try {
  const tmp = mkdtempSync(join(tmpdir(), "slop-mut-"));
  try {
    const marker = join(tmp, "RAN_MARKER");
    const o = mod.toolScope({ commit: "abcdef1234567", mutate: true, testCommand: `touch ${marker}` }, tmp);
    try { await mod.measure(o); ok("commit+mutate rejected", false, "no throw"); }
    catch (e) { ok("commit+mutate rejected", /files or directory/.test(e.message), e.message.slice(0, 120)); }
    ok("command never ran", !existsSync(marker));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
} catch (e) { ok("section 11 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 12. determinism: ids and order stable across runs
try {
  const tmp = mkdtempSync(join(tmpdir(), "slop-mut-"));
  try {
    const p = mkproj(tmp);
    const o = { cwd: tmp, mode: "files", files: [p.calc], coverage: [p.full], mutate: true, testCommand: CHECK };
    const a = JSON.stringify((await mod.measure(o)).report.reference);
    const b = JSON.stringify((await mod.measure(o)).report.reference);
    ok("two runs byte-identical", a === b);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
} catch (e) { ok("section 12 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 13. usage errors + --mutate-lines filter + maxWorkers equivalence
try {
  const tmp = mkdtempSync(join(tmpdir(), "slop-mut-"));
  try {
    const p = mkproj(tmp);
    try { await mod.measure({ cwd: tmp, mode: "files", files: [p.calc], mutate: true });
      ok("mutate without command errors", false, "no throw"); }
    catch (e) { ok("mutate without command errors", /test-command/.test(e.message), e.message.slice(0, 100)); }
    const bad = ["--mutate-timeout-factor 0", "--mutate-timeout-factor x", "--mutate-max-workers 0",
      "--mutate-lines", "--mutate-lines 1,x", "--mutate-lines 0"];
    for (const args of bad) {
      try { mod.parseCommandArgs(args, tmp); ok(`reject ${args}`, false, "no throw"); }
      catch (e) { ok(`reject ${args}`, /needs|positive integer|line numbers/.test(e.message), e.message.slice(0, 80)); }
    }
    try { mod.toolScope({ path: tmp, mutate: true, topN: 1, timeoutFactor: 0 }, tmp);
      ok("tool bad timeoutFactor errors", false, "no throw"); }
    catch (e) { ok("tool bad timeoutFactor errors", /positive integer/.test(e.message)); }
    // lines [25] keeps only ident's two sites (add-sub@25 survivor,
    // zero-one@25 killed); line 21 is now clamp's return with 0 sites.
    const flt = (await mod.measure({ cwd: tmp, mode: "files", files: [p.calc], coverage: [p.full],
      mutate: true, testCommand: CHECK, lines: [25] })).report;
    const fline = flt.reference.lines.find((l) => l.id === "mut");
    ok("lines filter: 2 checked, 1 survivor",
      fline && fline.checked === 2 && fline.above === 1 &&
      flt.reference.candidates.every((c) => c.line === 25 || c.start === 25),
      JSON.stringify([fline, flt.reference.candidates.map((c) => c.id)]));
    // remeasure legitimately carries maxWorkers when it is not the default, so compare without it
    const noRemeasure = (k, v) => (k === "remeasure" ? undefined : v);
    const w1 = JSON.stringify((await mod.measure({ cwd: tmp, mode: "files", files: [p.calc],
      coverage: [p.full], mutate: true, testCommand: CHECK, maxWorkers: 1 })).report.reference, noRemeasure);
    const w2 = JSON.stringify((await mod.measure({ cwd: tmp, mode: "files", files: [p.calc],
      coverage: [p.full], mutate: true, testCommand: CHECK, maxWorkers: 2 })).report.reference, noRemeasure);
    ok("maxWorkers 2 matches 1", w1 === w2);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
} catch (e) { ok("section 13 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 14. commit + --mutate rejected
try {
  const o = mod.toolScope({ commit: "abcdef1234567", mutate: true, testCommand: "x" }, NOREPO);
  try { await mod.measure(o); ok("commit+mutate rejected", false, "no throw"); }
  catch (e) { ok("commit+mutate rejected", /files or directory/.test(e.message), e.message.slice(0, 120)); }
  const calls = {};
  mod.default({ registerTool: () => {}, registerCommand: (n, c) => { calls.cmd = c; } });
  const errs = [];
  const origErr = console.error;
  console.error = (...a) => errs.push(a.join(" "));
  try {
    await calls.cmd.handler("abcdef1234567 --mutate --test-command x", { cwd: NOREPO, hasUI: false,
      ui: { setWidget: () => {}, notify: () => {}, theme: { fg: (c, s) => s, bold: (s) => s } } });
  } finally { console.error = origErr; }
  ok("CLI handler surfaces rejection", errs.some((l) => /files or directory/.test(l)), JSON.stringify(errs).slice(0, 160));
} catch (e) { ok("section 14 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 15. timeout formula vectors + non-compiling mechanism (non-zero exit kills)
try {
  ok("mutTimeoutMs floor", mod.mutTimeoutMs(100, 10) === 2000);
  ok("mutTimeoutMs scaled", mod.mutTimeoutMs(500, 10) === 5000 && mod.mutTimeoutMs(3000, 10) === 30000);
  ok("mutTimeoutMs factor 1", mod.mutTimeoutMs(100, 1) === 2000);
  const tmp = mkdtempSync(join(tmpdir(), "slop-mut-"));
  try {
    cpSync(F("calc.py"), join(tmp, "calc.py"));
    cpSync(F("check.py"), join(tmp, "check.py"));
    writeFileSync(join(tmp, "bad.json"), JSON.stringify(
      { start_line: 2, start_col: 9, end_line: 2, end_col: 10, original: ">", replacement: "def broken(:" }));
    execFileSync("python3", ["-W", "ignore", ANALYZE, "--apply-mutation", join(tmp, "bad.json"), join(tmp, "calc.py")],
      { encoding: "utf8" });
    const r = await mod.runTestCommand("python3 check.py", tmp, 10000);
    ok("broken mutant command fails", r.code !== 0 && r.timedOut === false, JSON.stringify({ code: r.code }));
    const t = await mod.runTestCommand("sleep 5", tmp, 300);
    ok("timeout kills", t.timedOut === true, JSON.stringify({ timedOut: t.timedOut }));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
} catch (e) { ok("section 15 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 16. schema keys exact (line, candidates, roll-up, survivors, reference)
try {
  const tmp = mkdtempSync(join(tmpdir(), "slop-mut-"));
  try {
    const p = mkproj(tmp);
    const { report } = await mod.measure({ cwd: tmp, mode: "files", files: [p.calc],
      coverage: [p.full], mutate: true, testCommand: CHECK });
    const line = report.reference.lines.find((l) => l.id === "mut");
    ok("mut line keys", JSON.stringify(Object.keys(line)) ===
      JSON.stringify(["id", "name", "reference", "status", "checked", "above"]));
    const s = report.reference.candidates.find((c) => c.metric === "mutation");
    ok("mut candidate keys", JSON.stringify(Object.keys(s)) === JSON.stringify(["id", "line", "file",
      "function", "start", "end", "metric", "kind", "col", "original", "mutant", "value", "reference",
      "computed", "suggestion", "scope_note"]));
    ok("mut_forms keys", JSON.stringify(Object.keys(report.reference.mut_forms[0])) ===
      JSON.stringify(["file", "function", "line", "killed", "survived", "uncovered", "sites", "score"]));
    ok("survivors keys", JSON.stringify(Object.keys(report.reference.survivors[0])) ===
      JSON.stringify(["file", "line", "col", "op", "original", "mutant", "function"]));
    ok("reference keys", JSON.stringify(Object.keys(report.reference)) ===
      JSON.stringify(["lines", "candidates", "mut_forms", "survivors", "remeasure"]));
    const na = (await mod.measure({ cwd: tmp, mode: "files", files: [p.calc] })).report;
    const nal = na.reference.lines.find((l) => l.id === "mut");
    ok("mut na without flag", nal && nal.status === "na" && /not requested/.test(nal.na_reason) &&
      na.reference.mut_forms.length === 0 && na.reference.survivors.length === 0,
      JSON.stringify(nal));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
} catch (e) { ok("section 16 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 17. text counts + rows, markdown, tool description
try {
  const tmp = mkdtempSync(join(tmpdir(), "slop-mut-"));
  try {
    const p = mkproj(tmp);
    const { report } = await mod.measure({ cwd: tmp, mode: "files", files: [p.calc],
      coverage: [p.full], mutate: true, testCommand: CHECK });
    const text = mod.verdictLine(report) + "\n" + mod.detailBlock(report, tmp) + "\n" + mod.referenceBlock(report);
    ok("text mut counts", /^reference: mut 7 above of 14$/m.test(text),
      text.split("\n").filter((l) => l.startsWith("reference:")).join(" | "));
    ok("text mut rows", /calc\.py clamp:19:9 >->>= survived/.test(text) &&
      /why: mutant >->>= at 19:9 survived/.test(text) && /consider: /.test(text));
    ok("no pass/fail words", !/pass|fail/.test(text.split("\n")
      .filter((l) => /^reference: mut /.test(l) || /survived|uncovered/.test(l)).join("\n")));
    const md = mod.markdownReport(report, tmp);
    ok("markdown mut row + heading",
      md.includes("| mut | no survivors, no uncovered | above | 14 | 7 |") &&
      md.includes("### `calc.py` clamp:19") && md.includes("survived"),
      md.split("\n").filter((l) => /^\| mut / || /^### .*surviv/.test(l)).join(" | "));
    ok("glossary + caveats",
      md.includes("**mutant**") && md.includes("**killed**") && md.includes("**survived**") &&
      md.includes("**uncovered**") && md.includes("**equivalent mutant**") &&
      /equivalent.*cannot be killed|can not be killed/.test(md) && /intentional/.test(md));
    const calls = {};
    mod.default({ registerTool: (t) => { calls.tool = t; }, registerCommand: () => {} });
    ok("tool description names mutation opt-in",
      /mutation testing is opt-in|opt-in only/.test(calls.tool.description) &&
      /temp copy/.test(calls.tool.description) && /never the real tree/.test(calls.tool.description) &&
      calls.tool.description.includes("interpretation is the agent's judgment"));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
} catch (e) { ok("section 17 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 18. byte-exact columns (multibyte + form feed) and the --mut-sites gate
{
  const tmp = mkdtempSync(join(tmpdir(), "slop-mut-"));
  try {
    // The e-acute is 2 bytes in UTF-8: '+' is at byte col 23, '1' at 25
    // (a character column would say 22). The string contents give no site.
    const mtext = "def f(a):\n    s = \"\u00e9\"; return a + 1\n";
    const m = join(tmp, "m.py");
    writeFileSync(m, mtext, "utf8");
    const splice = (site, name, text) => {
      const copy = join(tmp, `${name}.py`);
      writeFileSync(copy, text, "utf8");
      writeFileSync(join(tmp, `${name}.json`), JSON.stringify({ start_line: site.line,
        start_col: site.col, end_line: site.end_line, end_col: site.end_col,
        original: site.original, replacement: site.replacement }));
      execFileSync("python3", ["-W", "ignore", ANALYZE, "--apply-mutation", join(tmp, `${name}.json`), copy],
        { encoding: "utf8" });
      return readFileSync(copy, "utf8");
    };
    const sites = sitesOf(py(["--mut-sites", m])).filter((s) => s.function === "f");
    ok("e-acute: exactly two sites", sites.length === 2, JSON.stringify(sites));
    const add = sites.find((s) => s.op === "add-sub");
    const one = sites.find((s) => s.op === "one-zero");
    ok("add-sub at byte col 23", Boolean(add) && add.line === 2 && add.col === 23 &&
      add.original === "+" && add.replacement === "-", JSON.stringify(add));
    ok("one-zero at byte col 25", Boolean(one) && one.line === 2 && one.col === 25 &&
      one.original === "1" && one.replacement === "0", JSON.stringify(one));
    ok("add-sub splice round trip", Boolean(add) &&
      splice(add, "rtadd", mtext) === "def f(a):\n    s = \"\u00e9\"; return a - 1\n");
    ok("one-zero splice round trip", Boolean(one) &&
      splice(one, "rtone", mtext) === "def f(a):\n    s = \"\u00e9\"; return a + 0\n");
    // Form feed is whitespace, not a line break: '>' is 2:14 ('a ' ends at
    // 12, the feed is 13), '<' is 3:13. str.splitlines would shift 3 to 4.
    const ftext = "def g(a):\n    return a \f> 1\n    return a < 2\n";
    const ff = join(tmp, "ff.py");
    writeFileSync(ff, ftext, "utf8");
    const fsites = sitesOf(py(["--mut-sites", ff]));
    const gt = fsites.find((s) => s.op === "gt-ge");
    const lt = fsites.find((s) => s.op === "lt-le");
    ok("gt-ge at 2:14", Boolean(gt) && gt.line === 2 && gt.col === 14 &&
      gt.original === ">" && gt.replacement === ">=", JSON.stringify(fsites));
    ok("lt-le at 3:13", Boolean(lt) && lt.line === 3 && lt.col === 13 &&
      lt.original === "<" && lt.replacement === "<=", JSON.stringify(fsites));
    ok("gt-ge feed splice", Boolean(gt) &&
      splice(gt, "rtgt", ftext) === "def g(a):\n    return a \f>= 1\n    return a < 2\n");
    ok("lt-le feed splice", Boolean(lt) &&
      splice(lt, "rtlt", ftext) === "def g(a):\n    return a \f> 1\n    return a <= 2\n");
    ok("no --mut-sites: mut_sites []", JSON.stringify(py([F("calc.py")]).mut_sites) === "[]");
    ok("calc.py has 14 sites", py(["--mut-sites", F("calc.py")]).mut_sites.length === 14);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

// 19. same-operator ids carry the column only when doubled on one line
try {
  const tmp = mkdtempSync(join(tmpdir(), "slop-mut-"));
  try {
    // '>' at 13 and 23, '1' at 15, 'and' at 17; '2' is never a site.
    // The test command always passes, so every site survives.
    writeFileSync(join(tmp, "m.py"), "def h(a):\n    return a > 1 and a > 2\n");
    writeFileSync(join(tmp, "check.py"), "pass\n");
    const before = hashTree(tmp);
    const { report } = await mod.measure({ cwd: tmp, mode: "files", files: [join(tmp, "m.py")],
      mutate: true, testCommand: "true" });
    const muts = report.reference.candidates.filter((c) => c.metric === "mutation");
    ok("same-operator ids", JSON.stringify(muts.map((c) => c.id)) === JSON.stringify(
      ["MUT-m.py-2-13-gt-ge", "MUT-m.py-2-one-zero", "MUT-m.py-2-and-or", "MUT-m.py-2-23-gt-ge"]),
      JSON.stringify(muts.map((c) => c.id)));
    const gts = muts.filter((c) => c.id.endsWith("gt-ge"));
    ok("columned kinds/cols/originals", gts.length === 2 && gts[0].col === 13 && gts[1].col === 23 &&
      gts.every((c) => c.kind === "survived" && c.original === ">" && c.mutant === ">="),
      JSON.stringify(gts));
    const line = report.reference.lines.find((l) => l.id === "mut");
    ok("4 checked 4 above", line && line.checked === 4 && line.above === 4, JSON.stringify(line));
    ok("real tree byte-identical", hashTree(tmp) === before);
    ok("no overlay leftovers", mutLeftovers().length === 0, JSON.stringify(mutLeftovers()));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
} catch (e) { ok("section 19 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 20. remeasure keeps the mutation params; the command parses back
try {
  const tmp = mkdtempSync(join(tmpdir(), "slop-mut-"));
  const aux = mkdtempSync(join(tmpdir(), "slop-mut-"));
  try {
    const p = mkproj(tmp);
    // lines [25] keeps only ident's two sites, so one survivor stays in scope.
    const base = { cwd: tmp, mode: "files", files: [p.calc], coverage: [p.full],
      mutate: true, testCommand: CHECK, timeoutFactor: 5, lines: [25] };
    const r1 = (await mod.measure(base)).report;
    const muts = r1.reference.candidates.filter((c) => c.metric === "mutation");
    ok("one survivor in scope", muts.length === 1, JSON.stringify(muts.map((c) => c.id)));
    const rm = r1.reference.remeasure;
    ok("mut run: no candidate carries remeasure",
      r1.reference.candidates.every((c) => !("remeasure" in c)));
    ok("remeasure params keep mutation (no maxWorkers)", Boolean(rm) && rm.params.mutate === true &&
      rm.params.testCommand === CHECK && rm.params.timeoutFactor === 5 &&
      JSON.stringify(rm.params.lines) === "[25]" && JSON.stringify(rm.params.coverage) === JSON.stringify([p.full]) &&
      !("maxWorkers" in rm.params), JSON.stringify(rm && rm.params));
    ok("remeasure command carries flags", Boolean(rm) &&
      rm.command.includes("--mutate --test-command 'python3 -c \"import check\"' --mutate-timeout-factor 5 --mutate-lines 25"),
      rm && rm.command);
    const back = mod.parseCommandArgs(rm.command.replace(/^\/slop /, ""), tmp);
    ok("command parses back", back.mutate === true && back.testCommand === CHECK &&
      back.timeoutFactor === 5 && JSON.stringify(back.lines) === "[25]",
      JSON.stringify({ mutate: back.mutate, testCommand: back.testCommand, timeoutFactor: back.timeoutFactor, lines: back.lines }));
    const r2 = (await mod.measure({ ...base, maxWorkers: 2 })).report;
    const rm2 = r2.reference.remeasure;
    ok("maxWorkers 2 kept", rm2.params.maxWorkers === 2 && rm2.command.includes("--mutate-max-workers 2"),
      JSON.stringify(rm2));
    // Without --mutate no remeasure carries mutation keys. calc.py has no
    // crap/dup candidates, so this runs on a one-function file: CC 3,
    // coverage 0, CRAP = 9+3 = 12, one CRAP candidate (hand-computed).
    writeFileSync(join(aux, "d.py"),
      "def risky(a, b):\n    if a:\n        x = 1\n    else:\n        x = 2\n    if b:\n        y = 3\n    else:\n        y = 4\n    return x + y\n");
    writeFileSync(join(aux, "d.lcov"), "TN:run3 risky uncovered\nSF:d.py\n" +
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => `DA:${n},0`).join("\n") + "\nend_of_record\n");
    const r3 = (await mod.measure({ cwd: aux, mode: "files", files: [join(aux, "d.py")],
      coverage: [join(aux, "d.lcov")] })).report;
    ok("run3: one CRAP candidate", r3.reference.candidates.length === 1 &&
      r3.reference.candidates[0].metric === "crap" && r3.reference.candidates[0].value === 12,
      JSON.stringify(r3.reference.candidates.map((c) => [c.id, c.metric, c.value])));
    const rm3 = r3.reference.remeasure;
    ok("no mutation keys without --mutate", r3.reference.candidates.length > 0 &&
      !("mutate" in rm3.params) && !("testCommand" in rm3.params) && !("timeoutFactor" in rm3.params) &&
      !("maxWorkers" in rm3.params) && !("lines" in rm3.params) && !rm3.command.includes("mutate") &&
      r3.reference.candidates.every((c) => !("remeasure" in c)),
      JSON.stringify(rm3));
  } finally { rmSync(tmp, { recursive: true, force: true }); rmSync(aux, { recursive: true, force: true }); }
} catch (e) { ok("section 20 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 21. a failed splice is a visible na, never a throw
try {
  const tmp = mkdtempSync(join(tmpdir(), "slop-mut-"));
  const aux = mkdtempSync(join(tmpdir(), "slop-mut-"));
  try {
    mkproj(tmp);
    // index.ts reads SLOP_ANALYZER_DIR once at module load, so the patched
    // analyzer runs in a child node process. __main__ routes
    // --apply-mutation to _apply_main (never to main), so the fault goes
    // there; rules and the generic bundle are symlinked through untouched.
    const patched = join(aux, "an");
    mkdirSync(patched);
    const src = readFileSync(join(EXT, "analyze.py"), "utf8");
    const anchor = "def _apply_main(argv):\n";
    if (src.indexOf(anchor) < 0 || src.indexOf(anchor) !== src.lastIndexOf(anchor))
      throw new Error("patch anchor moved");
    const fault = "    if \"--apply-mutation\" in sys.argv:\n" +
      "        sys.stderr.write(\"analyze.py: forced apply failure\\n\")\n" +
      "        sys.exit(2)\n";
    writeFileSync(join(patched, "analyze.py"), src.replace(anchor, anchor + fault));
    symlinkSync(join(EXT, "resources"), join(patched, "resources"));
    symlinkSync(join(EXT, "analyze_generic.bundle.mjs"), join(patched, "analyze_generic.bundle.mjs"));
    const child = join(aux, "child.mjs");
    writeFileSync(child, [
      "import { pathToFileURL } from \"node:url\";",
      "const mod = await import(pathToFileURL(process.env.SLOP_BUNDLE).href);",
      "import { createHash } from \"node:crypto\";",
      "import { readdirSync, readFileSync } from \"node:fs\";",
      "import { tmpdir } from \"node:os\";",
      "import { join } from \"node:path\";",
      "const tmp = process.argv[2];",
      "const hashTree = (d) => { const h = {}; for (const f of readdirSync(d).sort())" +
      " h[f] = createHash(\"sha256\").update(readFileSync(join(d, f))).digest(\"hex\"); return JSON.stringify(h); };",
      "const before = hashTree(tmp);",
      "const { report } = await mod.measure({ cwd: tmp, mode: \"files\", files: [join(tmp, \"calc.py\")]," +
      " coverage: [join(tmp, \"full.lcov\")], mutate: true, testCommand: \"true\", maxWorkers: 2 });",
      "const line = report.reference.lines.find((l) => l.id === \"mut\");",
      "console.log(JSON.stringify({ line, forms: report.reference.mut_forms, survivors: report.reference.survivors,",
      "  mutCands: report.reference.candidates.filter((c) => c.metric === \"mutation\").length,",
      "  verbosity: report.verbosity, erosion: report.erosion, same: hashTree(tmp) === before,",
      "  leftovers: readdirSync(tmpdir()).filter((f) => f.startsWith(\"pi-slop-mut-\" + process.pid + \"-\")) }));",
    ].join("\n"));
    let out = null, childErr = "";
    try {
      out = execFileSync("node", [child, tmp], { encoding: "utf8",
        env: { ...process.env, SLOP_ANALYZER_DIR: patched }, timeout: 600000 });
    } catch (e) { childErr = String((e && e.stderr) || (e && e.message) || e); }
    ok("apply failure resolves", out !== null, childErr.slice(0, 200));
    const r = out === null ? null : JSON.parse(out);
    ok("apply-failure na", Boolean(r) && r.line && r.line.status === "na" &&
      /cannot apply mutant/.test(r.line.na_reason) && /forced apply failure/.test(r.line.na_reason),
      JSON.stringify(r && r.line));
    ok("empty forms/survivors", Boolean(r) && Array.isArray(r.forms) && r.forms.length === 0 &&
      Array.isArray(r.survivors) && r.survivors.length === 0,
      JSON.stringify(r && [r.forms, r.survivors]));
    ok("no mutation candidates", Boolean(r) && r.mutCands === 0, JSON.stringify(r && r.mutCands));
    ok("verbosity still present", Boolean(r) && typeof r.verbosity === "number" && typeof r.erosion === "number",
      JSON.stringify(r && [r.verbosity, r.erosion]));
    ok("real tree byte-identical", Boolean(r) && r.same === true);
    ok("no overlay leftovers", Boolean(r) && Array.isArray(r.leftovers) && r.leftovers.length === 0 &&
      mutLeftovers().length === 0, JSON.stringify(r && r.leftovers));
  } finally { rmSync(tmp, { recursive: true, force: true }); rmSync(aux, { recursive: true, force: true }); }
} catch (e) { ok("section 21 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 22. abort with two workers kills the whole baseline process group
try {
  const tmp = mkdtempSync(join(tmpdir(), "slop-mut-"));
  try {
    const p = mkproj(tmp);
    const before = hashTree(tmp);
    const ac = new AbortController();
    // Analysis time varies, so abort when the baseline sleep is observed
    // (not after a fixed delay): the abort must land mid-baseline.
    const seen = { running: false };
    const waiter = (async () => {
      const t0 = Date.now();
      while (Date.now() - t0 < 120000) {
        const ps = execFileSync("ps", ["-eo", "args"], { encoding: "utf8" });
        if (ps.split("\n").some((l) => l.includes("sleep 7123"))) { seen.running = true; break; }
        await new Promise((r) => setTimeout(r, 200));
      }
      ac.abort();
    })();
    const prog = { stage() {}, checkCancelled() { if (ac.signal.aborted) throw new Error("slop cancelled"); }, signal: ac.signal };
    const running = mod.measure({ cwd: tmp, mode: "files", files: [p.calc],
      mutate: true, testCommand: "sleep 7123", maxWorkers: 2 }, prog);
    await waiter;
    let threw = "";
    try { await running; } catch (e) { threw = String((e && e.message) || e); }
    ok("abort cancels", /cancel/i.test(threw), threw.slice(0, 120));
    ok("baseline sleep was running", seen.running);
    ok("tree identical after abort", hashTree(tmp) === before);
    ok("no overlay leftovers after abort", mutLeftovers().length === 0, JSON.stringify(mutLeftovers()));
    let lingering = "?";
    const t1 = Date.now();
    do {
      const ps = execFileSync("ps", ["-eo", "args"], { encoding: "utf8" });
      lingering = ps.split("\n").filter((l) => l.includes("sleep 7123")).join("; ");
      if (!lingering) break;
      await new Promise((r) => setTimeout(r, 200));
    } while (Date.now() - t1 < 2000);
    ok("no sleep 7123 left", lingering === "", lingering.slice(0, 120));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
} catch (e) { ok("section 22 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 23. executable mutated script: the overlay's private copy keeps +x, so a
// test command that runs it directly (`./prog.py`) works there too.
// Hand-derived (fixture tests/fixtures/mut/tests/prog.py, `classify` lines
// 2-5; the module-level asserts sit outside the span, so no sites there):
//   3:9 gt-ge (`>`->`>=`): classify(0) returns 1, assert fails: KILLED.
//   3:11 zero-one (`0`->`1`): 5>1 still 1, -3 and 0 still 0: SURVIVOR (1 untested).
//   4:15 one-zero (`1`->`0`): classify(5) fails: KILLED.
//   5:11 zero-one (`0`->`1`): classify(-3) fails: KILLED.
// 4 sites: 3 killed, 1 survived.
// Shebang is `#!/usr/bin/env python3`: the script needs nothing newer than
// the python3 here (3.9), and env resolves it on PATH.
try {
  const tmp = mkdtempSync(join(tmpdir(), "slop-mut-"));
  try {
    const prog = join(tmp, "prog.py");
    cpSync(F("prog.py"), prog);
    ok("fixture copy stays executable", (lstatSync(prog).mode & 0o111) !== 0,
      (lstatSync(prog).mode & 0o777).toString(8));
    const { report } = await mod.measure({ cwd: tmp, mode: "files", files: [prog],
      mutate: true, testCommand: "./prog.py" });
    const line = report.reference.lines.find((l) => l.id === "mut");
    ok("exec run: 4 checked 1 above", line && line.status === "above" && line.checked === 4 && line.above === 1,
      JSON.stringify(line));
    const forms = report.reference.mut_forms;
    ok("exec roll-up exact", forms.length === 1 && forms[0].function === "classify" && forms[0].line === 2 &&
      forms[0].killed === 3 && forms[0].survived === 1 && forms[0].uncovered === 0 &&
      forms[0].sites === 4 && forms[0].score === 0.75, JSON.stringify(forms));
    const surv = report.reference.survivors;
    ok("exec survivor exact", surv.length === 1 && surv[0].line === 3 && surv[0].col === 11 &&
      surv[0].op === "zero-one" && surv[0].original === "0" && surv[0].mutant === "1" &&
      surv[0].function === "classify", JSON.stringify(surv));
    const muts = report.reference.candidates.filter((c) => c.metric === "mutation");
    ok("exec candidate id", muts.length === 1 && muts[0].id === "MUT-prog.py-3-zero-one",
      JSON.stringify(muts.map((c) => c.id)));
    ok("no overlay leftovers", mutLeftovers().length === 0, JSON.stringify(mutLeftovers()));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
} catch (e) { ok("section 23 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 24. multi-line statements: a site on a continuation line takes the state of
// the listed line that starts its statement. build.py (sites by hand: line 2
// `+`, line 3 `1`, line 5 `-` and `1`, line 8 `*`); statements start at 2, 4,
// 5, 6 (the return dict spans 6-9, so line 8 belongs to line 6; line 3 to 2).
{
  const tmp = mkdtempSync(join(tmpdir(), "slop-mut-ml-"));
  try {
    writeFileSync(join(tmp, "build.py"), "def build(a, flag):\n    x = (a +\n         1)\n    if flag:\n        x = x - 1\n    return {\n        \"x\": x,\n        \"y\": x * 2,\n    }\n");
    const state = (hit6) => { writeFileSync(join(tmp, "c.lcov"), `SF:build.py\nDA:1,1\nDA:2,1\nDA:4,1\nDA:5,1\nDA:6,${hit6}\nend_of_record\n`);
      return JSON.stringify(sitesOf(py(["--mut-sites", "--coverage", "c.lcov", join(tmp, "build.py")], tmp)).map((s) => [s.line, s.covered])); };
    ok("multi-line: all first lines hit -> every site covered", state(1) === '[[2,true],[3,true],[5,true],[5,true],[8,true]]', state(1));
    ok("multi-line: return statement never ran -> only line 8 uncovered", state(0) === '[[2,true],[3,true],[5,true],[5,true],[8,false]]', state(0));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

// 25. the project is reached through a symlinked directory (as /tmp and $TMPDIR
// are on macOS, or any symlinked checkout): the overlay root is a realpath, so
// the site files must be compared and overlaid by their realpath too. Same
// numbers as section 5. Fails on both OSes before that fix ("mutation cannot
// overlay files outside").
try {
  const real = mkdtempSync(join(tmpdir(), "slop-mut-real-"));
  const linkParent = mkdtempSync(join(tmpdir(), "slop-mut-link-"));
  try {
    const link = join(linkParent, "proj");
    symlinkSync(real, link);
    mkproj(real);
    const before = hashTree(real);
    const { report } = await mod.measure({ cwd: link, mode: "files", files: [join(link, "calc.py")],
      coverage: [join(link, "full.lcov")], mutate: true, testCommand: CHECK });
    const line = report.reference.lines.find((l) => l.id === "mut");
    ok("symlinked root: mut line 14 checked 7 above", line && line.status === "above" && line.checked === 14 && line.above === 7,
      JSON.stringify(line));
    ok("symlinked root: survivors shown relative to cwd",
      JSON.stringify(report.reference.survivors.map((s) => `${s.file}:${s.line}`)) === '["calc.py:2","calc.py:19","calc.py:25"]',
      JSON.stringify(report.reference.survivors));
    ok("symlinked root: real tree byte-identical", hashTree(real) === before);
    ok("symlinked root: no overlay leftovers", mutLeftovers().length === 0, JSON.stringify(mutLeftovers()));
  } finally {
    rmSync(linkParent, { recursive: true, force: true });
    rmSync(real, { recursive: true, force: true });
  }
} catch (e) { ok("section 25 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 26. TMPDIR itself is a symlink (macOS: /var -> /private/var): the overlay is
// named by its realpath, like the root it mirrors. Fails before realTmp().
{
  const savedTmp = process.env.TMPDIR;
  const tmp = mkdtempSync(join(tmpdir(), "slop-mut-tmplink-"));
  let ov = "";
  try {
    const real = join(tmp, "real"), link = join(tmp, "link");
    mkdirSync(real); symlinkSync(real, link);
    const proj = join(tmp, "proj"); mkdirSync(proj); mkproj(proj);
    process.env.TMPDIR = link;
    ov = mod.createMutationOverlay(realpathSync(proj), realpathSync(join(proj, "calc.py")), "tmplink");
    ok("overlay dir is a realpath when TMPDIR is a symlink", ov === realpathSync(ov) && ov.startsWith(realpathSync(real) + "/"), ov);
  } finally {
    process.env.TMPDIR = savedTmp;
    if (ov) rmSync(ov, { recursive: true, force: true });
    rmSync(tmp, { recursive: true, force: true });
  }
}

// 27. UTF-8 BOM: the file parses, sites on line 1 and line 2 get exact byte
// offsets (ast columns are relative to the BOM-stripped body), and
// --apply-mutation round-trips on both lines while keeping EF BB BF.
{
  const tmp = mkdtempSync(join(tmpdir(), "slop-mut-bom-"));
  try {
    const bom = Buffer.from([0xef, 0xbb, 0xbf]);
    const text = "def f(a=0):\n    return a + 1\n";
    const src = Buffer.concat([bom, Buffer.from(text, "utf8")]);
    const m = join(tmp, "bom.py");
    writeFileSync(m, src);
    const j = py(["--mut-sites", m]);
    const sites = sitesOf(j).filter((s) => s.function === "f");
    ok("BOM: parses and discovers three sites", sites.length === 3, JSON.stringify(sites));
    const line1 = sites.find((s) => s.line === 1);
    const add = sites.find((s) => s.op === "add-sub");
    const one = sites.find((s) => s.op === "one-zero");
    ok("BOM: line 1 zero-one at 1:8", Boolean(line1) && line1.col === 8 &&
      line1.original === "0" && line1.replacement === "1", JSON.stringify(line1));
    ok("BOM: line 2 add-sub at 2:13", Boolean(add) && add.col === 13 &&
      add.original === "+" && add.replacement === "-", JSON.stringify(add));
    ok("BOM: line 2 one-zero at 2:15", Boolean(one) && one.col === 15 &&
      one.original === "1" && one.replacement === "0", JSON.stringify(one));
    const splice = (site, name) => {
      const copy = join(tmp, `${name}.py`);
      writeFileSync(copy, src);
      writeFileSync(join(tmp, `${name}.json`), JSON.stringify({ start_line: site.line,
        start_col: site.col, end_line: site.end_line, end_col: site.end_col,
        original: site.original, replacement: site.replacement }));
      execFileSync("python3", ["-W", "ignore", ANALYZE, "--apply-mutation", join(tmp, `${name}.json`), copy],
        { encoding: "utf8" });
      return readFileSync(copy);
    };
    const kept = (buf, body) => buf.slice(0, 3).equals(bom) && buf.slice(3).toString("utf8") === body;
    const out1 = splice(line1, "boml1");
    ok("BOM: line 1 splice exact and BOM kept", kept(out1, "def f(a=1):\n    return a + 1\n"), JSON.stringify(out1.toString("utf8")));
    const out2 = splice(add, "boml2");
    ok("BOM: line 2 add-sub splice exact and BOM kept", kept(out2, "def f(a=0):\n    return a - 1\n"), JSON.stringify(out2.toString("utf8")));
    const out3 = splice(one, "boml2b");
    ok("BOM: line 2 one-zero splice exact and BOM kept", kept(out3, "def f(a=0):\n    return a + 0\n"), JSON.stringify(out3.toString("utf8")));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

// 28. --files-json on analyze.py: append listed paths; fail clearly otherwise.
{
  const tmp = mkdtempSync(join(tmpdir(), "slop-mut-filesjson-"));
  try {
    cpSync(F("calc.py"), join(tmp, "calc.py"));
    const list = join(tmp, "files.json");
    writeFileSync(list, JSON.stringify([join(tmp, "calc.py")]));
    const j = py(["--files-json", list]);
    ok("--files-json: listed file analyzed", j.files.length === 1 && j.files[0].file.endsWith("calc.py"),
      JSON.stringify(j.files));
    const fail = (args) => { try { py(args); return ""; } catch (e) { return String((e && e.stderr) || e); } };
    const missingVal = fail(["--files-json"]);
    ok("--files-json: missing value exits 2", /needs a value/.test(missingVal), missingVal.slice(0, 120));
    const obj = join(tmp, "obj.json");
    writeFileSync(obj, JSON.stringify({ not: "an array" }));
    const notArray = fail(["--files-json", obj]);
    ok("--files-json: non-array exits 2", /array of strings/.test(notArray), notArray.slice(0, 120));
    const unreadable = fail(["--files-json", join(tmp, "absent.json")]);
    ok("--files-json: unreadable exits 2", /cannot read/.test(unreadable), unreadable.slice(0, 120));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

console.log(`\n--- ${pass} pass, ${fail} fail ---`);
if (fail) process.exit(1);
