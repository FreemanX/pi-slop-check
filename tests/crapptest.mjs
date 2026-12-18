// CRAP-per-function reference line.
//
// Hand-computed fixtures (counted from the fixture sources BEFORE running):
//   god.py process (lines 1-26, 26 SLOC): CC = 1 + 5 If (if + 4 elif, elif is a
//     nested If) + 1 For + 1 If + 1 While + 1 If + 1 ExceptHandler + 1 Assert
//     = 1 + 11 = 12.
//   clones.py handle_a (1-7, 7 SLOC) and handle_b (9-15, 7 SLOC):
//     CC = 1 + 1 For + 1 If = 3 each.
//   wrap.py real_work (1-2), wrapper (4-5), uses_it (7-8): CC = 1 each.
//   CRAP = CC^2 * (1-COV)^3 + CC, COV in [0,1], rounded to 4dp:
//     crap(5,1.0)=5, crap(5,0.0)=30, crap(1,1.0)=1,
//     crap(8,0.45)=64*0.55^3+8=64*0.166375+8=18.648,
//     crap(12,0.5)=144*0.125+12=30.0, crap(3,0.0)=9+3=12.0,
//     crap(1,0.5)=0.125+1=1.125.
//   Coverage divides by LISTED executable lines in the span (lines with a
//     DA record), not by SLOC lines:
//     a multi-line statement lists once, on its first line, so unlisted
//     continuation lines never count as uncovered.
//   small.lcov: god.py DA hits on 1-13, 0 hits on 14-26 (13 of 26 listed
//     -> 0.5 -> CRAP 30.0, above);
//     clones.py DA hits on 1-7 (handle_a 7/7=1.0 -> 3.0, within; handle_b 0/7=0.0
//     -> 12.0, above); wrap.py full DA hits (wrapper 1.0 -> 1.0, uses_it 1.0 -> 1.0)
//     plus BRDA 1 taken / 1 not-taken on lines 1-2, so real_work reads BRDA 1/2=0.5
//     -> 1.125 even though its lines are fully hit (BRDA overrides lines).
//   suffix.lcov on tmp/sub/god.py: keys "god.py" (len 5, no hits) and "sub/god.py"
//     (len 10, full hits) both suffix-match; longest wins -> cov 1.0, CRAP 12.0.
//   tie.lcov on relative "sub/god.py": keys "p/sub/god.py" and "q/sub/god.py" both
//     match with length 13; tie means no match -> file absent from report -> 0.0,
//     CRAP 156.0 (144+12). A report with no matching key at all also gives 0.0.
//   No --coverage at all: coverage null, crap null, reference line reads na.
// Reference line: CRAP 10 per function; exactly 10.0 reads above.
//   merge_a.lcov hits clones.py lines 1-7 only (handle_a half), merge_b.lcov
//     lines 9-15 only (handle_b half); repeated --coverage merges by OR, so
//     both together read 1.0/3.0 on each function, each alone leaves the
//     other half at 0.0/12.0.
//   ten.py ten() (lines 1-20): CC = 1 + 9 flat ifs = 10; nine() (lines 23-40):
//     CC = 1 + 8 ifs = 9. ten.lcov lists every executable line in each span
//     (blank lines 21-22 are not listed; nine's return line 40 is not listed,
//     the listed 23-39 are all hit), so cov 1.0: crap(10,1.0) = 100*0+10 =
//     10.0 exactly -> above,
//     crap(9,1.0) = 9.0 -> within.
import { EXT, FIX, NOREPO } from "./_env.mjs";
import { mod } from "./_env.mjs";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
let pass = 0, fail = 0;
const ok = (n, c, x = "") => { c ? pass++ : fail++; console.log(c ? "PASS" : "FAIL", n, c ? "" : x); };
const COV = join(FIX, "coverage");
const ANALYZE = join(EXT, "analyze.py");
const py = (file) => JSON.parse(execFileSync("python3", ["-W", "ignore", ANALYZE, ...file], { encoding: "utf8" }));
const fn = (j, name) => j.functions.find((f) => f.name === name);

// 1. formula vectors through the real crap_of (imported, not reimplemented)
{
  const code = "import json,sys; sys.path.insert(0,sys.argv[1]); from analyze import crap_of; " +
    "print(json.dumps([crap_of(*v) for v in [(5,1.0),(5,0.0),(1,1.0),(8,0.45),(12,0.5),(3,0.0),(1,0.5)]]))";
  let got = null, err1 = null;
  try { got = JSON.parse(execFileSync("python3", ["-c", code, EXT], { encoding: "utf8" })); } catch (e) { err1 = e; }
  ok("crap vectors", err1 === null && JSON.stringify(got) === JSON.stringify([5, 30, 1, 18.648, 30.0, 12.0, 1.125]), err1 ? "threw: " + String(err1.message || err1).slice(0, 100) : JSON.stringify(got));
}

