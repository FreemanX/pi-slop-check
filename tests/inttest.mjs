import { FIX, NOREPO, isolateHome, same, scratchDir } from "./_env.mjs";
import { tmpdir } from "node:os";
import { mod } from "./_env.mjs";
import { existsSync, readFileSync, rmSync, readdirSync } from "node:fs";
const HOME = isolateHome(); // reports go to a scratch $HOME/slop-reports
let pass = 0, fail = 0;
const ok = (n, c, x = "") => { c ? pass++ : fail++; console.log(c ? "PASS" : "FAIL", n, c ? "" : x); };
const tempBefore = new Set(readdirSync(tmpdir()).filter(f => f.startsWith("pi-slop-")));
const REP = `${scratchDir("rep-")}/rep`; // missing parent: the command creates it
const calls = {};
mod.default({ registerTool: (t) => { calls.tool = t; }, registerCommand: (n, c) => { calls.name = n; calls.cmd = c; } });
const theme = { fg: (c, s) => s, bold: (s) => s };
const mk = () => { const log = { widget: [], notify: [] };
  return [log, { cwd: NOREPO, ui: { setWidget: (k, l) => log.widget.push(l.join("|")), notify: (t, lvl) => log.notify.push({ t, lvl }), theme } }]; };

// 1. command: bare path + top-n
let [log, ctx] = mk();
await calls.cmd.handler(FIX + " --top-n 2 --include-tests", ctx);
ok("cmd runs", log.notify.length === 1, JSON.stringify(log.notify.length));
ok("cmd shows verdict", /SLOP (GOOD|WATCH|BAD)/.test(log.notify[0]?.t ?? ""), (log.notify[0]?.t ?? "").slice(0, 40));
ok("cmd honors --top-n", (log.notify[0]?.t.match(/Top 2 slop files/) ?? []).length === 1, log.notify[0]?.t.slice(0, 200));
ok("cmd progress in widget", log.widget.some(w => /slop \d\/5/.test(w)), JSON.stringify(log.widget.slice(0, 2)));

// 2. command: --to-file default
rmSync(HOME + "/slop-reports", { recursive: true, force: true });
[log, ctx] = mk();
await calls.cmd.handler(FIX + " --to-file --include-tests", ctx);
const written = existsSync(HOME + "/slop-reports") ? readdirSync(HOME + "/slop-reports") : [];
ok("--to-file default writes 1 report", written.length === 1, JSON.stringify(written));
ok("report path surfaced in notify", new RegExp(`report: ${HOME}/slop-reports/`).test(log.notify[0]?.t ?? ""), (log.notify[0]?.t ?? "").split("\n")[1]);
const body = readFileSync(HOME + "/slop-reports/" + written[0], "utf8");
ok("report is self-contained", body.includes("## What this report is") && body.includes("## Terms used below")
   && /purely static, mechanical\s+rule set/.test(body) && /verdict layer/.test(body) && /reference layer/.test(body) && /good score does \*\*not\*\* mean/.test(body)
   && body.includes("## Results") && body.includes("slop files") && body.includes("eroded functions"),
   body.slice(0, 80));

// 3. command: --to-file explicit path
[log, ctx] = mk();
await calls.cmd.handler(`${FIX} --to-file ${REP}/out.md --include-tests`, ctx);
ok("--to-file explicit path", existsSync(`${REP}/out.md`));

// 4. tool: target + toFile + topN
const res = await calls.tool.execute("i", { target: FIX + "", topN: 3, toFile: `${REP}/tool.md`, includeTests: true }, undefined, () => {}, ctx);
ok("tool writes report", existsSync(`${REP}/tool.md`));
ok("tool details carry path", same(res.details.report_path, `${REP}/tool.md`), String(res.details.report_path));
ok("tool topN", res.details.top_files.length === 3, String(res.details.top_files.length));

