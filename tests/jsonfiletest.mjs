// JSON file delivery: the full structured report goes to a JSON file in
// <tmpdir>/pi-slop/, and the tool result text carries only a summary plus a
// `json: <path>` line and a query hint. The text never ends with the report
// JSON (that cost ~30K tokens on big scopes); agents read only the parts
// they need from the file with jq or python.
import { FIX, NOREPO, isolateHome } from "./_env.mjs";
import { mod } from "./_env.mjs";
import { execFileSync } from "node:child_process";
import { basename, dirname, join, sep } from "node:path";
import { tmpdir } from "node:os";
import { chmodSync, cpSync, existsSync, symlinkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
  rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
const SAVED_TMPDIR = process.env.TMPDIR;
const SCRATCH = mkdtempSync(join(tmpdir(), "slop-json-"));
process.env.TMPDIR = SCRATCH; // every measure below writes its JSON file here
isolateHome();
let pass = 0, fail = 0;
const ok = (n, c, x = "") => { c ? pass++ : fail++; console.log(c ? "PASS" : "FAIL", n, c ? "" : x); };
const calls = {};
mod.default({ registerTool: (t) => { calls.tool = t; }, registerCommand: (n, c) => { calls.cmd = c; } });
const theme = { fg: (c, s) => s, bold: (s) => s };
const run = (params, cwd) => calls.tool.execute("i", params, undefined, () => {},
  { cwd, ui: { setWidget() {}, notify() {}, theme } });
const textOf = (r) => r.content[0].text;
const jsonPaths = (t) => t.split("\n").filter((l) => /^json: (\S+)$/.test(l))
  .map((l) => l.match(/^json: (\S+)$/)[1]);
// Candidate lead rows live in the reference section (after the first
// `reference: ` counts line); detailBlock rows also start with a dot.
const refLeadRows = (t) => {
  const lines = t.split("\n");
  const at = lines.findIndex((l) => /^reference: /.test(l));
  return (at < 0 ? [] : lines.slice(at))
    .filter((l) => /^  \u00b7 /.test(l) && !/and \d+ more above/.test(l));
};
const parseFile = (p) => JSON.parse(readFileSync(p, "utf8"));
const DUP = join(FIX, "dup/tests");
const COV = join(FIX, "coverage");

// 1. FILE+PERMS: one json line, safe name, 0600 file in a 0700 dir, no tmp leftovers
const r1 = await run({ target: FIX, topN: 1 }, FIX);
const t1 = textOf(r1);
const p1s = jsonPaths(t1);
ok("1 one json line", p1s.length === 1, JSON.stringify(p1s));
const p1 = p1s[0];
// Catches: one shared report dir (on a multi-user host with a shared /tmp, the first user's dir
// blocks everyone else, because the dir must be private to its owner).
ok("0 report dir is per user", mod.jsonDirName(501) === "pi-slop-501" && mod.jsonDirName(502) !== mod.jsonDirName(501) && mod.jsonDirName(null) === "pi-slop", [mod.jsonDirName(501), mod.jsonDirName(null)].join(" "));
ok("1 path under TMPDIR/pi-slop", p1.startsWith(join(SCRATCH, mod.jsonDirName()) + sep), p1);
const b1 = basename(p1);
ok("1 basename shape",
  /^slop-[A-Za-z0-9._-]+-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}-\d+\.json$/.test(b1), b1);
ok("1 pid in name", Number((b1.match(/-(\d+)\.json$/) || [])[1]) === process.pid, b1);
ok("1 file mode 0600", (statSync(p1).mode & 0o777) === 0o600,
  (statSync(p1).mode & 0o777).toString(8));
ok("1 dir mode 0700", (statSync(dirname(p1)).mode & 0o777) === 0o700,
  (statSync(dirname(p1)).mode & 0o777).toString(8));
ok("1 no tmp leftovers",
  readdirSync(dirname(p1)).filter((f) => f.includes(".tmp")).length === 0,
  JSON.stringify(readdirSync(dirname(p1))));
ok("1 details.json_path", r1.details.json_path === p1, String(r1.details.json_path));

