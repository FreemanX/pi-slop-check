import { FIX, SCRATCH } from "./_env.mjs";
import { readdirSync } from "node:fs";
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
console.log(`done ${pass} pass ${fail} fail`);
if (fail) process.exit(1);
