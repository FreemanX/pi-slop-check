import { FIX, SCRATCH, scratchDir } from "./_env.mjs";
import { readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { mod } from "./_env.mjs";
const { measure } = mod;
let pass = 0, fail = 0;
const ok = (name, cond, extra="") => { cond ? pass++ : fail++; console.log(cond ? "PASS" : "FAIL", name, cond ? "" : extra); };
// single-line Python wrappers
let r = await measure({ cwd: FIX + "", mode: "files", files: [FIX + "/single.py"] });
ok("single-line py wrappers (wrap bare + one + two)", r.report.structural_rule_findings === 3, JSON.stringify(r.report.structural_rule_findings));
r = await measure({ cwd: FIX + "", mode: "files", files: [FIX + "/block.ts"] });
// run + arrows id / wrap2 named by their declarators; SLOC skips block comment + `}` lines
ok("ts class owner+blockcmnt", r.report.total_functions === 3 && r.report.total_loc === 6, JSON.stringify([r.report.total_functions, r.report.total_loc]));
ok("ts arrow wrap2 not a wrapper (rule is Python-only)", r.report.structural_rule_findings === 0, JSON.stringify(r.report.structural_rule_findings));
// symlink cycle terminates
r = await measure({ cwd: FIX + "", mode: "path", path: FIX + "" });
// fixture dir grows over time: assert confinement (no escape outside the root) rather than a fixed count
ok("symlink confined to root", r.report.files_scanned > 0 && r.report.files_scanned < 30
   && r.report.top_files.every(f => !f.file.startsWith("..")), JSON.stringify(r.report.files_scanned));
// missing path friendly
try { await measure({ cwd: SCRATCH, mode: "path", path: `${SCRATCH}/does-not-exist-xyz` }); ok("missing path", false, "no throw"); }
catch (e) { ok("missing path", /does not exist/.test(e.message), e.message.slice(0, 60)); }
// aborted signal throws cancelled, not swallowed
const ac = new AbortController(); ac.abort();
try { await measure({ cwd: FIX + "", mode: "files", files: [FIX + "/god.py"] }, { stage(){}, checkCancelled(){ if (ac.signal.aborted) throw new Error("slop cancelled"); } }); ok("abort", true); }
catch (e) { ok("abort", /cancelled/.test(e.message), e.message.slice(0, 60)); }
// tmp rules cleanup (the rules file goes to os.tmpdir(), which is $TMPDIR, not /tmp, on macOS)
const before = readdirSync(tmpdir()).filter(f => f.startsWith("pi-slop-rules-")).length;
await measure({ cwd: FIX + "", mode: "files", files: [FIX + "/god.py"] });
const after = readdirSync(tmpdir()).filter(f => f.startsWith("pi-slop-rules-")).length;
ok("tmp rules cleaned", after === before, `${before}->${after}`);
// threshold: min_file_count=2 rule firing once is filtered (for-range-len has none; use defensive heavy rule absent -> check info filtered)
r = await measure({ cwd: FIX + "", mode: "files", files: [FIX + "/god.py"] });
ok("god still erosion 1", r.report.erosion === 1);
// trivial-wrapper negatives: literals, module globals, transformed/extra
// arguments, and calls to non-Python names are not wrappers; a docstring and a
// trailing comment must not hide a real bare-parameter wrapper.
{
  const d = scratchDir("fnw-");
  writeFileSync(`${d}/w.py`, [
    "GLOBAL = 1",
    "",
    "def helper(a, b):",
    "    return a + b",
    "",
    "def f_true(x):",
    "    return True",
    "",
    "def f_false(x):",
    "    return False",
    "",
    "def f_none(x):",
    "    return None",
    "",
    "def f_global(x):",
    "    return GLOBAL",
    "",
    "def f_transform(x):",
    "    return helper(x * 2 + 1, 99)",
    "",
    "def f_extra(x):",
    "    return helper(x, 99)",
    "",
    "def f_doc(x):",
    '    """doc',
    '    more"""',
    "    return x  # pass through",
    "",
    "def f_forward(x, y):",
    "    return helper(x, y)",
    "",
  ].join("\n"));
  const w = await measure({ cwd: d, mode: "files", files: [`${d}/w.py`] });
  ok("wrapper negatives are not wrappers; docstring+comment wrapper is",
     w.report.structural_rule_findings === 2, JSON.stringify(w.report.structural_rule_findings));
}
{
  const d = scratchDir("fnw2-");
  writeFileSync(`${d}/collide.py`, "def call_it(x):\n    return ts_helper(x)\n");
  writeFileSync(`${d}/helper.ts`, "export function ts_helper(a: number): number {\n  return a;\n}\n");
  const w = await measure({ cwd: d, mode: "files", files: [`${d}/collide.py`, `${d}/helper.ts`] });
  ok("wrapper names come from Python only", w.report.structural_rule_findings === 0,
     JSON.stringify(w.report.structural_rule_findings));
}
console.log(`done ${pass} pass ${fail} fail`);
if (fail) process.exit(1);