// 2. VALID + KEYS: file holds the report unchanged plus complete files[]/functions[]
{
  const raw1 = readFileSync(p1, "utf8");
  let f1 = null;
  try { f1 = JSON.parse(raw1); } catch (e) { f1 = null; }
  ok("2 valid JSON", f1 !== null, raw1.slice(0, 80));
  const SKIP = new Set(["report_path", "json_path"]);
  const dk = Object.keys(r1.details).filter((k) => !SKIP.has(k));
  ok("2 same top-level keys",
    JSON.stringify(Object.keys(f1).sort()) === JSON.stringify(dk.sort()),
    JSON.stringify(Object.keys(f1)));
  ok("2 values deep-equal",
    dk.every((k) => JSON.stringify(r1.details[k]) === JSON.stringify(f1[k])),
    dk.filter((k) => JSON.stringify(r1.details[k]) !== JSON.stringify(f1[k])).join(","));
  ok("2 files/functions arrays", Array.isArray(f1.files) && Array.isArray(f1.functions));
  ok("2 lengths match scalars",
    f1.files.length === f1.files_scanned && f1.functions.length === f1.total_functions,
    JSON.stringify([f1.files.length, f1.files_scanned, f1.functions.length, f1.total_functions]));
  const FILE_KEYS = ["file", "sloc", "flagged_loc", "verbosity", "erosion", "mass",
    "high_cc_functions", "verdict"];
  ok("2 files[] row keys",
    f1.files.length > 0 && f1.files.every((r) => JSON.stringify(Object.keys(r)) === JSON.stringify(FILE_KEYS)),
    JSON.stringify(f1.files.length && Object.keys(f1.files[0])));
  const FN_KEYS = ["file", "name", "qualified", "kind", "start", "end", "sloc", "cc",
    "cog", "mass", "coverage", "crap"];
  ok("2 functions[] row keys",
    f1.functions.length > 0 && f1.functions.every((r) => JSON.stringify(Object.keys(r)) === JSON.stringify(FN_KEYS)),
    JSON.stringify(f1.functions.length && Object.keys(f1.functions[0])));
  ok("2 null coverage/crap without coverage",
    f1.functions.every((r) => r.coverage === null && r.crap === null));
  const fnSorted = f1.functions.every((r, i, a) => i === 0 ||
    a[i - 1].file < r.file ||
    (a[i - 1].file === r.file && (a[i - 1].start < r.start ||
      (a[i - 1].start === r.start && !(r.name < a[i - 1].name)))));
  ok("2 functions sorted by file/start/name", fnSorted);
  ok("2 files sorted by file",
    f1.files.every((r, i, a) => i === 0 || !(r.file < a[i - 1].file)));
  ok("2 topN-limited tops, complete arrays",
    r1.details.top_files.length <= 1 && r1.details.top_eroded.length <= 1 && f1.files.length > 1,
    JSON.stringify([r1.details.top_files.length, r1.details.top_eroded.length, f1.files.length]));
}

// 3. COVERAGE: functions[] rows carry the crapptest hand-computed values;
// ten.py has no key in small.lcov, so its rows read 0.0 (header: unknown key
// means 0.0; ten cc 10 -> 100+10=110, nine cc 9 -> 81+9=90).
{
  const files3 = [join(FIX, "god.py"), join(FIX, "clones.py"), join(FIX, "ten.py")];
  const r3 = await run({ files: files3, coverage: [join(COV, "small.lcov")] }, FIX);
  const p3 = jsonPaths(textOf(r3))[0];
  ok("3 file exists", typeof p3 === "string" && existsSync(p3), String(p3));
  const f3 = parseFile(p3);
  const row = (f, n) => f3.functions.find((r) => r.file.endsWith(f) && r.name === n);
  const proc = row("god.py", "process"), ha = row("clones.py", "handle_a"), hb = row("clones.py", "handle_b");
  ok("3 rows present", Boolean(proc) && Boolean(ha) && Boolean(hb));
  ok("3 process 0.5/30", proc.coverage === 0.5 && proc.crap === 30, JSON.stringify(proc));
  ok("3 handle_a 1/3", ha.coverage === 1 && ha.crap === 3, JSON.stringify(ha));
  ok("3 handle_b 0/12", hb.coverage === 0 && hb.crap === 12, JSON.stringify(hb));
  ok("3 numeric coverage in [0,1]",
    [proc, ha, hb].every((r) => typeof r.coverage === "number" && r.coverage >= 0 && r.coverage <= 1));
  const ten = row("ten.py", "ten"), nine = row("ten.py", "nine");
  ok("3 unmatched file reads 0.0/110+90",
    ten.coverage === 0 && ten.crap === 110 && nine.coverage === 0 && nine.crap === 90,
    JSON.stringify([ten, nine].map((r) => [r.coverage, r.crap])));
}