// 2. the reference boundary: exactly 10.0 reads above
try {
ok("crapAbove(10) is true", mod.crapAbove(10) === true);
ok("crapAbove(9.9999) is false", mod.crapAbove(9.9999) === false);
ok("crapAbove(10.0001) is true", mod.crapAbove(10.0001) === true);
} catch (e) { ok("section 2 runs", false, "threw: " + String((e && e.message) || e).slice(0, 100)); }

// 3. analyzer without --coverage: nulls, existing fields unchanged
{
  const j = py([join(FIX, "god.py")]);
  const p = fn(j, "process");
  ok("no coverage: nulls", p.coverage === null && p.crap === null, JSON.stringify([p.coverage, p.crap]));
  ok("existing fields unchanged", p.cc === 12 && p.start === 1 && p.end === 26 && p.sloc === 26,
    JSON.stringify([p.cc, p.start, p.end, p.sloc]));
  ok("files record carries coverage_matched=false", j.files[0].coverage_matched === false);
}

// 4. analyzer with small.lcov: exact per-function values
{
  const j = py(["--coverage", join(COV, "small.lcov"), join(FIX, "god.py"), join(FIX, "clones.py"), join(FIX, "wrap.py")]);
  const get = (f, n) => j.functions.find((x) => x.file.endsWith(f) && x.name === n);
  ok("process 0.5/30.0", get("god.py", "process").coverage === 0.5 && get("god.py", "process").crap === 30.0,
    JSON.stringify(get("god.py", "process")));
  ok("handle_a 1.0/3.0", get("clones.py", "handle_a").coverage === 1.0 && get("clones.py", "handle_a").crap === 3.0);
  ok("handle_b 0.0/12.0", get("clones.py", "handle_b").coverage === 0.0 && get("clones.py", "handle_b").crap === 12.0);
  ok("real_work BRDA 0.5/1.125", get("wrap.py", "real_work").coverage === 0.5 && get("wrap.py", "real_work").crap === 1.125,
    JSON.stringify(get("wrap.py", "real_work")));
  ok("wrapper/uses_it 1.0/1.0",
    get("wrap.py", "wrapper").crap === 1.0 && get("wrap.py", "uses_it").crap === 1.0);
  ok("files record carries coverage_matched=true", j.files.every((f) => f.coverage_matched === true));
}

