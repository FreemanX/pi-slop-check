// Standalone: slop must work with only node, git, python3, npx, sh/bash and
// coreutils on PATH. The PATH bins below are temp dirs of symlinks to those
// tools only; where node is a wrapper script it also
// needs printenv, whoami, hostname and pgrep. ASCII only: the non-ASCII file
// name is "\u00fc.py". npx may need network: the test inherits https_proxy
// from the environment when set, and never writes it into a file.
import { EXT, FIX } from "./_env.mjs";
import { mod } from "./_env.mjs";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let pass = 0, fail = 0;
const ok = (n, c, x = "") => { c ? pass++ : fail++; console.log(c ? "PASS" : "FAIL", n, c ? "" : String(x).slice(0, 300)); };
const ORIG_PATH = process.env.PATH ?? "";
const whichOrNull = (name) => {
  for (const d of ORIG_PATH.split(":")) { const p = join(d, name); if (d && existsSync(p)) return p; }
  return null;
};
const pyVersion = (p) => { try { return execFileSync(p, ["-c", "import sys;print('%d.%d' % sys.version_info[:2])"], { encoding: "utf8" }).trim(); } catch { return ""; } };
const GIT = whichOrNull("git");
const PY = whichOrNull("python3");
const TOUCH = whichOrNull("touch");
if (!GIT || !PY || !TOUCH) { console.log("--- skipped standalonetest: needs git, python3 and touch on PATH ---"); process.exit(0); }
const ANALYZE = `${EXT}/analyze.py`;
const UMLAUT = "\u00fc.py";
const git = (args, cwd) => execFileSync(GIT, args, { cwd, encoding: "utf8" });
const runPy = (interp, args) => JSON.parse(execFileSync(interp, ["-W", "ignore", ANALYZE, ...args], { encoding: "utf8" }));

function which(name) {
  for (const d of ORIG_PATH.split(":")) {
    const p = join(d, name);
    if (existsSync(p)) return p;
  }
  throw new Error(`no ${name} on original PATH`);
}
function makeBin(entries) {
  const dir = mkdtempSync(join(tmpdir(), "slop-standalone-bin-"));
  for (const [name, target] of entries) symlinkSync(target, join(dir, name));
  return dir;
}
function binWithTools({ python3 = true } = {}) {
  const entries = [["node", which("node")], ["git", which("git")], ["sh", which("sh")], ["bash", which("bash")],
    ["env", which("env")]];
  // Only a wrapper-script node needs these; a minimal Linux image may lack pgrep (procps).
  for (const c of ["printenv", "whoami", "hostname", "pgrep"]) if (whichOrNull(c)) entries.push([c, which(c)]);
  if (whichOrNull("npx")) entries.push(["npx", which("npx")]);
  for (const c of ["ls", "cp", "mkdir", "rm", "cat", "mv", "ln", "touch", "chmod", "grep", "sed", "awk", "sort", "head", "tail", "mktemp", "uname", "tr", "date"])
    entries.push([c, which(c)]);
  if (python3) entries.push(["python3", PY]);
  return makeBin(entries);
}
function binWithFake(bin, name, marker, target) {
  rmSync(join(bin, name), { force: true });
  writeFileSync(join(bin, name), `#!/bin/sh\n${TOUCH} ${marker}\nexec ${target} "$@"\n`);
  chmodSync(join(bin, name), 0o755);
}
// measure() that never throws: a failed measure is a FAIL ok(), not a crashed file.
async function measureCatch(opts) {
  try { const r = await mod.measure(opts); return { report: r.report, analyzerErrors: r.analyzerErrors ?? [], error: "" }; }
  catch (e) { return { report: { files: [], scope: {}, directives: { honored: -1, not_honored: [] }, reference: { lines: [], survivors: [], mut_forms: [] } }, analyzerErrors: [], error: String(e?.message ?? e) }; }
}
async function withPath(dir, fn) {
  const saved = process.env.PATH;
  process.env.PATH = dir;
  try { return await fn(); } finally { process.env.PATH = saved; }
}
async function throwsWith(fn) {
  try { await fn(); return ""; } catch (e) { return String(e?.message ?? e); }
}

