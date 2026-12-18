// Bare /slop never measures anything implicitly: it shows the usage and, with
// a UI, asks what to measure (picker + value), then validates the answer like
// typed arguments. Tool and API calls without a target are errors.
import { NOREPO, isolateHome } from "./_env.mjs";
import { mod } from "./_env.mjs";
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
let pass = 0, fail = 0;
const ok = (n, c, x = "") => { c ? pass++ : fail++; console.log(c ? "PASS" : "FAIL", n, c ? "" : x); };

const HOME = isolateHome();
const PROJ = join(HOME, "proj");
mkdirSync(PROJ, { recursive: true });
const src = (name) => `def ${name}(a, b):\n    if a and b:\n        return a\n    return b\n`;
writeFileSync(join(PROJ, "a.py"), src("a")); writeFileSync(join(PROJ, "b.py"), src("b"));
const REPORTS = join(HOME, "slop-reports");

const calls = {};
mod.default({ registerTool: (t) => { calls.tool = t; }, registerCommand: (_n, c) => { calls.cmd = c; } });
const theme = { fg: (_c, s) => s, bold: (s) => s };
const nothingWritten = () => !(existsSync(REPORTS) && readdirSync(REPORTS).length);

/** Run /slop in print mode (no UI): output goes to stdout. */
async function printMode(args, cwd = NOREPO) {
  rmSync(REPORTS, { recursive: true, force: true });
  const lines = []; const orig = console.log; console.log = (...a) => lines.push(a.join(" "));
  try { await calls.cmd.handler(args, { cwd, hasUI: false, ui: { setWidget: () => {}, notify: () => { throw new Error("no UI"); }, theme } }); }
  finally { console.log = orig; }
  return lines.join("\n");
}

/** Run /slop with a UI whose picker and input answer as scripted. */
async function tui(args, choice, value, cwd = NOREPO) {
  rmSync(REPORTS, { recursive: true, force: true });
  const log = []; const asked = [];
  const ui = { setWidget: () => {}, notify: (t) => log.push(t), theme,
    select: async (title, options) => { asked.push({ title, options }); return choice; },
    input: async (title, hint) => { asked.push({ title, hint }); return value; } };
  await calls.cmd.handler(args, { cwd, ui });
  return { text: log.join("\n"), asked };
}

// 1. print mode: usage only, nothing measured, nothing written
for (const args of ["", "--to-file", "--include-tests --top-n 2", "--coverage cov.lcov",
  "--mutate --test-command CMD --mutate-timeout-factor 3 --mutate-max-workers 2 --mutate-lines 1,2"]) {
  const out = await printMode(args);
  ok(`print mode '/slop ${args}': usage only`, /\/slop measures one target/.test(out) && !/^SLOP /m.test(out) && nothingWritten(), out.slice(0, 120));
}

// 2. TUI: cancelled picker / empty value measure nothing
{
  const r = await tui("", undefined, undefined);
  ok("TUI cancelled picker: usage shown, nothing measured", /\/slop measures one target/.test(r.text) && !/^SLOP /m.test(r.text) && nothingWritten(), r.text.slice(0, 120));
  ok("TUI picker offers commit, directory, files", JSON.stringify(r.asked[0]?.options) === JSON.stringify(["A commit", "A directory", "Files"]), JSON.stringify(r.asked[0]));
  const e = await tui("", "A directory", "   ");
  ok("TUI empty value: nothing measured", !/^SLOP /m.test(e.text) && nothingWritten(), e.text.slice(0, 120));
}

// 3. TUI: picked directory / files are measured
{
  const d = await tui("", "A directory", PROJ);
  ok("TUI directory: measured", /^SLOP \w+ \[.*\] .* · 2 files/m.test(d.text), d.text.split("\n").slice(0, 3).join(" | "));
  const f = await tui("", "Files", `${join(PROJ, "a.py")} ${join(PROJ, "b.py")}`);
  ok("TUI files: measured", /^SLOP \w+ \[.*\] .* · 2 files/m.test(f.text), f.text.split("\n").slice(0, 3).join(" | "));
}

// 4. TUI: flags typed with bare /slop apply to the picked target
{
  const r = await tui("--to-file --top-n 1", "A directory", PROJ);
  const report = /^report: (.+)$/m.exec(r.text)?.[1];
  const block = (r.text.split(/Top \d+ slop files:\n/)[1] ?? "").split(/\nTop \d+ eroded functions:/)[0];
  const rows = block.split("\n").filter((l) => /^  [·✖] /.test(l)).length;
  ok("TUI + flags: report written, top 1", report?.startsWith(REPORTS) && existsSync(report) && rows === 1, r.text.split("\n").slice(0, 4).join(" | "));
}

// 5. TUI answers are validated like typed arguments
{
  const bad = await tui("", "A commit", "nope/x.py");
  ok("TUI bad commit: named error, nothing measured", /don't know what 'nope\/x\.py' is/.test(bad.text) && !/^SLOP /m.test(bad.text), bad.text.slice(0, 160));
  const review = await tui("", "A commit", "not-a-target");
  ok("TUI unsupported id: names supported targets", /don't know what/.test(review.text) && /commit hash/.test(review.text) && /directory/.test(review.text) && /files/.test(review.text) && !/^SLOP /m.test(review.text), review.text.slice(0, 200));
}

// 6. tool and API: no target is an error
{
  const res = await calls.tool.execute("i", {}, undefined, () => {}, { cwd: NOREPO, ui: { setWidget: () => {}, notify: () => {}, theme } });
  ok("tool without a target: error", res.isError && /nothing to measure/.test(res.content[0].text), res.content[0].text.slice(0, 120));
  const resCov = await calls.tool.execute("i", { coverage: ["x.lcov"] }, undefined, () => {}, { cwd: NOREPO, ui: { setWidget: () => {}, notify: () => {}, theme } });
  ok("tool with coverage but no target: error", resCov.isError && /nothing to measure/.test(resCov.content[0].text), resCov.content[0].text.slice(0, 120));
  const resMut = await calls.tool.execute("i", { mutate: true, testCommand: "x" }, undefined, () => {}, { cwd: NOREPO, ui: { setWidget: () => {}, notify: () => {}, theme } });
  ok("tool with mutate but no target: error", resMut.isError && /nothing to measure/.test(resMut.content[0].text), resMut.content[0].text.slice(0, 120));
  try { await mod.measure({ cwd: NOREPO, mode: "files", files: [] }); ok("measure() without files: error", false, "no throw"); }
  catch (e) { ok("measure() without files: error", /no supported source files/.test(e.message), e.message); }
}

// 7. no fallback: bare /slop inside a git repo still only shows the usage
{
  const G = join(HOME, "gitrepo");
  execSync(`mkdir -p ${G} && cd ${G} && git init -q && printf 'x = 1\\n' > a.py && git add a.py && git -c user.email=t@t -c user.name=t -c commit.gpgsign=false commit -qm base && printf 'def f(a):\\n    return a\\n' > b.py`);
  const out = await printMode("", G);
  ok("bare /slop in a git repo: usage only", /\/slop measures one target/.test(out) && !/^SLOP /m.test(out), out.slice(0, 120));
}

console.log(`\n--- ${pass} pass, ${fail} fail ---`);
if (fail) process.exit(1);
