// End-to-end: suppression comments added by the measured change are not
// honored; comments already in the base are. Real git repo, real commits.
import { mod, scratchDir } from "./_env.mjs";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
let pass = 0, fail = 0;
const ok = (n, c, x = "") => { c ? pass++ : fail++; console.log(c ? "PASS" : "FAIL", n, c ? "" : x); };
const REPO = `${scratchDir("slop-dir-e2e-")}/repo`;
const FIX = fileURLToPath(new URL("./fixtures/", import.meta.url));
const env = Object.fromEntries(execFileSync(FIX + "make_directive_repo.sh", [REPO], { encoding: "utf8" })
  .trim().split("\n").map((l) => l.split("=")));
const at = async (rev, extra = {}) => mod.measure({ cwd: REPO, mode: "commit", commit: rev, ...extra });
const nh = (r) => r.report.directives.not_honored.map((d) => `${d.file}:${d.line}${d.rules ? " " + d.rules : " func=" + d.func}`);
const scores = (r) => { const p = r.report; return { v: p.verbosity, e: p.erosion, cog: p.cog_erosion, flagged: p.verbosity_flagged_loc, rules: p.ast_grep_flagged_loc }; };

// 1. commit adds an ignore on a flagged line + a boundary in a high-CC function
const X = await at(env.X), Y = await at(env.Y);
console.log("  X", JSON.stringify(scores(X)), "not honored:", JSON.stringify(nh(X)));
console.log("  Y", JSON.stringify(scores(Y)));
ok("added directives do not move the score (X == Y)", JSON.stringify(scores(X)) === JSON.stringify(scores(Y)));
ok("both added directives listed as not honored", JSON.stringify(nh(X)) === JSON.stringify(["a.py:3 for-range-len", "a.py:8 func=dispatch"]), JSON.stringify(nh(X)));
ok("no directives honored in X", X.report.directives.honored === 0 && X.report.directives.base_checked === true);
ok("boundary sits in a high-CC function", X.report.top_eroded.some((f) => f.name === "dispatch" && f.cc > 10), JSON.stringify(X.report.top_eroded.map((f) => f.name + ":" + f.cc)));
// loophole really existed: with no base (files mode) the same file scores better
const tmp = scratchDir("slop-dir-post-");
writeFileSync(tmp + "/a.py", execFileSync("git", ["show", `${env.X}:a.py`], { cwd: REPO, encoding: "utf8" }));
const P = await mod.measure({ cwd: tmp, mode: "files", files: [tmp + "/a.py"] });
console.log("  X content, files mode (no base):", JSON.stringify(scores(P)), "honored:", P.report.directives.honored);
ok("without a base the same comments would hide findings", P.report.verbosity < X.report.verbosity && P.report.directives.honored === 2);

// 2. base already has a directive; the commit edits nearby code
const Z = await at(env.Z);
console.log("  Z honored:", Z.report.directives.honored, "not honored:", JSON.stringify(nh(Z)), "hits:", JSON.stringify(Z.hits.map((h) => h.rule_id)));
ok("pre-existing directive still honored after nearby edits", Z.report.directives.honored === 1 && nh(Z).length === 0 && !Z.hits.some((h) => h.rule_id === "for-range-len"));

// 3a. re-indent + move together with its code -> still the same directive
const W = await at(env.W);
ok("re-indented + moved directive still honored", W.report.directives.honored === 1 && nh(W).length === 0, JSON.stringify(nh(W)));
// 3b. laundering: copying an existing directive onto a duplicate line
const L = await at(env.L);
ok("copied directive: only the original is honored", L.report.directives.honored === 1 && JSON.stringify(nh(L)) === JSON.stringify(["c.py:9 for-range-len"]), JSON.stringify(nh(L)));
// 3c. editing the targeted line itself makes the directive new
const E = await at(env.E);
ok("directive on an edited line is not honored", E.report.directives.honored === 0 && JSON.stringify(nh(E)) === JSON.stringify(["c.py:3 for-range-len"]), JSON.stringify(nh(E)));

// 4. directive added by the commit itself, in a new file, is not honored
const S2 = await at(env.S2);
ok("directive from the measured commit is not honored", JSON.stringify(nh(S2)) === JSON.stringify(["s.py:3 for-range-len"]), JSON.stringify(nh(S2)));

// 5. report text
const md = mod.markdownReport(X.report, REPO);
ok("report lists not-honored directives", md.includes("## Directives added in this change (not honored)") && md.includes("`a.py:3`") && md.includes("function `dispatch`"));
ok("report does not explain how directives work", !/Lines marked with/.test(md) && !/boundary` function are excluded/.test(md) && !/slop ignore\[rule\]/.test(md));
const mdClean = mod.markdownReport(Y.report, REPO);
ok("no directive mention when none were found", !/suppression comment|Directives added/i.test(mdClean));
ok("files mode notes that origin could not be checked", /could not be checked whether they are new/.test(mod.markdownReport(P.report, tmp)));
rmSync(tmp, { recursive: true, force: true });
console.log(`\n--- ${pass} pass, ${fail} fail ---`);
if (fail) process.exit(1);