// 4. REFERENCE COMPLETE: the file lists every candidate even at topN 1
const r4 = await run({ target: DUP, topN: 1 }, DUP);
const t4 = textOf(r4);
const p4 = jsonPaths(t4)[0];
const f4 = parseFile(p4);
{
  const aboveSum = f4.reference.lines.reduce((n, l) => n + l.above, 0);
  ok("4 candidates complete",
    f4.reference.candidates.length === aboveSum && f4.reference.candidates.length > 1,
    JSON.stringify([f4.reference.candidates.length, aboveSum]));
  ok("4 reference keys", JSON.stringify(Object.keys(f4.reference)) ===
    JSON.stringify(["lines", "candidates", "mut_forms", "survivors", "remeasure"]));
  ok("4 one row plus more-line",
    refLeadRows(t4).length <= 1 &&
    t4.split("\n").filter((l) => /and \d+ more above/.test(l)).length === 1 &&
    t4.includes(`  \u00b7 and ${f4.reference.candidates.length - 1} more above (see ${p4})`),
    t4.split("\n").filter((l) => /more above|^  \u00b7 /.test(l)).join(" | ").slice(0, 300));
}

// 5. REMEASURE HOIST: one remeasure under reference, none in any candidate
const checkHoist = (raw, f, tag) => {
  ok(`5 ${tag}: remeasure once`,
    (raw.match(/"remeasure"/g) || []).length === 1,
    `count=${(raw.match(/"remeasure"/g) || []).length}`);
  ok(`5 ${tag}: remeasure keys`, JSON.stringify(Object.keys(f.reference.remeasure)) ===
    JSON.stringify(["tool", "params", "command"]));
  const rm = f.reference.remeasure;
  ok(`5 ${tag}: tool/params/command shape`,
    rm.tool === "measure_slop" && typeof rm.params === "object" && rm.command.startsWith("/slop "),
    JSON.stringify(rm).slice(0, 160));
  ok(`5 ${tag}: no expect key`,
    !("expect" in rm) && Object.keys(rm).every((k) => !k.startsWith("expect")),
    JSON.stringify(Object.keys(rm)));
  ok(`5 ${tag}: nowhere else`,
    f.reference.candidates.every((c) => !("remeasure" in c)) &&
    f.reference.lines.every((l) => !("remeasure" in l)) &&
    f.reference.survivors.every((s) => !("remeasure" in s)) &&
    f.reference.mut_forms.every((m) => !("remeasure" in m)));
};
checkHoist(readFileSync(p1, "utf8"), parseFile(p1), "dir file");
checkHoist(readFileSync(p4, "utf8"), f4, "dup file");

