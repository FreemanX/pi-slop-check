// Tree-sitter languages (C / C++ / Rust / TS / JS): hand-computed CC, cog, SLOC,
// naming, clones, test filtering, unreadable-file handling.
import { ANALYZER, FIX, mod, scratchDir } from "./_env.mjs";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
let pass = 0, fail = 0;
const ok = (n, c, x = "") => { c ? pass++ : fail++; console.log(c ? "PASS" : "FAIL", n, c ? "" : x); };
const N = `${FIX}/native/`;
const fn = (r, name) => r.report.top_eroded.find((f) => f.name === name);
const all = await mod.measure({ cwd: N, mode: "path", path: N, topN: 20, includeTests: true });

// Rules. CC: 1 + if + else-if + switch + for + && + while + ternary = 8
// (case arms add nothing). SLOC excludes comment-only, blank and `}`-only lines.
ok("C: classify CC 8 (case arms not counted)", fn(all, "classify")?.cc === 8, JSON.stringify(fn(all, "classify")));
ok("C: classify SLOC 14 (no comment/blank/punctuation-only lines)", fn(all, "classify")?.sloc === 14, JSON.stringify(fn(all, "classify")?.sloc));
ok("C: classify cog 10", fn(all, "classify")?.cog === 10, JSON.stringify(fn(all, "classify")?.cog));
// C++: 1 + if + || = 3 ; apply = 1 + catch + lambda's ternary = 3
ok("C++: method CC 3", fn(all, "area")?.cc === 3, JSON.stringify(fn(all, "area")));
ok("C++: apply absorbs nested lambda (CC 3)", fn(all, "apply")?.cc === 3, JSON.stringify(fn(all, "apply")));
ok("C++: lambdas are not separate functions", !all.report.top_eroded.some((f) => /lambda/.test(f.name)), JSON.stringify(all.report.top_eroded.map((f) => f.name)));
ok("C++: method SLOC 4", fn(all, "area")?.sloc === 4, JSON.stringify(fn(all, "area")?.sloc));
// Rust: 1 + match + if + && = 4 (arms add nothing) ; total = 1 + for + if = 3
ok("Rust: step CC 4 (match arms not counted)", fn(all, "step")?.cc === 4, JSON.stringify(fn(all, "step")));
ok("Rust: step is a method of Counter", all.report.top_eroded.some((f) => f.name === "step"));
ok("Rust: total CC 3", all.report.top_eroded.some((f) => f.name === "total" && f.cc === 3 && f.file.endsWith(".rs")));

// TS/JS (TypeScript/JavaScript tables)
const F = `${FIX}/`;
const ts = await mod.measure({ cwd: F, mode: "files", files: [F + "sample.ts", F + "ui.js", N + "cb.ts"], topN: 20 });
ok("TS: findMatches CC 4 (for-of + if + else-if), cog 6", fn(ts, "findMatches")?.cc === 4 && fn(ts, "findMatches")?.cog === 6, JSON.stringify(fn(ts, "findMatches")));
ok("JS: renderList CC 3, SLOC 6 (`}` lines excluded)", fn(ts, "renderList")?.cc === 3 && fn(ts, "renderList")?.sloc === 6, JSON.stringify(fn(ts, "renderList")));
ok("JS: arrow named by its declarator (fmt, CC 2)", fn(ts, "fmt")?.cc === 2, JSON.stringify(fn(ts, "fmt")));
const cbNames = ts.report.top_eroded.filter((f) => f.file.endsWith("cb.ts")).map((f) => f.name).sort();
ok("TS: unnamed callbacks are not functions; `const pick = ...filter(cb)` names cb", JSON.stringify(cbNames) === '["pick","total"]', JSON.stringify(cbNames));
ok("TS: total absorbs its callback's ternary (CC 2)", fn(ts, "total")?.cc === 2 && fn(ts, "pick")?.cc === 2, JSON.stringify([fn(ts, "total"), fn(ts, "pick")]));

// TSX / JSX (same TS/JS tables)
const J = `${FIX}/jsx/`;
const jsx = await mod.measure({ cwd: J, mode: "path", path: J, topN: 20 });
const list = fn(jsx, "List"), button = fn(jsx, "Button");
ok("TSX: List CC 4 (if + && + ternary in unnamed callback), cog 3, SLOC 8", list?.cc === 4 && list?.cog === 3 && list?.sloc === 8, JSON.stringify(list));
ok("JSX: Button CC 4 (2 ternaries + ||), SLOC 6", button?.cc === 4 && button?.sloc === 6, JSON.stringify(button));
ok("JSX: arrow named by declarator (Wrapped CC 1); JSX callbacks not functions", JSON.stringify(jsx.report.top_eroded.map((f) => f.name).sort()) === '["Button","List","Wrapped"]', JSON.stringify(jsx.report.top_eroded.map((f) => f.name)));
ok("TSX/JSX file SLOC 10 + 7", jsx.report.total_loc === 17, JSON.stringify(jsx.report.total_loc));
ok("TSX: List.test.tsx skipped by default", !jsx.report.top_eroded.some((f) => f.name === "testOnly"));