// ---------- interpreter selection ----------
{
  const marker = join(tmpdir(), `slop-standalone-py-${process.pid}.marker`);
  const bin = binWithTools({ python3: true });
  binWithFake(bin, "python3", marker, PY);
  const r = await withPath(bin, async () => measureCatch({ cwd: FIX, mode: "files", files: [`${FIX}/god.py`] }));
  ok("python3 used when on PATH", existsSync(marker));
  ok("python3 measures .py files", r.report?.files_scanned === 1, r.error || JSON.stringify(r.report?.files_scanned));
}
{
  const bin = binWithTools({ python3: false });
  const msg = await withPath(bin, async () => throwsWith(
    () => mod.measure({ cwd: FIX, mode: "files", files: [`${FIX}/god.py`] })));
  ok("no interpreter: .py rejected naming python3", /python3/.test(msg), msg.slice(0, 200));
  const r = await withPath(bin, async () => measureCatch({ cwd: FIX, mode: "files", files: [`${FIX}/sample.ts`] }));
  ok("no interpreter: .ts scope still works", r.report?.files_scanned === 1, r.error || JSON.stringify(r.report?.files_scanned));
}
// No npx: the Python rules cannot run, and the report says so instead of
// silently reporting zero rule hits.
{
  const bin = binWithTools({ python3: true });
  rmSync(join(bin, "npx"), { force: true });
  const r = await withPath(bin, async () => measureCatch({ cwd: FIX, mode: "files", files: [`${FIX}/god.py`] }));
  ok("no npx: report warns ast-grep unavailable", (r.report?.warnings ?? []).some((w) => /ast-grep unavailable/.test(w)),
    r.error || JSON.stringify(r.report?.warnings));
}
// An installed ast-grep is used directly (no npx, no network per run).
// Catches: always going through npx, which fails offline even with ast-grep installed.
{
  const bin = binWithTools({ python3: true });
  rmSync(join(bin, "npx"), { force: true });
  const hit = JSON.stringify({ file: `${FIX}/god.py`, ruleId: "fake-installed-rule", severity: "warning", range: { start: { line: 0 }, end: { line: 0 } } });
  writeFileSync(join(bin, "ast-grep"), `#!/bin/sh\necho '${hit}'\n`);
  chmodSync(join(bin, "ast-grep"), 0o755);
  ok("installed ast-grep is the command", JSON.stringify(mod.astGrepCommand((n) => n === "ast-grep")) === JSON.stringify(["ast-grep", []]));
  ok("without it, npx fetches @ast-grep/cli", JSON.stringify(mod.astGrepCommand(() => false)) === JSON.stringify(["npx", ["-y", "-p", "@ast-grep/cli", "ast-grep"]]));
  const r = await withPath(bin, async () => measureCatch({ cwd: FIX, mode: "files", files: [`${FIX}/god.py`] }));
  ok("installed ast-grep: no warning, its hit counted", !(r.report?.warnings ?? []).some((w) => /ast-grep unavailable/.test(w)) && JSON.stringify(r.report ?? {}).includes("fake-installed-rule"),
    r.error || JSON.stringify(r.report?.warnings));
}
// except* needs Python 3.11+: it counts like except there, and is a per-file
// syntax error on older Pythons (the sibling is still measured).
{
  const tmp = mkdtempSync(join(tmpdir(), "slop-standalone-star-"));
  writeFileSync(join(tmp, "star.py"), "def f(x):\n    try:\n        return x\n    except* ValueError:\n        return 0\n");
  const is311 = /^3\.(1[1-9]|[2-9]\d)$/.test(pyVersion(PY));
  if (is311) {
    writeFileSync(join(tmp, "except.py"), "def f(x):\n    try:\n        return x\n    except ValueError:\n        return 0\n");
    const b = runPy(PY, [join(tmp, "except.py")]);
    const c = runPy(PY, [join(tmp, "star.py")]);
    ok("except* counts like except (same CC/cog)", b.functions[0].cc === c.functions[0].cc && b.functions[0].cog === c.functions[0].cog, JSON.stringify([b.functions[0], c.functions[0]]));
  } else {
    const star = await measureCatch({ cwd: tmp, mode: "files", files: [join(tmp, "star.py"), `${FIX}/god.py`] });
    ok("except* file is a per-file syntax error under older python3, sibling still measured",
      star.analyzerErrors.some((e) => e.file.endsWith("star.py") && /syntax error/.test(e.error)) &&
      star.report.files.some((f) => f.file.endsWith("god.py")), JSON.stringify(star.analyzerErrors));
  }
}