// 6. DETERMINISM: same input twice gives identical bytes; names differ;
// no timestamp or pid leaks into the content.
{
  const params6 = { target: join(FIX, "god.py") };
  const ra = await run(params6, FIX);
  const pa = jsonPaths(textOf(ra))[0];
  // Names carry a one-second timestamp: wait for the next second so the two
  // runs cannot share a name, deterministically.
  const sec = Math.floor(Date.now() / 1000);
  const t0 = Date.now();
  while (Math.floor(Date.now() / 1000) === sec && Date.now() - t0 < 5000)
    await new Promise((r) => setTimeout(r, 100));
  const rb = await run(params6, FIX);
  const pb = jsonPaths(textOf(rb))[0];
  ok("6 names differ", pa !== pb, `${pa} vs ${pb}`);
  ok("6 bytes identical", readFileSync(pa).equals(readFileSync(pb)));
  const rawA = readFileSync(pa, "utf8");
  // Third run from another cwd with an absolute path: still no leaks.
  const rc = await run({ files: [join(FIX, "god.py")] }, NOREPO);
  const pc = jsonPaths(textOf(rc))[0];
  const rawC = readFileSync(pc, "utf8");
  const pidKey = (o) => {
    const seen = [];
    const walk = (v) => {
      if (Array.isArray(v)) { v.forEach(walk); return; }
      if (v && typeof v === "object")
        for (const k of Object.keys(v)) { seen.push(k); walk(v[k]); }
    };
    walk(o);
    return seen.some((k) => k === String(process.pid));
  };
  ok("6 no pid-named key", !pidKey(JSON.parse(rawA)) && !pidKey(JSON.parse(rawC)));
  ok("6 content lacks file names",
    !rawA.includes(basename(pa)) && !rawC.includes(basename(pc)) && !rawC.includes(basename(pa)));
}

// 7. BOUNDED TEXT on generated corpora: text size follows topN, not the
// candidate count. Corpus 1 reuses one normalized shape in all 150 a_/b_
// pairs (callee spelling kept, names and literals dropped), so every pair
// scores 1.0 and the pair list caps at 2000. Corpus 2 has twice the pairs
// (300) with pair-unique callee names, so each pair matches only itself:
// exactly 300 candidates, under the cap. Every function is 9 lines and
// ~73 nodes, well over the 4 lines / 20 nodes minima.
{
  const corp = mkdtempSync(join(SCRATCH, "corpus-"));
  // Same normalized shape in every file (callee spelling kept, names and
  // literals dropped): every pair scores 1.0, 9 lines and ~73 nodes each,
  // well over the 4 lines / 20 nodes minima.
  const body = (f, k) =>
    `def ${f}(a):\n    x0 = sel(a, ${k})\n    x1 = fat(x0, ${k + 1})\n    x2 = tot(x1, ${k + 2})\n` +
    `    x3 = sel(x2, ${k + 3})\n    x4 = fat(x3, ${k + 4})\n    x5 = tot(x4, ${k + 5})\n` +
    `    x6 = sel(x5, ${k + 6})\n    return x6\n`;
  for (let i = 0; i < 150; i++) {
    writeFileSync(join(corp, `a_${i}.py`), body(`fa_${i}`, i));
    writeFileSync(join(corp, `b_${i}.py`), body(`fb_${i}`, i + 1000));
  }
  const r7 = await run({ target: corp, topN: 5 }, corp);
  const t7 = textOf(r7);
  const f7 = parseFile(jsonPaths(t7)[0]);
  ok("7 precondition: 130+ candidates", f7.reference.candidates.length >= 130,
    String(f7.reference.candidates.length));
  ok("7 text under 8KB", Buffer.byteLength(t7) < 8192, String(Buffer.byteLength(t7)));
  ok("7 no JSON keys in text",
    !t7.includes('"candidates":') && !t7.includes('"functions":') && !t7.includes('"files":'),
    t7.split("\n").filter((l) => /candidates|functions.*:|files.*:/.test(l)).slice(0, 2).join(" | "));
  ok("7 at most 5 candidate rows", refLeadRows(t7).length <= 5, String(refLeadRows(t7).length));
  ok("7 file holds all candidates",
    f7.reference.candidates.length === r7.details.reference.candidates.length &&
    f7.reference.candidates.length > 5, String(f7.reference.candidates.length));
  // Second corpus: twice the pairs (300), each pair with its own callee
  // names, so pairs match only within themselves (300 candidates).
  const corp2 = mkdtempSync(join(SCRATCH, "corpus2-"));
  const body2 = (f, k, q) =>
    `def ${f}(a):\n    x0 = ${q}0(a, ${k})\n    x1 = ${q}1(x0, ${k + 1})\n    x2 = ${q}2(x1, ${k + 2})\n` +
    `    x3 = ${q}3(x2, ${k + 3})\n    x4 = ${q}4(x3, ${k + 4})\n    x5 = ${q}5(x4, ${k + 5})\n` +
    `    x6 = ${q}6(x5, ${k + 6})\n    return x6\n`;
  for (let i = 0; i < 300; i++) {
    writeFileSync(join(corp2, `a_${i}.py`), body2(`fa_${i}`, i, `q${i}_`));
    writeFileSync(join(corp2, `b_${i}.py`), body2(`fb_${i}`, i + 1000, `q${i}_`));
  }
  const r7b = await run({ target: corp2, topN: 5 }, corp2);
  const t7b = textOf(r7b);
  const f7b = parseFile(jsonPaths(t7b)[0]);
  ok("7 double corpus: 300 candidates", f7b.reference.candidates.length === 300,
    String(f7b.reference.candidates.length));
  // 2000 candidates vs 300: only count digits and paths change.
  ok("7 text size ignores candidate count",
    Math.abs(Buffer.byteLength(t7) - Buffer.byteLength(t7b)) < 400,
    `${Buffer.byteLength(t7)} vs ${Buffer.byteLength(t7b)}`);
  const r750 = await run({ target: corp, topN: 50 }, corp);
  const t750 = textOf(r750);
  const f750 = parseFile(jsonPaths(t750)[0]);
  ok("7 topN50 sanity ceiling", Buffer.byteLength(t750) < 64 * 1024, String(Buffer.byteLength(t750)));
  ok("7 topN50 bounded by rows not candidates",
    refLeadRows(t750).length === 50 &&
    f750.reference.candidates.length === r750.details.reference.candidates.length &&
    f750.reference.candidates.length >= 130,
    `${refLeadRows(t750).length} rows, ${f750.reference.candidates.length} in file`);
}

