// --coverage-command: a user command runs (via sh -c) and must write an LCOV
// file to $SLOP_COVERAGE_OUT. Every failure is a visible CRAP na reason; the
// base measurement always completes. All scratch lives under _env's TMPDIR and
// is removed with it, so the suite leaves no temp files behind.
import { FIX, isolateHome, scratchDir } from "./_env.mjs";
import { mod } from "./_env.mjs";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
isolateHome();
let pass = 0, fail = 0;
const ok = (n, c, x = "") => { c ? pass++ : fail++; console.log(c ? "PASS" : "FAIL", n, c ? "" : x); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const GOD = join(FIX, "god.py");
const SMALL = join(FIX, "coverage", "small.lcov");
const COPY = `cp "${SMALL}" "$SLOP_COVERAGE_OUT"`;
const base = { cwd: FIX, mode: "files", files: [GOD] };

// 1. success: the command writes a matching LCOV; CRAP is computed, the run is
// recorded, and the text carries the coverage run line.
try {
  const { report } = await mod.measure({ ...base, coverageCommand: COPY });
  const line = report.reference.lines[0];
  ok("1 success: coverage_run recorded", report.coverage_run?.exit === 0, JSON.stringify(report.coverage_run));
  ok("1 success: no coverage_failure", report.coverage_failure === undefined, JSON.stringify(report.coverage_failure));
  ok("1 success: CRAP computed above", line.id === "crap" && line.status === "above" &&
    report.reference.candidates.some((c) => c.metric === "crap"), JSON.stringify(line));
  ok("1 success: coverage run line in text",
    mod.coverageTextLines(report).some((l) => /^coverage run: /.test(l)), JSON.stringify(mod.coverageTextLines(report)));
} catch (e) { ok("section 1 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 2. non-zero exit: a failure record with exit + last log lines, no run record,
// CRAP na, and the base measurement still completes.
try {
  const { report } = await mod.measure({ ...base, coverageCommand: "echo boom; exit 3" });
  ok("2 nonzero: coverage_failure with exit", report.coverage_failure?.exit === 3, JSON.stringify(report.coverage_failure));
  ok("2 nonzero: last_lines from log", (report.coverage_failure?.last_lines ?? []).includes("boom"),
    JSON.stringify(report.coverage_failure?.last_lines));
  ok("2 nonzero: no coverage_run", report.coverage_run === undefined, JSON.stringify(report.coverage_run));
  ok("2 nonzero: CRAP na", report.reference.lines[0].status === "na", JSON.stringify(report.reference.lines[0]));
  ok("2 nonzero: measurement completes", report.files_scanned >= 1 && typeof report.verbosity === "number");
} catch (e) { ok("section 2 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 3. timeout: a short coverageTimeout kills the whole process group (the sh and
// its child sleep), records the timeout, and leaves no orphan process.
try {
  const dir = scratchDir("cov-timeout-");
  const pidFile = join(dir, "pids");
  const script = `echo $$ > "${pidFile}"; sleep 20 & echo $! >> "${pidFile}"; touch "${dir}/started"; wait`;
  const { report } = await mod.measure({ ...base, coverageCommand: script, coverageTimeout: 1 });
  ok("3 timeout: coverage_failure set", report.coverage_failure && /timed out/.test(report.coverage_failure.reason),
    JSON.stringify(report.coverage_failure));
  ok("3 timeout: no coverage_run", report.coverage_run === undefined);
  const pids = existsSync(pidFile) ? readFileSync(pidFile, "utf8").trim().split("\n").filter(Boolean).map(Number) : [];
  await sleep(300);
  ok("3 timeout: process group killed (no orphan sleep)", pids.length >= 2 && pids.every((p) => !alive(p)),
    JSON.stringify(pids.map((p) => [p, alive(p)])));
  ok("3 timeout: measurement completes", report.files_scanned >= 1);
} catch (e) { ok("section 3 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 4. abort: an aborted signal cancels the run, throws slop cancelled, and kills
// the process group.
try {
  const dir = scratchDir("cov-abort-");
  const pidFile = join(dir, "pids");
  const marker = join(dir, "started");
  const script = `echo $$ > "${pidFile}"; sleep 20 & echo $! >> "${pidFile}"; touch "${marker}"; wait`;
  const ac = new AbortController();
  const prog = { signal: ac.signal, stage() {},
    checkCancelled() { if (ac.signal.aborted) throw new Error("slop cancelled"); } };
  const p = mod.measure({ ...base, coverageCommand: script, coverageTimeout: 30 }, prog);
  const t0 = Date.now();
  while (!existsSync(marker) && Date.now() - t0 < 10000) await sleep(20);
  ac.abort();
  let threw = "";
  try { await p; } catch (e) { threw = String((e && e.message) || e); }
  ok("4 abort: throws slop cancelled", /slop cancelled/.test(threw), threw);
  const pids = existsSync(pidFile) ? readFileSync(pidFile, "utf8").trim().split("\n").filter(Boolean).map(Number) : [];
  await sleep(300);
  ok("4 abort: process group killed", pids.length >= 2 && pids.every((p) => !alive(p)),
    JSON.stringify(pids.map((p) => [p, alive(p)])));
} catch (e) { ok("section 4 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 5. unmatched LCOV: the run succeeded but matched no measured file, so the
// measurement retries without coverage, keeps the run's log lines, and never
// records a successful coverage_run.
try {
  const script = `echo no-match; printf 'TN:x\\nSF:nope.py\\nDA:1,1\\nend_of_record\\n' > "$SLOP_COVERAGE_OUT"`;
  const { report } = await mod.measure({ ...base, coverageCommand: script });
  ok("5 unmatched: coverage_failure", report.coverage_failure && /no matching files/.test(report.coverage_failure.reason),
    JSON.stringify(report.coverage_failure));
  ok("5 unmatched: last_lines from log", (report.coverage_failure?.last_lines ?? []).includes("no-match"),
    JSON.stringify(report.coverage_failure?.last_lines));
  ok("5 unmatched: no coverage_run", report.coverage_run === undefined);
  ok("5 unmatched: CRAP na", report.reference.lines[0].status === "na", JSON.stringify(report.reference.lines[0]));
  ok("5 unmatched: measurement completes", report.files_scanned >= 1);
} catch (e) { ok("section 5 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 6. declined: the confirm step says no; the command never runs and CRAP reads
// na with the declined reason.
try {
  const marker = join(scratchDir("cov-decline-"), "ran");
  const { report } = await mod.measure({ ...base, coverageCommand: `touch "${marker}"` }, undefined,
    async () => false);
  ok("6 declined: command never ran", !existsSync(marker));
  ok("6 declined: CRAP na declined",
    report.reference.lines[0].status === "na" && /coverage run declined/.test(report.reference.lines[0].na_reason ?? ""),
    JSON.stringify(report.reference.lines[0]));
  ok("6 declined: no run, no failure", report.coverage_run === undefined && report.coverage_failure === undefined);
} catch (e) { ok("section 6 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 7. unwritable report dir: a regular file blocks pi-slop-<uid>; the run fails
// visibly (CRAP na + coverage_failure) and the base measurement still completes.
try {
  const jdir = join(tmpdir(), mod.jsonDirName());
  rmSync(jdir, { recursive: true, force: true });
  writeFileSync(jdir, "x");
  let report = null, err = null;
  try { report = (await mod.measure({ ...base, coverageCommand: COPY })).report; }
  catch (e) { err = e; }
  ok("7 unwritable: no throw", report !== null && err === null, err ? String(err).slice(0, 160) : "");
  ok("7 unwritable: coverage_failure", report?.coverage_failure && /report directory/.test(report.coverage_failure.reason),
    JSON.stringify(report?.coverage_failure));
  ok("7 unwritable: no coverage_run", report?.coverage_run === undefined);
  ok("7 unwritable: CRAP na", report?.reference?.lines[0].status === "na", JSON.stringify(report?.reference?.lines[0]));
  ok("7 unwritable: measurement completes", report?.files_scanned >= 1);
  rmSync(jdir, { force: true });
} catch (e) { ok("section 7 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 8. commit scope: --coverage-command needs files or directory scope.
try {
  await mod.measure({ cwd: FIX, mode: "commit", commit: "abcdef1234567", coverageCommand: COPY });
  ok("8 commit: rejected", false, "no throw");
} catch (e) {
  ok("8 commit: rejected", /coverage-command needs files or directory/.test(e.message), String(e.message).slice(0, 120));
}

console.log(`\n--- ${pass} pass, ${fail} fail ---`);
if (fail) process.exit(1);