// ---------- git commit targets, under a PATH with only standalone tools ----------
const repo = mkdtempSync(join(tmpdir(), "slop-standalone-git-"));
const D_PY = join(repo, "d.py");
git(["init", "-q"], repo);
git(["symbolic-ref", "HEAD", "refs/heads/main"], repo); // not `init -b`: that needs git 2.28+
git(["config", "commit.gpgsign", "false"], repo);
git(["config", "user.email", "t@example.com"], repo);
git(["config", "user.name", "T"], repo);
mkdirSync(join(repo, "sub"));
writeFileSync(join(repo, "a.py"), "def alpha(n):\n    if n > 0:\n        return 1\n    return 0\n");
writeFileSync(join(repo, "keep.py"), "def keep():\n    return 1\n");
writeFileSync(D_PY, "def f(xs):\n    # slop ignore[for-range-len]\n    for i in range(len(xs)):\n        print(xs[i])\n    return xs\n");
git(["add", "."], repo);
git(["commit", "-qm", "root"], repo);
const c1 = git(["rev-parse", "HEAD"], repo).trim();
writeFileSync(join(repo, "a.py"), "def alpha(n):\n    if n > 1:\n        return 2\n    return 0\n");
writeFileSync(join(repo, "b.py"), "def b():\n    return 2\n");
writeFileSync(join(repo, UMLAUT), "def umlaut():\n    return 3\n");
writeFileSync(D_PY, readFileSync(D_PY, "utf8") + "\n\ndef added(xs):\n    return len(xs)\n");
git(["add", "."], repo);
git(["commit", "-qm", "second"], repo);
const c2 = git(["rev-parse", "HEAD"], repo).trim();
writeFileSync(D_PY, readFileSync(D_PY, "utf8") +
  "\n\ndef g(xs):\n    # slop ignore[for-range-len]\n    for i in range(len(xs)):\n        print(xs[i])\n    return xs\n");
git(["add", "."], repo);
git(["commit", "-qm", "new ignore"], repo);
const c3 = git(["rev-parse", "HEAD"], repo).trim();
git(["checkout", "-qb", "feat", c2], repo);
writeFileSync(join(repo, "branch.py"), "def branch():\n    return 4\n");
git(["add", "."], repo);
git(["commit", "-qm", "branch"], repo);
git(["checkout", "-q", "main"], repo);
git(["merge", "-q", "--no-ff", "feat", "-m", "merge"], repo);
const merge = git(["rev-parse", "HEAD"], repo).trim();
const standaloneBin = binWithTools({ python3: true });
{
  const r2 = await withPath(standaloneBin, async () => measureCatch({ cwd: repo, mode: "commit", commit: c2 }));
  const names = r2.report.files.map((f) => f.file).sort();
  ok("git commit: changed files only", JSON.stringify(names) === JSON.stringify(["a.py", "b.py", "d.py", UMLAUT]), JSON.stringify(names));
  ok("git commit: files_scanned is the changed count", r2.report.files_scanned === 4, JSON.stringify(r2.report.files_scanned));
  ok("git commit: scope commit is the full hash", r2.report.scope.commit === c2, JSON.stringify(r2.report.scope.commit));
  ok("git commit: base directives honored", r2.report.directives.base_checked === true && r2.report.directives.honored === 1 &&
    r2.report.directives.not_honored.length === 0, JSON.stringify(r2.report.directives));
  const r1 = await withPath(standaloneBin, async () => measureCatch({ cwd: repo, mode: "commit", commit: c1 }));
  ok("git root commit: only root files", JSON.stringify(r1.report.files.map((f) => f.file).sort()) === JSON.stringify(["a.py", "d.py", "keep.py"]),
    JSON.stringify(r1.report.files.map((f) => f.file)));
  const rm = await withPath(standaloneBin, async () => measureCatch({ cwd: repo, mode: "commit", commit: merge }));
  ok("git merge commit: measured against its first parent", JSON.stringify(rm.report.files.map((f) => f.file)) === JSON.stringify(["branch.py"]),
    JSON.stringify(rm.report.files.map((f) => f.file)));
  ok("git merge commit: scope commit is the merge hash", rm.report.scope.commit === merge, JSON.stringify(rm.report.scope.commit));
  const r3 = await withPath(standaloneBin, async () => measureCatch({ cwd: repo, mode: "commit", commit: c3 }));
  ok("git commit: new ignore not honored", r3.report.directives.not_honored.length === 1, JSON.stringify(r3.report.directives));
  ok("git commit: old ignore still honored", r3.report.directives.honored === 1, JSON.stringify(r3.report.directives));
  const rSub = await withPath(standaloneBin, async () => measureCatch({ cwd: join(repo, "sub"), mode: "commit", commit: c2 }));
  ok("git commit: works from a subdirectory of the repo", rSub.report.files_scanned === 4, JSON.stringify(rSub.report.files_scanned));
  const rShort = await withPath(standaloneBin, async () => measureCatch({ cwd: repo, mode: "commit", commit: c2.slice(0, 7) }));
  ok("git commit: short hash works", rShort.report.files_scanned === 4, JSON.stringify(rShort.report.files_scanned));
  const unknown = await withPath(standaloneBin, async () => throwsWith(
    () => mod.measure({ cwd: repo, mode: "commit", commit: "0123456789abcdef0123456789abcdef01234567" })));
  ok("unknown commit: names the git repository", /not found in a git repository/.test(unknown), unknown.slice(0, 200));
}