// 8. JSON LINE + HINT: the hint names real keys and its examples list the ids
{
  ok("8 json path parses", existsSync(p4) && parseFile(p4).reference !== undefined);
  const lines8 = t4.split("\n");
  const ji = lines8.findIndex((l) => /^json: (\S+)$/.test(l));
  ok("8 hint right after json, once",
    lines8.filter((l) => l.startsWith("query the file")).length === 1 &&
    ji >= 0 && (lines8[ji + 1] || "").startsWith("query the file"),
    JSON.stringify(lines8.slice(Math.max(0, ji - 1), ji + 2)));
  const hint = lines8[ji + 1];
  for (const k of ["reference.lines", "reference.candidates", "functions", "files"])
    ok(`8 hint names ${k}`, hint.includes(k), hint.slice(0, 120));
  ok("8 keys resolve",
    Array.isArray(f4.reference.lines) && Array.isArray(f4.reference.candidates) &&
    Array.isArray(f4.functions) && Array.isArray(f4.files));
  const wantIds = f4.reference.candidates.map((c) => c.id);
  const jm = hint.match(/jq -r '([^']+)' (\S+)/);
  ok("8 hint embeds the text path", Boolean(jm) && jm[2] === p4 && hint.includes(`open('${p4}')`), hint);
  let jqRan = false;
  try {
    execFileSync("jq", ["--version"], { encoding: "utf8", stdio: ["ignore", "ignore", "ignore"] });
    const out = execFileSync("jq", ["-r", jm[1], p4], { encoding: "utf8" });
    const got = out.trim() === "" ? [] : out.trim().split("\n");
    jqRan = true;
    ok("8 jq lists candidate ids", JSON.stringify(got) === JSON.stringify(wantIds),
      JSON.stringify(got).slice(0, 200));
  } catch (e) {
    if (!jqRan && (e.code === "ENOENT" || /not found/i.test(String(e.message || "")))) {
      console.log("SKIP 8 jq not on PATH");
    } else { ok("8 jq lists candidate ids", false, String((e && e.message) || e).slice(0, 160)); }
  }
  const pm = hint.match(/python3 -c "(.*)"$/);
  ok("8 python example present", Boolean(pm), hint.slice(-80));
  let pyIds = null, pyErr = "";
  for (const bin of ["python3"]) {
    try { const out = execFileSync(bin, ["-c", pm[1]], { encoding: "utf8" });
      pyIds = [...out.matchAll(/'([^']+)'/g)].map((m) => m[1]); break; }
    catch (e) { pyErr = String((e && e.message) || e).slice(0, 160); }
  }
  ok("8 python lists candidate ids", JSON.stringify(pyIds) === JSON.stringify(wantIds), pyErr);
}