// Unreadable input: minor errors measured with a warning; mostly unreadable skipped and listed
const bad = await mod.measure({ cwd: N, mode: "files", files: [N + "macro.cpp", N + "garbage.cpp"], topN: 20 });
ok("partly unreadable file measured (4 functions)", bad.report.total_functions === 4 && bad.report.files_scanned >= 1, JSON.stringify([bad.report.total_functions, bad.report.files_scanned]));
const badMd = mod.markdownReport(bad.report, N);
ok("report warns about partly unreadable file", /1 file\(s\) contained syntax the parser could not fully read/.test(badMd));
ok("report lists skipped file with its unreadable share", /1 file\(s\) skipped: .*garbage\.cpp \(100% unreadable/.test(badMd), badMd.split("\n").filter((l) => /Warnings/.test(l)).join(" | "));
ok("skipped file contributes nothing", !bad.report.top_eroded.some((f) => f.file.endsWith("garbage.cpp")));

// clones: the two C loops are structurally identical under renaming
const dup = await mod.measure({ cwd: N, mode: "files", files: [N + "dup.c"] });
ok("C: renamed duplicate functions are clones", dup.report.clone_loc > 0 && dup.report.verbosity > 0.5, JSON.stringify([dup.report.clone_loc, dup.report.verbosity]));

// test filtering: CamelCase C++ test file skipped by default
const noTests = await mod.measure({ cwd: N, mode: "path", path: N, topN: 20 });
ok("C++: BufferTest.cpp skipped by default", !noTests.report.top_eroded.some((f) => f.name === "test_only"));
ok("C++: BufferTest.cpp measured with --include-tests", all.report.top_eroded.some((f) => f.name === "test_only"));

// language detection + report text
{
  const { writeFileSync, rmSync } = await import("node:fs");
  const T = scratchDir("slop-native-exts-");
  const exts = [".c", ".h", ".cc", ".cpp", ".cxx", ".c++", ".hh", ".hpp", ".hxx", ".rs", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"];
  const files = exts.map((e, i) => {
    const f = `${T}/f${i}${e}`;
    const src = e === ".rs" ? "fn f(a: i32) -> i32 { if a > 0 { a } else { 0 } }\n"
      : /\.[mc]?[jt]sx?$/.test(e) ? "function f(a) { if (a > 0) return a; return 0; }\n"
      : "int f(int a) { if (a > 0) return a; return 0; }\n";
    writeFileSync(f, src);
    return f;
  });
  const r = await mod.measure({ cwd: T, mode: "files", files });
  ok("every tree-sitter extension is measured", r.report.files_scanned === exts.length && r.report.total_functions === exts.length,
     JSON.stringify([r.report.files_scanned, r.report.total_functions]));
  ok("each tiny function has CC 2", r.report.top_eroded.every((f) => f.cc === 2), JSON.stringify(r.report.top_eroded.map((f) => f.cc)));
  rmSync(T, { recursive: true, force: true });
}
ok("report lists new languages", /C, C\+\+, Rust/.test(mod.markdownReport(all.report, N)));

// deeply nested expressions: the analyzer must not overflow its call stack,
// and one pathological file must not stop its siblings from being measured.
{
  const T = scratchDir("slop-native-deep-");
  const deep = `${T}/deep.js`;
  const sibling = `${T}/sibling.js`;
  writeFileSync(deep, `function f(x) { return ${"x + ".repeat(5000)}0; }\n`);
  writeFileSync(sibling, "function g(a) { if (a > 0) return a; return 0; }\n");
  let out = "", err = "";
  try { out = execFileSync("node", [ANALYZER, deep, sibling], { encoding: "utf8" }); }
  catch (e) { err = String((e && e.stderr) || (e && e.message) || e); }
  ok("deep chained expression does not crash the analyzer", out !== "", err.slice(0, 200));
  const j = out === "" ? { files: [], functions: [], errors: [] } : JSON.parse(out);
  ok("deep expression: pathological file still measured", j.functions.some((f) => f.name === "f"), JSON.stringify(j.functions));
  ok("deep expression: sibling file analyzed cleanly", j.functions.some((f) => f.name === "g" && f.cc === 2) && j.errors.length === 0,
    JSON.stringify({ funcs: j.functions.map((f) => [f.name, f.cc]), errors: j.errors }));
}

// --files-json: a JSON array of paths is appended to the positional list.
{
  const T = scratchDir("slop-native-filesjson-");
  const a = `${T}/a.js`;
  const b = `${T}/b.js`;
  writeFileSync(a, "function fa(a) { if (a) return 1; return 0; }\n");
  writeFileSync(b, "function fb(b) { if (b) return 2; return 0; }\n");
  const list = `${T}/files.json`;
  writeFileSync(list, JSON.stringify([a, b]));
  const j = JSON.parse(execFileSync("node", [ANALYZER, "--files-json", list], { encoding: "utf8" }));
  ok("--files-json: every listed file analyzed", j.files.length === 2 && j.functions.some((f) => f.name === "fa") && j.functions.some((f) => f.name === "fb"),
    JSON.stringify(j.files));
  const j2 = JSON.parse(execFileSync("node", [ANALYZER, a, "--files-json", list], { encoding: "utf8" }));
  ok("--files-json: positional and listed files combine", j2.files.length === 3, JSON.stringify(j2.files.map((f) => f.file)));
  const run = (args) => { try { execFileSync("node", [ANALYZER, ...args], { encoding: "utf8" }); return { code: 0, err: "" }; }
    catch (e) { return { code: e.status, err: String((e && e.stderr) || "") }; } };
  const missing = run(["--files-json"]);
  ok("--files-json: missing value exits non-zero", missing.code !== 0 && /needs a path/.test(missing.err), JSON.stringify(missing));
  const notArray = `${T}/notarray.json`;
  writeFileSync(notArray, JSON.stringify({ files: [a] }));
  const bad = run(["--files-json", notArray]);
  ok("--files-json: non-array exits non-zero", bad.code !== 0 && /array of strings/.test(bad.err), JSON.stringify(bad));
  const unreadable = run(["--files-json", `${T}/absent.json`]);
  ok("--files-json: unreadable path exits non-zero", unreadable.code !== 0 && /cannot read/.test(unreadable.err), JSON.stringify(unreadable));
}

console.log(`\n--- ${pass} pass, ${fail} fail ---`);
if (fail) process.exit(1);