// ---------- unsupported target type: an unsupported id fails with one clear message ----------
{
  const msg = await withPath(standaloneBin, async () => throwsWith(
    () => mod.toolScope({ target: "not-a-target" }, repo)));
  ok("unsupported id fails naming the supported targets",
    /don't know what/.test(msg) && /commit hash/.test(msg) && /directory/.test(msg) && /files/.test(msg),
    msg.slice(0, 300));
  const msg2 = (() => { try { mod.parseCommandArgs("not-a-target", repo); return ""; } catch (e) { return String(e.message); } })();
  ok("unsupported id via /slop args fails naming the supported targets",
    /don't know what/.test(msg2) && /commit hash/.test(msg2) && /directory/.test(msg2) && /files/.test(msg2), msg2.slice(0, 300));
}

// ---------- LCOV, directory, mixed scopes without other tools ----------
{
  const cov = await withPath(standaloneBin, async () => measureCatch({ cwd: FIX, mode: "files",
    files: [`${FIX}/god.py`], coverage: [`${FIX}/coverage/small.lcov`] }));
  const crap = cov.report.reference.lines.find((l) => l.id === "crap");
  ok("LCOV coverage works with standalone tools", crap && crap.checked > 0 && crap.status !== "na", JSON.stringify(crap));
  const dir = await withPath(standaloneBin, async () => measureCatch({ cwd: FIX, mode: "path", path: FIX, includeTests: true }));
  ok("directory scope works with standalone tools", dir.report.files_scanned > 0, JSON.stringify(dir.report.files_scanned));
  const mixed = await withPath(standaloneBin, async () => measureCatch({ cwd: FIX, mode: "files",
    files: [`${FIX}/god.py`, `${FIX}/sample.ts`] }));
  ok("mixed .py + .ts files work with standalone tools", mixed.report.files_scanned === 2, JSON.stringify(mixed.report.files_scanned));
}

// ---------- mutation with a python3 test command ----------
{
  const tmp = mkdtempSync(join(tmpdir(), "slop-standalone-mut-"));
  writeFileSync(join(tmp, "calc.py"),
    "def classify(n):\n    if n > 1:\n        return 1\n    return 0\n\n\ndef unused(n):\n    return n + 0\n");
  writeFileSync(join(tmp, "check.py"),
    "import calc\nassert calc.classify(1) == 0\nassert calc.classify(2) == 1\n");
  const lcovLines = ["TN:", "SF:calc.py", "DA:1,1", "DA:2,1", "DA:3,1", "DA:4,1", "DA:6,1", "DA:7,1", "end_of_record", ""];
  writeFileSync(join(tmp, "cov.lcov"), lcovLines.join("\n"));
  // `-c` sets sys.path[0] to the cwd (the overlay), so the mutant is imported
  // on every Python, not only 3.11+ (PYTHONSAFEPATH). A `python3 check.py`
  // test command would need Python 3.11 or newer for the same reason.
  const r = await withPath(standaloneBin, async () => measureCatch({ cwd: tmp, mode: "files",
    files: [join(tmp, "calc.py")], coverage: [join(tmp, "cov.lcov")],
    mutate: true, testCommand: "python3 -c \"import check\"" }));
  const line = r.report.reference.lines.find((l) => l.id === "mut");
  // classify: gt-ge, the `1` in `n > 1`, `return 1`, `return 0` (4 killed);
  // unused: add-sub and the `0` in `n + 0` (2 survived, never called by check).
  ok("mutation with standalone tools: 4 mutants killed", line && line.checked === 6 &&
    r.report.reference.survivors.length === 2 &&
    (r.report.reference.mut_forms.find((f) => f.function === "classify")?.killed === 4), JSON.stringify(line));
  ok("mutation with standalone tools: 2 mutants survived", r.report.reference.survivors.length === 2,
    JSON.stringify(r.report.reference.survivors));
  ok("mutation with standalone tools: mut line is above", line && line.status === "above", JSON.stringify(line));
}

console.log(`\n--- ${pass} pass, ${fail} fail ---`);
if (fail) process.exit(1);