// 9. UNWRITABLE: a regular file where the json dir should be blocks only
// the JSON write; TMPDIR itself stays writable so the measurement completes.
{
  const jdir9 = join(SCRATCH, mod.jsonDirName());
  rmSync(jdir9, { recursive: true, force: true }); // clear earlier runs' files
  writeFileSync(jdir9, "x"); // block the json directory only (works as root too)
  let r9 = null, threw9 = null;
  try { r9 = await run({ target: join(FIX, "god.py") }, FIX); }
  catch (e) { threw9 = e; }
  ok("9 run does not throw", r9 !== null && threw9 === null,
    threw9 ? String(threw9).slice(0, 160) : "");
  const t9 = r9 ? textOf(r9) : "";
  ok("9 not-written line", /^json: not written \(.+\)$/m.test(t9), t9.slice(0, 200));
  ok("9 no path, hint, or dump",
    !/^json: \//m.test(t9) && !t9.includes("query the file") && !t9.includes('"reference"') &&
    !t9.includes('"candidates"') && t9.length < 8192, t9.slice(0, 200));
  ok("9 verdict present", /^SLOP (GOOD|WATCH|BAD) /m.test(t9), t9.slice(0, 120));
  ok("9 details.json_path undefined",
    r9 && r9.details.json_path === undefined, String(r9 && r9.details.json_path));
  rmSync(jdir9, { force: true }); // unblock before recovery
  const r9b = await run({ target: join(FIX, "god.py") }, FIX);
  const p9b = jsonPaths(textOf(r9b))[0];
  ok("9 recovery writes file", typeof p9b === "string" && existsSync(p9b), String(p9b));
  ok("9 recovery recreates 0700 dir",
    typeof p9b === "string" && (statSync(dirname(p9b)).mode & 0o777) === 0o700,
    typeof p9b === "string" ? (statSync(dirname(p9b)).mode & 0o777).toString(8) : String(p9b));
}

// 9b. A pre-existing report dir that is shared or a symlink is refused: no file, no leak
{
  const jd = join(SCRATCH, mod.jsonDirName()), other = join(SCRATCH, "elsewhere");
  const attempt = async (setup) => {
    rmSync(jd, { recursive: true, force: true });
    setup();
    const t = textOf(await run({ target: join(FIX, "god.py") }, FIX));
    return { t, files: readdirSync(other).concat(existsSync(jd) && statSync(jd).isDirectory() ? readdirSync(jd) : []) };
  };
  mkdirSync(other, { recursive: true });
  for (const [name, setup] of [["0777 dir", () => { mkdirSync(jd); chmodSync(jd, 0o777); }],
    ["0750 dir", () => { mkdirSync(jd); chmodSync(jd, 0o750); }], ["symlinked dir", () => symlinkSync(other, jd)]]) {
    const { t, files } = await attempt(setup);
    ok(`9b ${name}: not written, no file`, /^json: not written \(.+\)$/m.test(t) && files.length === 0 && !t.includes("query the file"), t.slice(0, 160) + files);
  }
  rmSync(jd, { recursive: true, force: true });
}