// 5. tool: unsupported scope params are rejected with the supported targets
{
  const st = await calls.tool.execute("i", { unknownParam: "x" }, undefined, () => {},
    { cwd: NOREPO, ui: { setWidget: () => {}, notify: () => {}, theme } });
  ok("tool unknown param rejected", st.isError && /unsupported/.test(st.content[0].text) && /commit hash/.test(st.content[0].text), st.content[0].text.slice(0, 160));
}

// 6. renderers
ok("renderCall ok", typeof calls.tool.renderCall({ target: "1b6c9b14" }, theme, {}).text === "string");
ok("renderResult ok", /SLOP/.test(calls.tool.renderResult({ details: res.details }, { expanded: true, isPartial: false }, theme, {}).text));
// renderCall names every call shape and never invents a commit.
{
  const rc = (args) => calls.tool.renderCall(args, theme, {}).text;
  ok("renderCall commit (short hash)", rc({ commit: "1b6c9b14abcdef99" }) === "slop commit 1b6c9b14abcd", rc({ commit: "1b6c9b14abcdef99" }));
  ok("renderCall one file names it", rc({ files: ["/a/b/one.py"] }) === "slop files one.py", rc({ files: ["/a/b/one.py"] }));
  ok("renderCall many files counts them", rc({ files: ["/a/b/one.py", "/a/b/two.py"] }) === "slop files 2 files", rc({ files: ["/a/b/one.py", "/a/b/two.py"] }));
  ok("renderCall path", rc({ path: "/a/b" }) === "slop path /a/b", rc({ path: "/a/b" }));
  ok("renderCall target with mode", rc({ target: "src", mode: "path" }) === "slop path src", rc({ target: "src", mode: "path" }));
  ok("renderCall bare target", rc({ target: "1b6c9b14" }) === "slop 1b6c9b14", rc({ target: "1b6c9b14" }));
  ok("renderCall empty args", rc({}) === "slop", JSON.stringify(rc({})));
  ok("renderCall never invents a commit", !/slop commit/.test(rc({ files: ["x.py"] }) + rc({ path: "p" }) + rc({ target: "t" }) + rc({})));
}

// 7. cleanup
// The per-user report dir (jsonDirName) is meant to stay; staging/mutation dirs must not.
ok("no temp dirs leaked", readdirSync(tmpdir()).filter(f => f.startsWith("pi-slop-") && f !== mod.jsonDirName() && !tempBefore.has(f)).length === 0);
rmSync(HOME + "/slop-reports", { recursive: true, force: true });
// 8. print/JSON mode (ctx.hasUI === false): notify/setWidget are no-ops there,
//    so the command must fall back to stdout or output vanishes entirely.
{
  const lines = [];
  const orig = console.log;
  console.log = (...a) => lines.push(a.join(" "));
  await calls.cmd.handler(FIX + "/god.py", { cwd: NOREPO, hasUI: false,
    ui: { setWidget: () => {}, notify: () => { throw new Error("notify must not be used without UI"); }, theme } });
  console.log = orig;
  ok("print mode writes to stdout", lines.some(l => /SLOP (GOOD|WATCH|BAD)/.test(l)), JSON.stringify(lines).slice(0, 120));
}
// 9. usage errors must be emitted by us (not thrown up as "Extension error")
{
  const errs = [];
  const orig = console.error;
  console.error = (...a) => errs.push(a.join(" "));
  await calls.cmd.handler("--bogus", { cwd: NOREPO, hasUI: false, ui: { setWidget: () => {}, notify: () => {}, theme } });
  console.error = orig;
  ok("usage error emitted, not thrown", errs.some(l => /slop: unknown option --bogus/.test(l)), JSON.stringify(errs).slice(0, 120));
}
// 10. report filename must not contain ".." (commit scopes)
ok("report slug has no '..'", !mod.defaultReportPath({ scope: { mode: "commit", commit: "1b6c9b14" }, top_files: [] }).includes(".."),
   mod.defaultReportPath({ scope: { mode: "commit", commit: "1b6c9b14" }, top_files: [] }));
console.log(`\n--- ${pass} pass, ${fail} fail ---`);
if (fail) process.exit(1);