// 5. suffix matching: longest wins; tie means no match (0.0); unknown key means 0.0
{
  const tmp = mkdtempSync(join(tmpdir(), "slop-cov-"));
  try {
    mkdirSync(join(tmp, "sub"), { recursive: true });
    cpSync(join(FIX, "god.py"), join(tmp, "sub", "god.py"));
    const s = py(["--coverage", join(COV, "suffix.lcov"), join(tmp, "sub", "god.py")]);
    ok("longest suffix wins (1.0/12.0)", fn(s, "process").coverage === 1.0 && fn(s, "process").crap === 12.0,
      JSON.stringify(fn(s, "process")));
    const t = JSON.parse(execFileSync("python3", ["-W", "ignore", ANALYZE, "--coverage", join(COV, "tie.lcov"), "sub/god.py"],
      { encoding: "utf8", cwd: tmp }));
    ok("tie means no match (0.0/156.0)", fn(t, "process").coverage === 0.0 && fn(t, "process").crap === 156.0,
      JSON.stringify(fn(t, "process")));
    writeFileSync(join(tmp, "nope.lcov"), "TN:x\nSF:nope.py\nDA:1,1\nend_of_record\n");
    const n = py(["--coverage", join(tmp, "nope.lcov"), join(FIX, "god.py")]);
    ok("unknown key means 0.0/156.0", fn(n, "process").coverage === 0.0 && fn(n, "process").crap === 156.0);
    ok("unmatched file carries coverage_matched=false", n.files[0].coverage_matched === false);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

// 6. report without coverage: crap line na, no candidates
try {
  const { report } = await mod.measure({ cwd: FIX, mode: "files", files: [join(FIX, "god.py")] });
  ok("reference key present", Array.isArray(report.reference.lines) && Array.isArray(report.reference.candidates));
  const line = report.reference.lines[0];
  ok("crap na without coverage",
    line.id === "crap" && line.status === "na" && line.checked === 0 && line.above === 0 &&
    line.na_reason.startsWith("no coverage file: pass --coverage FILE (LCOV), or --coverage-command CMD to run a command that writes an LCOV file") &&
    line.na_reason.includes("1 of 1 functions have CC >= 3, the only ones that can exceed CRAP 10 at any coverage") && report.reference.candidates.length === 0, JSON.stringify(line));
} catch (e) { ok("section 6 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 7. report with coverage: line counts, candidates, order, ids, evidence
try {
  const files = [join(FIX, "god.py"), join(FIX, "clones.py")];
  const { report } = await mod.measure({ cwd: FIX, mode: "files", files, coverage: [join(COV, "small.lcov")] });
  const line = report.reference.lines[0];
  ok("line counts (3 checked, 2 above)",
    line.id === "crap" && line.reference === "CRAP 10 per function" && line.status === "above" &&
    line.checked === 3 && line.above === 2, JSON.stringify(line));
  const c = report.reference.candidates;
  ok("candidates merged file/start/metric (dup + crap)",
    c.length === 3 && c[0].id === "DUP-clones.py-1-clones.py-9" &&
    c[1].id === "CRAP-clones.py-handle_b-9" && c[2].id === "CRAP-god.py-process-1",
    JSON.stringify(c.map((x) => x.id)));
  ok("candidate evidence",
    c[2].function === "process" && c[2].start === 1 && c[2].end === 26 && c[2].line === 1 &&
    c[2].metric === "crap" && c[2].value === 30.0 && c[2].reference === "CRAP 10 per function" &&
    /CC\^2/.test(c[2].computed) && /13\/26/.test(c[2].computed) &&
    c[2].suggestion === "`process` has CC 12 and CRAP 30 at coverage 0.5; " +
    "splitting it into smaller helpers, or adding tests covering lines 1-26, would lower it; " +
    "it may be intentional if this is entry-point glue, deliberately linear dispatch, or intentionally untested code." &&
    /intentional/.test(c[2].suggestion) && !/consider/i.test(c[2].suggestion) &&
    c[2].scope_note === "named file list", JSON.stringify(c[2]));
  const rm7 = report.reference.remeasure;
  ok("remeasure repeats scope and params",
    rm7.tool === "measure_slop" &&
    JSON.stringify(rm7.params.files) === JSON.stringify(files) &&
    JSON.stringify(rm7.params.coverage) === JSON.stringify([join(COV, "small.lcov")]) &&
    rm7.command.startsWith("/slop ") && rm7.command.includes("--coverage ") &&
    !("expect" in rm7), JSON.stringify(rm7));
  ok("no candidate carries remeasure",
    c.every((x) => !("remeasure" in x)), JSON.stringify(c.map((x) => Object.keys(x))));
  ok("scope carries coverage provenance",
    JSON.stringify(report.scope.coverage) === JSON.stringify([join(COV, "small.lcov")]), JSON.stringify(report.scope.coverage));
} catch (e) { ok("section 7 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 8. schema: exact key order
try {
  const { report } = await mod.measure({ cwd: FIX, mode: "files",
    files: [join(FIX, "god.py")], coverage: [join(COV, "small.lcov")] });
  ok("reference keys", JSON.stringify(Object.keys(report.reference)) === JSON.stringify(["lines", "candidates", "mut_forms", "survivors", "remeasure"]));
  ok("line keys", JSON.stringify(Object.keys(report.reference.lines[0])) ===
    JSON.stringify(["id", "name", "reference", "status", "checked", "above"]));
  const na = (await mod.measure({ cwd: FIX, mode: "files", files: [join(FIX, "god.py")] })).report;
  ok("na line keys gain na_reason", JSON.stringify(Object.keys(na.reference.lines[0])) ===
    JSON.stringify(["id", "name", "reference", "status", "checked", "above", "na_reason"]));
  ok("candidate keys", JSON.stringify(Object.keys(report.reference.candidates[0])) === JSON.stringify(
    ["id", "line", "file", "function", "start", "end", "metric", "value", "reference", "computed", "suggestion", "scope_note"]));
  ok("remeasure keys", JSON.stringify(Object.keys(report.reference.remeasure)) ===
    JSON.stringify(["tool", "params", "command"]));
} catch (e) { ok("section 8 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 9. determinism: two runs are byte-identical
try {
  const opts = { cwd: FIX, mode: "files", files: [join(FIX, "god.py")], coverage: [join(COV, "small.lcov")] };
  const a = JSON.stringify((await mod.measure(opts)).report);
  const b = JSON.stringify((await mod.measure(opts)).report);
  ok("two runs byte-identical", a === b);
} catch (e) { ok("section 9 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 10. text and markdown carry the reference; tool description says it plainly
try {
  const calls = {};
  mod.default({ registerTool: (t) => { calls.tool = t; }, registerCommand: () => {} });
  const d = calls.tool.description;
  for (const s of ["mechanical reference", "without development context", "numbers are deterministic",
      "interpretation is the agent's judgment", "may be intentional", "deliberate duplication for clarity",
      "generated or test-support code", "entry-point glue", "intentionally untested code", "should say why"]) {
    ok(`tool description says ${JSON.stringify(s)}`, d.includes(s), d.slice(0, 120));
  }
  const { report } = await mod.measure({ cwd: FIX, mode: "files",
    files: [join(FIX, "god.py"), join(FIX, "clones.py")], coverage: [join(COV, "small.lcov")] });
  const text = mod.verdictLine(report) + "\n" + mod.detailBlock(report, NOREPO) + "\n" + mod.referenceBlock(report);
  ok("text counts line", /^reference: crap 2 above of 3$/m.test(text), text.split("\n").filter((l) => /^reference:/.test(l)).join());
  ok("text rows capped and prefixed",
    text.includes("CRAP-clones.py-handle_b-9") === false && /· clones\.py handle_b:9-15 CRAP 12/.test(text) &&
    /why: /.test(text) && /consider: /.test(text) &&
    // The mut na line legitimately carries the how-to ('pass --mutate ...'),
    // so the no pass/fail check skips that one line.
    !/pass|fail/.test(text.split("\n").filter((l) => /reference:|· clones|why:|consider:/.test(l) && !l.startsWith("reference: mut na")).join("\n")));
  const md = mod.markdownReport(report, FIX);
  ok("markdown Reference lines section",
    md.includes("## Reference lines") && md.indexOf("## Reference lines") > md.indexOf("## Results") &&
    md.includes("| crap | CRAP 10 per function | above | 3 | 2 |"), md.split("\n").filter((l) => /^## |^\| crap /.test(l)).join(" | "));
  ok("glossary and caveat",
    md.includes("**CRAP**") && md.includes("**coverage**") && md.includes("**na**") &&
    md.includes("**reference line**") && /may be intentional/.test(md));
  const naMd = mod.markdownReport((await mod.measure({ cwd: FIX, mode: "files", files: [join(FIX, "god.py")] })).report, FIX);
  ok("markdown na reason shown", /no coverage file: pass --coverage FILE/.test(naMd));
} catch (e) { ok("section 10 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 11. usage errors: unreadable coverage, coverage matching nothing
try {
  try { await mod.measure({ cwd: FIX, mode: "files", files: [join(FIX, "god.py")], coverage: [join(FIX, "nope.lcov")] });
    ok("unreadable coverage errors", false, "no throw"); }
  catch (e) { ok("unreadable coverage errors", /coverage file not readable/.test(e.message), e.message.slice(0, 100)); }
  const tmp = mkdtempSync(join(tmpdir(), "slop-cov-"));
  try {
    writeFileSync(join(tmp, "nope.lcov"), "TN:x\nSF:nope.py\nDA:1,1\nend_of_record\n");
    await mod.measure({ cwd: FIX, mode: "files", files: [join(FIX, "god.py")], coverage: [join(tmp, "nope.lcov")] });
    ok("coverage matching nothing errors", false, "no throw");
  } catch (e) { ok("coverage matching nothing errors", /coverage matched no measured Python file/.test(e.message), e.message.slice(0, 140)); }
  finally { rmSync(tmp, { recursive: true, force: true }); }
} catch (e) { ok("section 11 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 12. repeatable --coverage merges by OR across files (same SF key)
{
  // Hand-computed: merge_a.lcov hits clones.py lines 1-7 only; merge_b.lcov
  // hits 9-15 only. handle_a = 1-7 (7 SLOC, CC 3), handle_b = 9-15 (7 SLOC,
  // CC 3). Merged: both 7/7 = 1.0 -> crap 3.0. Each alone leaves the other
  // half at 0/7 = 0.0 -> crap 9+3 = 12.0. An implementation that replaces
  // instead of merging reads 12.0 on one half, so the line status is above.
  const a = join(COV, "merge_a.lcov"), b = join(COV, "merge_b.lcov");
  const clones = join(FIX, "clones.py");
  const get = (j, n) => j.functions.find((x) => x.name === n);
  const both = py(["--coverage", a, "--coverage", b, clones]);
  ok("merged: handle_a 1.0/3.0",
    get(both, "handle_a").coverage === 1.0 && get(both, "handle_a").crap === 3.0,
    JSON.stringify(get(both, "handle_a")));
  ok("merged: handle_b 1.0/3.0",
    get(both, "handle_b").coverage === 1.0 && get(both, "handle_b").crap === 3.0);
  const onlyA = py(["--coverage", a, clones]);
  ok("merge_a alone: handle_b 0.0/12.0",
    get(onlyA, "handle_b").coverage === 0.0 && get(onlyA, "handle_b").crap === 12.0);
  const onlyB = py(["--coverage", b, clones]);
  ok("merge_b alone: handle_a 0.0/12.0",
    get(onlyB, "handle_a").coverage === 0.0 && get(onlyB, "handle_a").crap === 12.0);
  try {
    const r = await mod.measure({ cwd: FIX, mode: "files", files: [clones], coverage: [a, b] });
    const line = r.report.reference.lines[0];
    const crapOnly = (t) => t.reference.candidates.filter((c) => c.metric === "crap");
    ok("merged report within, no crap candidates (dup pair still listed)",
      line.status === "within" && line.checked === 2 && line.above === 0 &&
      crapOnly(r.report).length === 0 &&
      r.report.reference.candidates.some((c) => c.id === "DUP-clones.py-1-clones.py-9"),
      JSON.stringify(line));
    ok("scope.coverage keeps as-given order",
      JSON.stringify(r.report.scope.coverage) === JSON.stringify([a, b]),
      JSON.stringify(r.report.scope.coverage));
    const s1 = (await mod.measure({ cwd: FIX, mode: "files", files: [clones], coverage: [a] })).report;
    ok("single file: above with handle_b candidate",
      s1.reference.lines[0].status === "above" && s1.reference.lines[0].above === 1 &&
      JSON.stringify(s1.reference.candidates.map((c) => c.id)) === JSON.stringify(
        ["DUP-clones.py-1-clones.py-9", "CRAP-clones.py-handle_b-9"]),
      JSON.stringify(s1.reference.candidates.map((c) => c.id)));
    const sw = (await mod.measure({ cwd: FIX, mode: "files", files: [clones], coverage: [b, a] })).report;
    ok("swapped order: same lines",
      JSON.stringify(sw.reference.lines) === JSON.stringify(r.report.reference.lines));
    const ids = (t) => t.reference.candidates.map((c) => [c.id, c.value]);
    ok("swapped order: same candidate ids/values",
      JSON.stringify(ids(sw)) === JSON.stringify(ids(r.report)));
    ok("swapped order: scope follows as-given order",
      JSON.stringify(sw.scope.coverage) === JSON.stringify([b, a]), JSON.stringify(sw.scope.coverage));
  } catch (e) { ok("section 12 report runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }
}

// 13. the CRAP 10 boundary through the real pipeline (exactly 10 reads above)
try {
  // Hand-counted from tests/fixtures/ten.py (an analyzer run confirmed the
  // CC values and spans before these assertions were written): ten() is
  // 1 + 9 flat ifs = CC 10, lines 1-20; nine() is 1 + 8 ifs = CC 9, lines
  // 23-40 (two blank lines 21-22 separate the functions). ten.lcov lists
  // 23-39 for nine, all hit, so cov 1.0 (40 is not listed, 22 is now blank):
  // crap(10,1.0) = 100*0+10 = 10.0 exactly -> above; nine reads 9.0 -> within, no candidate.
  // A greater-vs-greater-equal mistake in the pipeline, or rounding drift,
  // flips this.
  const r13 = (await mod.measure({ cwd: FIX, mode: "files",
    files: [join(FIX, "ten.py")], coverage: [join(COV, "ten.lcov")] })).report;
  const line13 = r13.reference.lines[0];
  ok("ten.py line: 2 checked, 1 above",
    line13.status === "above" && line13.checked === 2 && line13.above === 1, JSON.stringify(line13));
  const c13 = r13.reference.candidates;
  const crap13 = c13.filter((x) => x.metric === "crap");
  ok("exactly-10 candidate", crap13.length === 1 && crap13[0].id === "CRAP-ten.py-ten-1" && crap13[0].value === 10,
    JSON.stringify(c13.map((x) => [x.id, x.value])));
  ok("nine() is not a crap candidate", crap13.every((x) => x.function !== "nine"));
  // Hand-derived: nine (8 flat ifs) vs ten (9 flat ifs) share every print except
  // the two body blocks and the two wholes: 20 shared of 24 = 5/6 -> 0.8333.
  // Blank lines add no subtree prints, so the value is unchanged by the
  // extra blank line. Endpoints order by name, so a is nine (start 23).
  const d13 = c13.filter((x) => x.metric === "similarity");
  ok("nine/ten dup pair at 0.8333", d13.length === 1 && d13[0].id === "DUP-ten.py-23-ten.py-1" &&
    d13[0].value === 0.8333, JSON.stringify(d13.map((x) => [x.id, x.value])));
} catch (e) { ok("section 13 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 14. mixed Python + TS scope: CRAP is Python-only
try {
  // Hand-stated: god.py holds exactly 1 function (process); sample.ts holds
  // TS functions, which carry no numeric crap because only the Python
  // analyzer reads LCOV. So checked must equal the Python analyzer's own
  // count of functions with numeric crap (1), and no candidate may name a
  // .ts file. If TS functions were instead counted as 0.0 CRAP, checked
  // would read 3 here: that reading contradicts "CRAP is Python-only".
  const pyCount = py(["--coverage", join(COV, "small.lcov"), join(FIX, "god.py")])
    .functions.filter((f) => typeof f.crap === "number").length;
  ok("analyzer oracle: 1 Python function carries numeric crap", pyCount === 1, String(pyCount));
  const r14 = (await mod.measure({ cwd: FIX, mode: "files",
    files: [join(FIX, "god.py"), join(FIX, "sample.ts")], coverage: [join(COV, "small.lcov")] })).report;
  ok("checked counts only numeric-crap functions",
    r14.reference.lines[0].checked === pyCount, JSON.stringify(r14.reference.lines[0]));
  ok("no candidate for sample.ts",
    r14.reference.candidates.every((c) => c.file !== "sample.ts" && !c.file.endsWith(".ts")),
    JSON.stringify(r14.reference.candidates.map((c) => c.file)));
} catch (e) { ok("section 14 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 15. path scope: every candidate carries the same non-empty scope_note
try {
  // scope_note on every candidate. The temp dir holds one
  // copy of god.py; small.lcov suffix-matches it (SF "god.py"), so process
  // reads 0.5/30.0 and is above: at least one candidate must exist.
  const tmp = mkdtempSync(join(tmpdir(), "slop-cov-"));
  try {
    cpSync(join(FIX, "god.py"), join(tmp, "god.py"));
    const cov = join(COV, "small.lcov");
    const r15 = (await mod.measure({ cwd: tmp, mode: "path", path: ".", coverage: [cov] })).report;
    const c15 = r15.reference.candidates;
    ok("path scope has candidates", c15.length > 0, String(c15.length));
    ok("scope_note non-empty and equal across candidates",
      c15.length > 0 && c15.every((x) => typeof x.scope_note === "string" && x.scope_note.length > 0) &&
      c15.every((x) => x.scope_note === c15[0].scope_note),
      JSON.stringify(c15.map((x) => x.scope_note)));
    const rm15 = r15.reference.remeasure;
    ok("remeasure repeats path scope plus coverage",
      c15.length > 0 && rm15.tool === "measure_slop" && rm15.params.path === "." &&
      JSON.stringify(rm15.params.coverage) === JSON.stringify([cov]) &&
      rm15.command.startsWith("/slop "),
      c15.length ? JSON.stringify(rm15) : "no candidates");
    ok("path scope: no candidate carries remeasure",
      c15.every((x) => !("remeasure" in x)));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
} catch (e) { ok("section 15 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 16. candidate order is (file, start, metric) ascending, deterministic
try {
  // Hand-stated: B.py and a_b.py are copies of god.py (process, CC 12,
  // start 1). The lcov matches both SF keys and lists all 26 lines with
  // zero hits, so both read 0.0 -> crap 144+12 = 156.0: two candidates,
  // same start and metric, so
  // the file name decides. Plain codepoint ascending puts "B.py" (0x42)
  // before "a_b.py" (0x61); the implementation compares by plain codepoint
  // (cmpCodepoint), so the order matches on every machine and locale.
  const tmp = mkdtempSync(join(tmpdir(), "slop-cov-"));
  try {
    cpSync(join(FIX, "god.py"), join(tmp, "B.py"));
    cpSync(join(FIX, "god.py"), join(tmp, "a_b.py"));
    const lcov = join(tmp, "none.lcov");
    const zero26 = Array.from({ length: 26 }, (_, i) => `DA:${i + 1},0`).join("\n");
    writeFileSync(lcov, `TN:matches both, hits neither\nSF:B.py\n${zero26}\nend_of_record\nSF:a_b.py\n${zero26}\nend_of_record\n`);
    const o16 = { cwd: tmp, mode: "files", files: [join(tmp, "B.py"), join(tmp, "a_b.py")], coverage: [lcov] };
    const r16 = (await mod.measure(o16)).report;
    const c16 = r16.reference.candidates;
    const crap16 = c16.filter((x) => x.metric === "crap");
    ok("two crap candidates, both 156.0",
      crap16.length === 2 && crap16.every((x) => x.value === 156.0),
      JSON.stringify(c16.map((x) => [x.file, x.value])));
    // The two identical copies also pair at 1.0; it sorts between the crap rows
    // (same file+start, metric decides: "crap" < "similarity" in codepoints).
    ok("codepoint ascending with metric tiebreak",
      JSON.stringify(c16.map((x) => x.id)) === JSON.stringify(["CRAP-B.py-process-1",
        "DUP-B.py-1-a_b.py-1", "CRAP-a_b.py-process-1"]),
      "got " + JSON.stringify(c16.map((x) => x.id)));
    const again = JSON.stringify((await mod.measure(o16)).report);
    ok("two runs byte-identical", JSON.stringify(r16) === again);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
} catch (e) { ok("section 16 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 17. absolute SF matches via the display-relative path
try {
  // Hand-computed: god.py process = lines 1-26, CC 12. DA hits on 1-13
  // and 0 hits on 14-26 give 13/26 listed = 0.5 -> CRAP = 144*0.125+12
  // = 30.0. The staged file is
  // TMP/pkg/god.py; --base TMP makes its display-relative path "pkg/god.py",
  // which the SF key /other/root/pkg/god.py suffix-matches (the key ends with
  // /pkg/god.py). Without --base nothing matches: 0.0 -> 144+12 = 156.0.
  // SF /other/root/elsewhere/god.py matches neither form. (Path mode below
  // uses the staged dir as the display base.)
  const tmp = mkdtempSync(join(tmpdir(), "slop-cov-"));
  try {
    mkdirSync(join(tmp, "pkg"), { recursive: true });
    const staged = join(tmp, "pkg", "god.py");
    cpSync(join(FIX, "god.py"), staged);
    const da = [];
    for (let i = 1; i <= 13; i++) da.push("DA:" + i + ",1");
    for (let i = 14; i <= 26; i++) da.push("DA:" + i + ",0");
    const absCov = join(tmp, "abs.lcov");
    writeFileSync(absCov, "TN:absolute SF\nSF:/other/root/pkg/god.py\n" + da.join("\n") + "\nend_of_record\n");
    // a. files mode with an absolute foreign SF: matches, no usage error
    const r17a = (await mod.measure({ cwd: tmp, mode: "files", files: [staged], coverage: [absCov] })).report;
    const line17a = r17a.reference.lines[0];
    ok("abs SF files mode: above 1 of 1",
      line17a.status === "above" && line17a.checked === 1 && line17a.above === 1, JSON.stringify(line17a));
    const c17a = r17a.reference.candidates;
    ok("abs SF files mode: pkg/god.py at 30.0",
      c17a.length === 1 && c17a[0].file === "pkg/god.py" && c17a[0].value === 30.0 &&
      c17a[0].computed.includes("13/26"), JSON.stringify(c17a.map((x) => [x.file, x.value])));
    // b. path mode on the staged tree: same 0.5/30.0
    const r17b = (await mod.measure({ cwd: tmp, mode: "path", path: "pkg", coverage: [absCov] })).report;
    const c17b = r17b.reference.candidates;
    ok("abs SF path mode: same 30.0",
      r17b.reference.lines[0].checked === 1 && c17b.length === 1 && c17b[0].value === 30.0 &&
      c17b[0].computed.includes("13/26"), JSON.stringify(c17b.map((x) => [x.file, x.value])));
    // c. negative: a wrong directory must not match (usage error, never a silent 0.0)
    const negCov = join(tmp, "neg.lcov");
    writeFileSync(negCov, "TN:wrong directory\nSF:/other/root/elsewhere/god.py\n" + da.join("\n") + "\nend_of_record\n");
    try {
      await mod.measure({ cwd: tmp, mode: "files", files: [staged], coverage: [negCov] });
      ok("wrong directory raises usage error", false, "no throw");
    } catch (e) { ok("wrong directory raises usage error", /coverage matched no measured Python file/.test(e.message), e.message.slice(0, 140)); }
    const negDirect = py(["--coverage", negCov, "--base", tmp, staged]);
    ok("wrong directory unmatched at analyzer level",
      negDirect.files[0].coverage_matched === false && fn(negDirect, "process").coverage === 0.0,
      JSON.stringify([negDirect.files[0].coverage_matched, fn(negDirect, "process").coverage]));
    // d. analyzer direct: --base is the fallback that matches
    const withBase = py(["--coverage", absCov, "--base", tmp, staged]);
    ok("analyzer --base: 0.5/30.0 matched",
      fn(withBase, "process").coverage === 0.5 && fn(withBase, "process").crap === 30.0 &&
      withBase.files[0].coverage_matched === true, JSON.stringify(fn(withBase, "process")));
    const noBase = py(["--coverage", absCov, staged]);
    ok("analyzer without --base: 0.0/156.0 unmatched",
      fn(noBase, "process").coverage === 0.0 && fn(noBase, "process").crap === 156.0 &&
      noBase.files[0].coverage_matched === false);
    mkdirSync(join(tmp, "pkg", "sub"), { recursive: true });
    const outside = py(["--coverage", absCov, "--base", join(tmp, "pkg", "sub"), staged]);
    ok("analyzer --base outside file: 0.0/156.0 unmatched",
      fn(outside, "process").coverage === 0.0 && fn(outside, "process").crap === 156.0 &&
      outside.files[0].coverage_matched === false);
    // e. exact/suffix match still wins at measure level
    const r17e = (await mod.measure({ cwd: FIX, mode: "files",
      files: [join(FIX, "god.py")], coverage: [join(COV, "small.lcov")] })).report;
    ok("small.lcov via measure: god.py still 30.0",
      r17e.reference.candidates.length === 1 && r17e.reference.candidates[0].value === 30.0 &&
      r17e.reference.candidates[0].file === "god.py",
      JSON.stringify(r17e.reference.candidates.map((x) => [x.file, x.value])));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
} catch (e) { ok("section 17 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 18. mixed Python + TS scope states the limit (CRAP is Python-only)
try {
  // Hand-stated: god.py holds 1 function (process, 0.5/30.0 above under
  // small.lcov); sample.ts holds TS functions with no numeric crap. So the
  // line reads checked 1, above 1, with not_checked_files 1 as the LAST key.
  const r18 = (await mod.measure({ cwd: FIX, mode: "files",
    files: [join(FIX, "god.py"), join(FIX, "sample.ts")], coverage: [join(COV, "small.lcov")] })).report;
  const line18 = r18.reference.lines[0];
  ok("not_checked_files is 1 and last",
    line18.not_checked_files === 1 &&
    JSON.stringify(Object.keys(line18)) === JSON.stringify(["id", "name", "reference", "status", "checked", "above", "not_checked_files"]),
    JSON.stringify(line18));
  ok("checked still counts Python only", line18.checked === 1 && line18.above === 1);
  ok("no candidate for sample.ts (section 18)",
    r18.reference.candidates.every((c) => !c.file.endsWith(".ts")),
    JSON.stringify(r18.reference.candidates.map((c) => c.file)));
  const text18 = mod.referenceBlock(r18);
  ok("text states Python-only limit",
    text18.includes("reference: crap covers Python files only; 1 measured file(s) not checked") &&
    /^reference: crap \d+ above of \d+$/m.test(text18), JSON.stringify(text18.split("\n")));
  const md18 = mod.markdownReport(r18, FIX);
  const refSec = md18.slice(md18.indexOf("## Reference lines"));
  ok("markdown states Python-only limit",
    md18.indexOf("## Reference lines") > md18.indexOf("## Results") &&
    refSec.includes("Python files only") && refSec.includes("1 measured non-Python file(s) not checked"));
  // negatives: Python-only scope, and no coverage at all
  const r18py = (await mod.measure({ cwd: FIX, mode: "files",
    files: [join(FIX, "god.py")], coverage: [join(COV, "small.lcov")] })).report;
  ok("Python-only scope has no not_checked_files",
    !("not_checked_files" in r18py.reference.lines[0]) &&
    !mod.referenceBlock(r18py).includes("covers Python files only"));
  const r18na = (await mod.measure({ cwd: FIX, mode: "files",
    files: [join(FIX, "god.py"), join(FIX, "sample.ts")] })).report;
  const line18na = r18na.reference.lines[0];
  ok("na line has no not_checked_files",
    line18na.status === "na" && line18na.na_reason.startsWith("no coverage file: pass --coverage FILE") &&
    !("not_checked_files" in line18na) &&
    JSON.stringify(Object.keys(line18na)) === JSON.stringify(["id", "name", "reference", "status", "checked", "above", "na_reason"]),
    JSON.stringify(line18na));
  // tool and parameter descriptions say it plainly
  const calls18 = {};
  mod.default({ registerTool: (t) => { calls18.tool = t; }, registerCommand: () => {} });
  ok("tool description says Python files only",
    calls18.tool.description.includes("Python files only"));
  const covParam = calls18.tool.parameters.properties.coverage;
  const covDesc = covParam.description !== undefined ? covParam.description : JSON.stringify(covParam);
  ok("coverage param says Python files only", covDesc.includes("Python files only"), covDesc.slice(0, 120));
} catch (e) { ok("section 18 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 19. remeasure of an abs-SF candidate repeats scope and params (no --base leak)
try {
  // The section 17 setup again: staged TMP/pkg/god.py with an absolute
  // foreign SF. Remeasure must list the coverage path exactly as given and
  // Remeasure must not carry the --base flag in params or command.
  const tmp = mkdtempSync(join(tmpdir(), "slop-cov-"));
  try {
    mkdirSync(join(tmp, "pkg"), { recursive: true });
    const staged = join(tmp, "pkg", "god.py");
    cpSync(join(FIX, "god.py"), staged);
    const da = [];
    for (let i = 1; i <= 13; i++) da.push("DA:" + i + ",1");
    for (let i = 14; i <= 26; i++) da.push("DA:" + i + ",0");
    const absCov = join(tmp, "abs.lcov");
    writeFileSync(absCov, "TN:absolute SF\nSF:/other/root/pkg/god.py\n" + da.join("\n") + "\nend_of_record\n");
    const r19 = (await mod.measure({ cwd: tmp, mode: "files", files: [staged], coverage: [absCov] })).report;
    const c19 = r19.reference.candidates;
    const rm19 = r19.reference.remeasure;
    ok("remeasure lists coverage as given",
      c19.length === 1 && JSON.stringify(rm19.params.coverage) === JSON.stringify([absCov]),
      c19.length ? JSON.stringify(rm19.params) : "no candidates");
    ok("no --base leak in remeasure",
      c19.length === 1 && !("base" in rm19.params) && !rm19.command.includes("--base"),
      c19.length ? rm19.command : "no candidates");
    ok("abs-SF run: no candidate carries remeasure",
      c19.every((x) => !("remeasure" in x)));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
} catch (e) { ok("section 19 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 20. an absolute SF key names the measured file by another path: the file is
// reached through a symlinked dir (as /tmp and $TMPDIR are on macOS, or a
// symlinked checkout) and lies outside --base, so only a realpath comparison
// can match it. Fails on both OSes before analyze.py compared realpaths.
try {
  const tmp = mkdtempSync(join(tmpdir(), "slop-cov-"));
  try {
    const real = join(tmp, "real"), link = join(tmp, "link"), base = join(tmp, "elsewhere");
    mkdirSync(real); mkdirSync(base);
    symlinkSync(real, link);
    cpSync(join(FIX, "god.py"), join(real, "god.py"));
    const lcov = join(tmp, "abs.lcov");
    writeFileSync(lcov, readFileSync(join(COV, "small.lcov"), "utf8").replace(/^SF:god\.py$/m, `SF:${realpathSync(real)}/god.py`));
    const j20 = py(["--coverage", lcov, "--base", base, join(link, "god.py")]);
    ok("absolute SF key matches the same file through a symlink", j20.files[0].coverage_matched === true &&
      fn(j20, "process").coverage === 0.5, JSON.stringify([j20.files[0].coverage_matched, fn(j20, "process")?.coverage]));
    const other = join(tmp, "other.lcov");
    writeFileSync(other, readFileSync(lcov, "utf8").replace(`SF:${realpathSync(real)}/god.py`, `SF:${realpathSync(base)}/god.py`));
    ok("absolute SF key for a different file still does not match",
      py(["--coverage", other, "--base", base, join(link, "god.py")]).files[0].coverage_matched === false);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
} catch (e) { ok("section 20 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }
console.log(`\n--- ${pass} pass, ${fail} fail ---`);
if (fail) process.exit(1);