// 10. SWEEP: week-old matching files go; everything else stays
{
  const jdir = join(SCRATCH, mod.jsonDirName());
  mkdirSync(jdir, { recursive: true, mode: 0o700 });
  const old = new Date(Date.now() - 8 * 86400000), six = new Date(Date.now() - 6 * 86400000);
  const oldMatch = join(jdir, "slop-old-2020-01-01_00-00-00-1.json");
  const freshMatch = join(jdir, "slop-fresh-2026-10-29_00-00-00-1.json");
  const sixMatch = join(jdir, "slop-six-2026-10-23_00-00-00-1.json");
  writeFileSync(oldMatch, "{}"); utimesSync(oldMatch, old, old);
  writeFileSync(freshMatch, "{}");
  writeFileSync(sixMatch, "{}"); utimesSync(sixMatch, six, six);
  const others = ["notes.txt", "slop-bad name.json", "other.json"].map((n) => join(jdir, n));
  for (const o of others) { writeFileSync(o, "x"); utimesSync(o, old, old); }
  const matchDir = join(jdir, "slop-dir.json");
  mkdirSync(matchDir); utimesSync(matchDir, old, old);
  const outside = join(SCRATCH, "slop-outside-old.json");
  writeFileSync(outside, "{}"); utimesSync(outside, old, old);
  const r10 = await run({ target: join(FIX, "god.py") }, FIX);
  ok("10 run ok", r10.isError !== true && jsonPaths(textOf(r10)).length === 1,
    textOf(r10).slice(0, 160));
  ok("10 old match removed", !existsSync(oldMatch));
  ok("10 fresh and 6-day kept", existsSync(freshMatch) && existsSync(sixMatch));
  ok("10 non-matching kept", others.every((o) => existsSync(o)));
  ok("10 matching dir kept, no crash",
    existsSync(matchDir) && statSync(matchDir).isDirectory());
  ok("10 outside kept", existsSync(outside));
  let sweepOut = null, sweepThrew = null;
  try { sweepOut = mod.sweepJsonReports(join(SCRATCH, "no-such-dir")); }
  catch (e) { sweepThrew = e; }
  ok("10 sweep missing dir returns []", sweepThrew === null && JSON.stringify(sweepOut) === "[]",
    sweepThrew ? String(sweepThrew).slice(0, 120) : JSON.stringify(sweepOut));
}

// 11. ODD LABELS: unsafe scope characters never reach the file name
{
  const weird = join(SCRATCH, "we ird..dir \u00e9");
  mkdirSync(weird, { recursive: true });
  const wfile = join(weird, "a b;c$d.py");
  cpSync(join(FIX, "god.py"), wfile);
  const longDir = join(SCRATCH, "L".repeat(200));
  mkdirSync(longDir);
  const longFile = join(longDir, "g.py");
  cpSync(join(FIX, "god.py"), longFile);
  for (const [f, tag] of [[wfile, "weird"], [longFile, "long"]]) {
    const r = await run({ files: [f] }, SCRATCH);
    const ps = jsonPaths(textOf(r));
    ok(`11 ${tag}: one json line`, ps.length === 1, JSON.stringify(ps));
    ok(`11 ${tag}: dirname exact`, dirname(ps[0]) === join(SCRATCH, mod.jsonDirName()), ps[0]);
    const b = basename(ps[0]);
    ok(`11 ${tag}: basename safe and short`,
      /^slop-[A-Za-z0-9._-]+\.json$/.test(b) && !b.includes("/") && Buffer.byteLength(b) < 255, b);
    ok(`11 ${tag}: parses`, parseFile(ps[0]).reference !== undefined);
  }
}

// 12. MUTATION: a mutating run writes the file too (tiny m.py + `true`,
// same input as muttest section 19: 4 sites, all survive).
{
  const mp = mkdtempSync(join(SCRATCH, "mut-"));
  writeFileSync(join(mp, "m.py"), "def h(a):\n    return a > 1 and a > 2\n");
  writeFileSync(join(mp, "check.py"), "pass\n");
  const r12 = await run({ files: [join(mp, "m.py")], mutate: true, testCommand: "true" }, mp);
  const t12 = textOf(r12);
  const p12 = jsonPaths(t12)[0];
  ok("12 json parses", typeof p12 === "string" && parseFile(p12).reference !== undefined, String(p12));
  const f12 = parseFile(p12);
  ok("12 mut_forms/survivors present",
    Array.isArray(f12.reference.mut_forms) && Array.isArray(f12.reference.survivors) &&
    f12.reference.mut_forms.length > 0 && f12.reference.survivors.length > 0);
  ok("12 mut count and json lines",
    /^reference: mut \d+ above of \d+$/m.test(t12) && jsonPaths(t12).length === 1,
    t12.split("\n").filter((l) => /^reference: mut|^json: /.test(l)).join(" | "));
  const mutLine = f12.reference.lines.find((l) => l.id === "mut");
  ok("12 roll-up 4 checked 4 above",
    mutLine.checked === 4 && mutLine.above === 4, JSON.stringify(mutLine));
  checkHoist(readFileSync(p12, "utf8"), f12, "mut file");
  ok("12 no mut leftovers",
    readdirSync(SCRATCH).filter((f) => f.startsWith(`pi-slop-mut-${process.pid}-`)).length === 0,
    JSON.stringify(readdirSync(SCRATCH).filter((f) => f.startsWith("pi-slop-mut-"))));
}

// 13. /slop COMMAND: notify carries the json line; --to-file markdown stays top-N
{
  const cdir = join(SCRATCH, "cmd");
  mkdirSync(cdir);
  for (const n of ["three_a.py", "three_b.py", "three_c.py"]) cpSync(join(DUP, n), join(cdir, n));
  const md = join(SCRATCH, "cmd-report.md");
  const seen = [];
  await calls.cmd.handler(`${cdir} --top-n 1 --to-file ${md}`,
    { cwd: SCRATCH, ui: { setWidget() {}, notify: (t) => seen.push(String(t)), theme } });
  const ct = seen.join("\n");
  const cm = ct.match(/^json: (\S+)$/m);
  ok("13 json line parses", Boolean(cm) && parseFile(cm[1]).reference !== undefined,
    ct.split("\n").filter((l) => /^json: /.test(l)).join(" | ").slice(0, 160));
  const mdb = readFileSync(md, "utf8");
  const cf = parseFile(cm[1]);
  ok("13 markdown Re-measure shape",
    mdb.includes(`- **Re-measure**: \`${cf.reference.remeasure.command}\``) &&
    cf.reference.remeasure.command.startsWith("/slop "), cf.reference.remeasure.command);
  const refTail = mdb.slice(mdb.indexOf("## Reference lines"));
  ok("13 markdown stays top-N, not a pointer",
    mdb.includes("## Reference lines") && (refTail.match(/^### `/gm) || []).length <= 1 &&
    !mdb.includes(cm[1]), `${(refTail.match(/^### `/gm) || []).length} headings`);
}

// 14. Same input as the CLI test gives the same verdict line and bands
{
  const r14 = await run({ files: [join(FIX, "god.py")] }, FIX);
  const first = textOf(r14).split("\n")[0];
  ok("14 status line holds", /^SLOP \w+ \[god\.py\]/.test(first), first);
  const w14 = (first.match(/^SLOP (\w+) /) || [])[1];
  // No top-level verdict key exists (verdicts live on file rows); the word
  // in the line must equal verdictWord of the details.
  ok("14 verdict word matches details", mod.verdictWord(r14.details) === w14,
    `${w14} vs ${mod.verdictWord(r14.details)}`);
  const m14 = (await mod.measure({ cwd: FIX, mode: "files", files: [join(FIX, "god.py")] })).report;
  ok("14 band inputs unchanged",
    r14.details.verbosity === m14.verbosity && r14.details.erosion === m14.erosion &&
    r14.details.cog_erosion === m14.cog_erosion,
    JSON.stringify([r14.details.verbosity, r14.details.erosion, r14.details.cog_erosion]));
  ok("14 no gate words", !/pass|fail/i.test(first), first);
}

process.env.TMPDIR = SAVED_TMPDIR;
rmSync(SCRATCH, { recursive: true, force: true });
console.log(`\n--- ${pass} pass, ${fail} fail ---`);
if (fail) process.exit(1);
