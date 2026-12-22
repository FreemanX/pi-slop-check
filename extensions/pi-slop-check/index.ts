/**
 * pi-slop-check extension — self-contained SlopCodeBench verbosity+erosion.
 *
 * Measures verbosity + erosion with python3 3.9+ stdlib + node + npx ast-grep.
 * No package installs at runtime.
 *
 * Scores:
 *   total_loc = sum of SLOC lines per file
 *   verbosity = |clone SLOC ∪ ast-grep SLOC ∪ structural SLOC| / total_loc
 *   erosion   = Σ CC·√SLOC(high CC>10) / Σ CC·√SLOC(all)
 *   cog       = same with cognitive complexity > 10
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
const execFileAsync = promisify(execFile);
import { closeSync, copyFileSync, createWriteStream, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Directory of a file: URL. Not URL.pathname: that keeps percent-escapes, so an
 *  install path with a space or non-ASCII name would not be found. Exported for tests. */
export function moduleDir(url: string): string {
  return dirname(fileURLToPath(url));
}
const EXT_DIR = process.env.SLOP_ANALYZER_DIR ?? moduleDir(import.meta.url);

/** Expand a leading `~` (Node's resolve() doesn't). */
function expandHome(p: string): string {
  if (p === "~" || p.startsWith("~/")) return join(homedir(), p.slice(1));
  return p;
}
const ANALYZE_PY = join(EXT_DIR, "analyze.py");

/** True when `name` is an executable file on PATH. */
function onPath(name: string): boolean {
  for (const dir of (process.env.PATH ?? "").split(":")) {
    try {
      const st = statSync(join(dir || ".", name));
      if (st.isFile() && (st.mode & 0o111) !== 0) return true;
    } catch { /* not in this dir */ }
  }
  return false;
}

/** Python for analyze.py: `python3` (3.9+) on PATH.
 *  Call only when Python files need measuring, so a scope with no Python
 *  files never fails for want of an interpreter. */
function pythonInterpreter(): string {
  if (!onPath("python3"))
    throw new Error("no Python interpreter found: python3 is not on PATH " +
      "(install it, or measure a scope with no Python files)");
  return "python3";
}

const RULES_DIR = join(EXT_DIR, "resources", "slop_rules");
const ENGINE = "pi-slop-check (verbosity+erosion/cog)";
const HIGH = 10;
const STRUCT_IDS = ["trivial-wrapper", "low-use-short-function"];
// Self-contained bundle of analyze_generic.mjs + its npm deps (scripts/build.sh):
// installs copy the package without running npm install.
const ANALYZE_GENERIC = join(EXT_DIR, "analyze_generic.bundle.mjs");
const PY_EXT = new Set([".py", ".pyw"]);
// Everything else goes through the generic walker (analyze_generic.mjs):
// tree-sitter grammars. .h -> C++.
const GENERIC_EXT = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs",
  ".c", ".h", ".cc", ".cpp", ".cxx", ".c++", ".hh", ".hpp", ".hxx", ".rs"]);
const extOf = (f: string) => { const d = f.lastIndexOf("."); return d >= 0 ? f.slice(d).toLowerCase() : ""; };
const isSupported = (f: string) => { const e = extOf(f); return PY_EXT.has(e) || GENERIC_EXT.has(e); };
const SUPPORTED_DESC = ".py/.ts/.tsx/.js/.jsx/.c/.cpp/.h/.rs";
const DEFAULT_DIR_EXCLUDES = new Set([
  ".git", ".venv", "venv", "env", ".env", "__pycache__", "build", "dist",
  "node_modules", "site-packages", ".mypy_cache", ".pytest_cache",
  ".ruff_cache", ".tox", "target", ".next", ".nuxt", ".cache",
]);
// Component-wise test detection. Substring matching was wrong: it treated any
// path containing "test" (e.g. /tmp/sloptest, repos named "latest") as tests.
const TEST_DIRS = new Set(["test", "tests", "__tests__", "spec", "specs", "testdata"]);
const TEST_FILE_RE = /(^|[._-])(test|spec)s?([._-]|$)/i;
// CamelCase suffix, the usual C++ convention (BufferTest.cpp). Case-
// sensitive, so words that merely end in "test" (Latest, contest) are kept.
const CAMEL_TEST_RE = /[A-Za-z0-9](Test|Tests|Spec)$/;

interface Fn { file: string; name: string; qualified: string; kind: string;
  start: number; end: number; sloc: number; cc: number; cog: number;
  decorators: number; dunder: boolean; }
interface CloneCand { file: string; start: number; end: number; hash: string; }

export function isTestPath(p: string): boolean {
  const parts = p.split("/").filter(Boolean);
  if (parts.some((c) => TEST_DIRS.has(c.toLowerCase()))) return true;
  const base = parts[parts.length - 1] ?? "";
  const stem = base.replace(/\.[^.]+$/, "");
  return TEST_FILE_RE.test(stem) || TEST_FILE_RE.test(base) || CAMEL_TEST_RE.test(stem);
}

function insideRoot(full: string, rootReal: string): boolean {
  const real = realDir(full);
  return real === rootReal || real.startsWith(rootReal + "/");
}

function walkEntry(out: string[], d: string, e: string, includeTests: boolean, dir: string, seen: Set<string>, rootReal: string): void {
  if (DEFAULT_DIR_EXCLUDES.has(e)) return;
  const full = join(d, e);
  let st;
  try { st = statSync(full); } catch { return; }
  if (st.isDirectory()) {
    if (!insideRoot(full, rootReal)) return; // don't escape via symlinks
    walkInto(out, full, includeTests, dir, seen, rootReal);
    return;
  }
  if (!st.isFile()) return;
  if (!isSupported(full)) return;
  if (!includeTests && isTestPath(relative(dir, full))) return;
  out.push(full);
}

// Generated code is marked by the generated tag in the file header (the tag
// is assembled here so this file is not itself flagged) or lives under
// __generated__/. Only the first 4 KB are read: a tag further down is missed.
const GENERATED_TAG = "@" + "generated";
const GENERATED_TAG_RE = new RegExp(`${GENERATED_TAG}\\b`);
const GENERATED_HEADER_BYTES = 4096;
const GENERATED_DIR_RE = /(^|\/)__generated__\//;

function isGenerated(file: string): boolean {
  if (GENERATED_DIR_RE.test(file)) return true;
  let fd: number | undefined;
  try {
    fd = openSync(file, "r");
    const buf = Buffer.alloc(GENERATED_HEADER_BYTES);
    return GENERATED_TAG_RE.test(buf.toString("utf8", 0, readSync(fd, buf, 0, buf.length, 0)));
  } catch { return false; }
  finally { if (fd !== undefined) closeSync(fd); }
}

type SkippedFile = { file: string; skipped: true; error: string };

/** Drop generated files unless the user named the files explicitly. */
function splitGenerated(files: string[], explicit: boolean): { files: string[]; skipped: SkippedFile[] } {
  if (explicit) return { files, skipped: [] };
  const skipped: SkippedFile[] = [];
  const kept = files.filter((f) => !isGenerated(f) || !skipped.push({ file: f, skipped: true, error: "skipped: generated" }));
  if (!kept.length && skipped.length)
    throw new Error(`all ${skipped.length} file(s) in scope are generated (${GENERATED_TAG} header or __generated__/ path); name the files explicitly to measure them`);
  return { files: kept, skipped };
}

function realDir(d: string): string {
  try { return realpathSync(d); } catch { return d; }
}

/** The temp dir by its realpath, so staged dirs are named the way the paths
 *  compared against them are (realpath of a not-yet-created dir is a no-op). */
function realTmp(): string {
  return realDir(tmpdir());
}

function walkInto(out: string[], d: string, includeTests: boolean, dir: string, seen: Set<string>, rootReal: string): void {
  const real = realDir(d);
  if (seen.has(real)) return; // symlink cycle
  seen.add(real);
  let entries: string[] = [];
  try { entries = readdirSync(d); } catch { return; }
  for (const e of entries) {
    if (out.length >= MAX_WALK_FILES) return;
    walkEntry(out, d, e, includeTests, dir, seen, rootReal);
  }
}

function walk(dir: string, includeTests: boolean): string[] {
  const out: string[] = [];
  walkInto(out, dir, includeTests, dir, new Set(), realDir(dir) ?? dir);
  return out.sort();
}

const MAX_WALK_FILES = 5000;
const NO_TARGET = "nothing to measure: pass a commit hash, directory or files";
/** Reject an empty or whitespace-only value so it never silently means cwd. */
function requireTarget(v: unknown, name: string): string {
  if (typeof v !== "string" || !v.trim()) throw new Error(`empty ${name}: ${NO_TARGET}`);
  return v;
}
/** Verdict bands. Calibrated in README (paper ratios + human-vs-agent gap):
 *  verbosity good<0.05 bad>0.15; erosion good<0.3 bad>0.6. Deltas across
 *  iterations matter more than absolutes (paper §3: erosion rises in 77%). */
export type Band = "good" | "watch" | "bad";
export const VERBOSITY_BANDS = { goodMax: 0.05, badMin: 0.15 } as const;
export const EROSION_BANDS = { goodMax: 0.3, badMin: 0.6 } as const;
export function band(value: number, goodMax: number, badMin: number): Band {
  return value < goodMax ? "good" : value >= badMin ? "bad" : "watch";
}
/** Band colors: green / orange / red. Good+bad use theme slots so they adapt
 *  to light/dark themes; watch is explicit truecolor orange (theme `warning`
 *  is yellow, which reads as caution-less in most terminals). */
const ORANGE = "\x1b[38;2;255;140;0m";
const COLOR_RESET = "\x1b[39m";
export function bandColor(theme: any, b: Band): (s: string) => string {
  if (b === "good") return (s: string) => theme.fg("success", s);
  if (b === "bad") return (s: string) => theme.fg("error", s);
  return (s: string) => `${ORANGE}${s}${COLOR_RESET}`;
}
/** Async subprocess runner (never spawnSync: it blocks the TUI event loop
 *  and no progress can repaint). Respects AbortSignal via execFile. */
async function run(cmd: string, args: string[], opts: { cwd?: string; timeout?: number; signal?: AbortSignal; input?: string }) {
  const p = execFileAsync(cmd, args, { cwd: opts.cwd, encoding: "utf8",
    timeout: opts.timeout ?? 180000, maxBuffer: 512 * 1024 * 1024, signal: opts.signal });
  if (opts.input !== undefined) p.child.stdin?.end(opts.input);
  return p;
}
export function worst(...bands: Band[]): Band {
  return bands.includes("bad") ? "bad" : bands.includes("watch") ? "watch" : "good";
}

export function verdictWord(report: any): string {
  return worst(
    band(report.verbosity, VERBOSITY_BANDS.goodMax, VERBOSITY_BANDS.badMin),
    band(report.erosion, EROSION_BANDS.goodMax, EROSION_BANDS.badMin),
    band(report.cog_erosion, EROSION_BANDS.goodMax, EROSION_BANDS.badMin)).toUpperCase();
}

export function verdictLine(report: any): string {
  return verdictLineWith(report, scopeLabel(report));
}

function verdictLineWith(report: any, scope: string): string {
  const vb = band(report.verbosity, VERBOSITY_BANDS.goodMax, VERBOSITY_BANDS.badMin);
  const eb = band(report.erosion, EROSION_BANDS.goodMax, EROSION_BANDS.badMin);
  const cb = band(report.cog_erosion, EROSION_BANDS.goodMax, EROSION_BANDS.badMin);
  const w = worst(vb, eb, cb);
  return `SLOP ${w.toUpperCase()} [${scope}] — verbosity ${report.verbosity.toFixed(3)} (${vb}) · ` +
    `erosion ${report.erosion.toFixed(3)} (${eb}) · cog ${report.cog_erosion.toFixed(3)} (${cb}) · ` +
    `${report.files_scanned} files, ${report.total_loc} SLOC, ${report.high_cc_functions}/${report.total_functions} high-CC`;
}

export function verdictLineColored(report: any, theme: any): string {
  if (!theme || typeof theme.fg !== "function") return verdictLine(report);
  const vb = band(report.verbosity, VERBOSITY_BANDS.goodMax, VERBOSITY_BANDS.badMin);
  const eb = band(report.erosion, EROSION_BANDS.goodMax, EROSION_BANDS.badMin);
  const cb = band(report.cog_erosion, EROSION_BANDS.goodMax, EROSION_BANDS.badMin);
  const w = worst(vb, eb, cb);
  const dim = (s: string) => (theme?.fg ? theme.fg("dim", s) : s);
  return bandColor(theme, w)(`SLOP ${w.toUpperCase()}`) + dim(` [${scopeLabel(report)}]`) +
    ` — verbosity ${bandColor(theme, vb)(report.verbosity.toFixed(3))} (${vb}) · ` +
    `erosion ${bandColor(theme, eb)(report.erosion.toFixed(3))} (${eb}) · ` +
    `cog ${bandColor(theme, cb)(report.cog_erosion.toFixed(3))} (${cb})` +
    dim(` · ${report.files_scanned} files, ${report.total_loc} SLOC, ${report.high_cc_functions}/${report.total_functions} high-CC`);
}

export function detailBlock(report: any, _cwd: string): string {
  const n = report.top_n ?? DEFAULT_TOP_N;
  const files = (report.top_files ?? []).flatMap((f: any) => [
    `  ${f.high_cc_functions ? "✖" : "·"} ${f.file}  v ${f.verbosity} · e ${f.erosion} · ${f.flagged_loc}/${f.sloc} flagged · ${f.high_cc_functions} high-CC`,
    ...(f.reasons ?? []).map((r: string) => `      why: ${r}`),
    ...(f.actions ?? []).slice(0, 2).map((a: string) => `      fix: ${a}`),
  ]).join("\n");
  const fns = (report.top_eroded ?? []).slice(0, n).map((f: any) =>
    `  ${f.eroded ? "✖" : "·"} ${f.file} ${f.name}:${f.line} CC ${f.cc} cog ${f.cog} SLOC ${f.sloc} mass ${f.mass}`).join("\n");
  return `clones ${report.clone_loc} SLOC · rules ${report.ast_grep_flagged_loc} SLOC · ` +
    `wrappers ${report.structural_rule_findings} · mass ${report.total_mass} (high ${report.high_cc_mass})\n` +
    `Top ${n} slop files:\n${files || "  (none)"}\n` +
    `Top ${n} eroded functions:\n${fns || "  (none)"}` + addedDirectivesLine(report);
}

function addedDirectivesLine(report: any): string {
  const added = (report.directives?.not_honored ?? []) as any[];
  if (!added.length) return "";
  return `\nDirectives added in this change (not honored): ${added.map((d) => `${d.file}:${d.line}`).join(", ")}`;
}

/** Identifiable default report name: scope + timestamp, filesystem-safe. */
/** Filesystem-safe scope label ([A-Za-z0-9._-] only), shared by both report paths. */
function scopeSlug(report: any): string {
  const raw = scopeLabel(report).replace(/^\.\.\.\//, "");      // ".../repo/hash" -> "repo/hash"
  return raw.replace(/\.\.(?=\w)/g, "-to-").replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "").slice(0, 48) || "scope";
}

export function defaultReportPath(report: any, now: Date = new Date()): string {
  // Named after the same scope label as the status line.
  const ts = now.toISOString().replace(/[:.]/g, "-").replace("T", "_").slice(0, 19);
  return join(homedir(), "slop-reports", `slop-${scopeSlug(report)}-${ts}.md`);
}

function mdTable(headers: string[], rows: (string | number)[][]): string {
  if (!rows.length) return "_(none)_\n";
  return `| ${headers.join(" | ")} |\n| ${headers.map(() => "---").join(" | ")} |\n` +
    rows.map((r) => `| ${r.join(" | ")} |`).join("\n") + "\n";
}

function scopeLineOf(s: any): string {
  if (s.commit) return `commit ${String(s.commit).slice(0, 12)}${s.title ? ` — ${s.title}` : ""}`;
  if (s.mode === "path") return `directory \`${s.target}\` (recursive)`;
  if (s.mode === "files") return `explicit file list: ${s.target}`;
  return String(s.target ?? "scope");
}

/** One-word-ish scope for the status line: which commit/path/files was measured. */
export function scopeLabel(report: any): string {
  const s = report.scope ?? {};
  if (s.commit) return String(s.commit).slice(0, 12);
  if (s.mode === "path") return String(s.target ?? "path");
  return String(s.target ?? `${s.files} files`);
}

function mdIntro(): string[] {
  return [
    "## What this report is", "",
    "An automated measurement over a defined set of source files, in two layers.",
    "The verdict layer (verbosity, erosion, cog) is a **purely static, mechanical",
    "rule set**: it parses the code, counts branches and lines, matches fixed",
    "patterns, and hashes structures to find duplicates. The reference layer",
    "(CRAP, near-duplicate functions, mutation) reads individual functions",
    "against fixed reference lines and never changes the verdict. Neither layer",
    "understands the code's purpose.",
    "",
    "The base measurement itself executes nothing. Coverage reading,",
    "--coverage-command and --mutate run or read the project's tests (see",
    "the README).",
    "",
    "**Treat the numbers as a reference, not a verdict on the project.** What",
    "counts as a correct or well-designed implementation depends on the project's",
    "own requirements, constraints and conventions, which this measurement cannot",
    "see. Use it to find places worth a human look.",
    "",
    "**The relationship is one-directional**: code that is genuinely bad usually",
    "does score badly here — sprawling duplication and god functions are visible",
    "to mechanical rules. But a good score does **not** mean the project is well",
    "implemented or well designed. Clean, non-duplicated, low-complexity code can",
    "still have the wrong architecture, wrong abstractions, missing tests, poor",
    "naming, race conditions, or simply solve the wrong problem. A good score only",
    "says the code is free of *these specific* mechanical smells.",
    "",
    "It does **not** check correctness, tests, security, or style;",
    "it measures how *redundant* and how *complexity-concentrated* the code is.",
    "",
    "The verdict signals come from the SlopCodeBench paper",
    "([arXiv:2603.24755](https://arxiv.org/abs/2603.24755)), which studies how code",
    "quality degrades as coding agents extend their own work:",
    "",
    "- **Verbosity** — how much of the code is duplicated, matches a known",
    "  wasteful pattern, or exists only to forward a call. High verbosity means",
    "  there is more code than the behaviour needs.",
    "- **Erosion** — how much of the code's decision-making is piled into a few",
    "  oversized functions. High erosion means the logic is concentrated in",
    "  places that are hard to change safely.",
    "",
    "Both are ratios between 0 and 1, where lower is better. A codebase can be",
    "fine on one and poor on the other: copy-paste without giant functions scores",
    "badly on verbosity only; one 400-line god function scores badly on erosion only.",
  ];
}

function mdGlossary(): string[] {
  return [
    "", "## Terms used below", "",
    mdTable(["Term", "Meaning"], [
      ["**SLOC**", "Source Lines Of Code — lines with actual code, excluding blank lines, comments and docstrings."],
      ["**CC** (cyclomatic complexity)", "Number of independent paths through a function: 1 + each `if`/`for`/`while`/`except`/`case`/`&&`/`||`/ternary. A straight-line function is 1; more branching means a higher number."],
      ["**cog** (cognitive complexity)", "Like CC but weighted by nesting, so deeply nested branches cost more than flat ones. Approximates how hard the code is for a person to follow."],
      ["**high-CC function**", `A function whose CC is above ${HIGH}. The cutoff follows the Radon/flake8 convention for "too complex".`],
      ["**mass**", "A function's weight in the erosion score: `CC × √SLOC`. Branching counts more than sheer length, so a long-but-simple function does not dominate."],
      ["**flagged SLOC**", "Lines counted as verbose. A line is flagged once even if several findings hit it."],
      ["**clone block**", "A duplicated chunk of code (matched on structure, not text, so renamed variables still match) appearing two or more times in the measured set."],
      ["**slop rule**", "One of 197 patterns for avoidable code (e.g. `for i in range(len(x))`, `d.get(k, None)`). Python only."],
      ["**wrapper**", "A function whose whole body forwards its arguments to another function, adding nothing."],
      ["**band**", "good / watch / bad, from the thresholds in the next section."],
      ["**CRAP**", "Change Risk Anti-Patterns: CC^2 * (1-coverage)^3 + CC per function. High CC reads high even at full coverage; low coverage hurts more when CC is high."],
      ["**coverage**", "Share of a function's listed executable lines hit by tests (0-1): covered / listed lines in the span, from an LCOV report, or the BRDA branch-taken share when the span holds branch records. A multi-line statement lists once, on its first line. A span with no listed line is not checked."],
      ["**na**", "Not available (N/A): no value was computed (for example, CRAP without a coverage file)."],
      ["**reference line**", "A fixed number (CRAP 10 per function) that candidates are read against. Above the line means worth a look, not a failure."],
      ["**near-duplicate**", "Two Python functions whose normalized subtree-print sets score Jaccard 0.8 or higher: same operations in the same shape, no matter how locals are named."],
      ["**similarity**", "Jaccard index |A n B| / |A u B| over two functions' subtree-print sets (0-1); 1.0 reads identical."],
      ["**subtree print**", "The printed form of one normalized subtree; a function's fingerprint is the set of all its subtree prints plus every atom."],
      ["**mutant**", "One mechanical change to the code (e.g. `>` to `>=`), run against the project's own test command in a temp copy."],
      ["**killed**", "A mutant the tests caught: the test command failed or timed out with the change applied."],
      ["**survived**", "A mutant the tests missed: the test command still passed with the change applied."],
      ["**uncovered**", "A mutant site whose line the coverage report never hits, so it is never run; uncovered code may be intentional."],
      ["**equivalent mutant**", "A mutant that leaves behavior unchanged (e.g. `a + 0` to `a - 0`); it cannot be killed by any test, so a survivor is not always a missing test."],
      ["**coverage run**", "Running a custom command (--coverage-command) that writes an LCOV file. Nothing expensive runs unless asked."],
    ]),
  ];
}

function scopeExtras(report: any, s: any): string[] {
  const extras: string[] = [];
  if (s.note) extras.push(`- **Note**: ${s.note}`);
  if (Array.isArray(s.skipped) && s.skipped.length) extras.push(`- **Files skipped** (deleted or renamed at the measured revision): ${s.skipped.length}`);
  if (Array.isArray(report.warnings) && report.warnings.length) extras.push(`- **Warnings**: ${report.warnings.join("; ")}`);
  if (report.coverage_run) {
    const r = report.coverage_run;
    extras.push(`- **Coverage run**: ${r.mode}: \`${r.command}\` (${r.seconds?.toFixed(1) ?? 0}s, exit ${r.exit ?? "?"}) - out ${r.out}, log ${r.log}`);
  }
  return [...extras, ...directiveNote(report.directives)];
}

/** Mention suppression comments only when some were found, without how-to. */
function directiveNote(d: any): string[] {
  if (!d?.honored) return [];
  return d.base_checked
    ? [`- **Suppression comments honored**: ${d.honored} (present before this change)`]
    : [`- **Note**: ${d.honored} suppression comment(s) in the code were honored. This scope has no base revision, so it could not be checked whether they are new.`];
}

function mdScopeSection(report: any, cwd: string, now: Date): string[] {
  const s = report.scope ?? {};
  const extras = scopeExtras(report, s);
  return [
    "", "## What was measured", "",
    `- **Scope**: ${scopeLineOf(s)}`,
    `- **Size**: ${report.files_scanned} file(s), ${report.total_loc} SLOC, ${report.total_functions} function(s)`,
    `- **Languages covered**: Python, TypeScript (incl. TSX), JavaScript (incl. JSX), C, C++, Rust. Test files are excluded unless explicitly requested. Generated files (${GENERATED_TAG} header or \`__generated__/\` path) are excluded unless named explicitly. Reference lines are Python-only.`,
    `- **Measured at**: ${now.toISOString()} (working directory \`${cwd}\`)`,
    `- **Measured by**: ${report.engine}`,
    ...extras,
  ];
}

function mdScores(report: any): string[] {
  const row = (name: string, v: number, g: number, b: number, reads: string) =>
    [name, v.toFixed(3), BAND_MARK[band(v, g, b)] + " " + band(v, g, b), `< ${g}`, reads];
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  return [
    "", "## Results", "",
    mdTable(["Metric", "Value", "Band", "Good if", "Reads as"], [
      row("verbosity", report.verbosity, VERBOSITY_BANDS.goodMax, VERBOSITY_BANDS.badMin,
        `${pct(report.verbosity)} of code lines are duplicated, rule-flagged, or wrappers`),
      row("erosion", report.erosion, EROSION_BANDS.goodMax, EROSION_BANDS.badMin,
        `${pct(report.erosion)} of branching weight sits in functions over CC ${HIGH}`),
      row("cog_erosion", report.cog_erosion, EROSION_BANDS.goodMax, EROSION_BANDS.badMin,
        `${pct(report.cog_erosion)} of nesting-weighted complexity sits in the hardest functions`),
    ]),
    `**Verbosity detail**: ${report.verbosity_flagged_loc} of ${report.total_loc} SLOC flagged — ` +
      `${report.clone_loc} in clone blocks, ${report.ast_grep_flagged_loc} on slop-rule hits, ` +
      `${report.structural_rule_loc} in wrappers (${report.structural_rule_findings} wrapper function(s)). Overlaps counted once.`,
    "",
    `**Erosion detail**: total function mass ${report.total_mass}; ${report.high_cc_mass} of it (${pct(report.erosion)}) ` +
      `belongs to the ${report.high_cc_functions} function(s) with CC > ${HIGH}, out of ${report.total_functions} function(s).`,
  ];
}

const BAND_MARK: Record<string, string> = { good: "✅", watch: "⚠️", bad: "❌" };

function mdFileFindings(report: any, n: number): string[] {
  const files = (report.top_files ?? []) as any[];
  if (!files.length) return ["", `## Findings`, "", "_Nothing flagged: no duplicated blocks, no slop-rule hits, no function over CC 10._"];
  const out: string[] = ["", `## Why these ${Math.min(n, files.length)} files scored this way`, ""];
  for (const f of files) {
    out.push(`### ${BAND_MARK[f.verdict] ?? ""} \`${f.file}\` — ${String(f.verdict).toUpperCase()}`, "");
    out.push(`verbosity ${f.verbosity} · erosion ${f.erosion} · ${f.flagged_loc}/${f.sloc} SLOC flagged · ${f.high_cc_functions} function(s) over CC ${HIGH}`, "");
    for (const r of f.reasons ?? []) out.push(`- **Why**: ${r}`);
    for (const a of f.actions ?? []) out.push(`- **Fix**: ${a}`);
    out.push("");
  }
  return out;
}

function mdCriteria(): string[] {
  return [
    "", "## How the scores are computed", "",
    `- **verbosity** = flagged SLOC ÷ total SLOC. Flagged = clone blocks ∪ slop-rule hits ∪ wrappers (each line counted once). Bands: good < ${VERBOSITY_BANDS.goodMax}, watch ${VERBOSITY_BANDS.goodMax}–${VERBOSITY_BANDS.badMin}, bad ≥ ${VERBOSITY_BANDS.badMin}.`,
    `- **erosion** = mass of high-CC functions ÷ mass of all functions, where mass = CC × √SLOC and high-CC means CC > ${HIGH}. Bands: good < ${EROSION_BANDS.goodMax}, watch ${EROSION_BANDS.goodMax}–${EROSION_BANDS.badMin}, bad ≥ ${EROSION_BANDS.badMin}.`,
    `- **cog_erosion** = the same ratio using cognitive complexity instead of CC, so deep nesting is penalised. Same bands.`,
    "- The overall verdict is the worst band of the three.",
    "- **crap** = CC^2 * (1-coverage)^3 + CC per function (Python only, needs `--coverage`); the reference line is 10, and exactly 10.0 reads above.",
    "- **dup** = Jaccard similarity over two functions' normalized subtree-print sets; the reference line is 0.8, over units of at least 4 lines and 20 nodes.",
    "- **mut** = one-change mutants run against the project's test command in a temp overlay (opt-in `--mutate` only); the reference line is no survivors and no uncovered sites.",
  ];
}

function mdCaveats(): string[] {
  return [
    "", "## Reading the numbers responsibly", "",
    "- **Change over time beats any single value.** Re-measure the same scope after",
    "  edits; a rising score is the signal the underlying research cares about.",
    "- **Small scopes exaggerate.** A 6-line file with 3 flagged lines scores 0.5.",
    "  Always read the scores next to the SLOC count.",
    "- **Some duplication and complexity is justified.** These are prompts for a",
    "  human judgement call, not defects to fix on sight.",
    "- **A clean report is not an endorsement.** Passing the verdict checks says",
    "  nothing about design, correctness, test coverage, or fitness for purpose;",
    "  those remain the project's own responsibility to judge.",
    "- **Coverage limits**: slop rules and wrapper detection are Python-only;",
    "  TypeScript, JavaScript, C, C++, Rust contribute clones, complexity and",
    "  SLOC. C/C++ is parsed without running the preprocessor, so heavy macro use",
    "  can blur function boundaries.",
    "- **Reference candidates may be intentional.** A candidate above a reference line is",
    "  a prompt for judgment, not a defect: duplication may be deliberate, glue code and",
    "  test-support code may be simple on purpose, and some code is intentionally untested.",
    "- **Some near-duplicates are clearer than the abstraction.** Two similar functions",
    "  may be easier to read apart than forced through one helper; merge them only",
    "  when the shared shape is genuinely one idea.",
    "- **Equivalent mutants cannot be killed.** A surviving mutant may change nothing",
    "  about the program's behavior; then no test can catch it, and the survivor",
    "  is information, not a missing test.",
    "- **Uncovered code may be intentional.** Some lines are deliberately untested",
    "  (defensive branches, compatibility shims); an uncovered site is a prompt",
    "  to look, not a demand for tests.",
    "- **The mutation overlay has limits.** A test that reaches the real tree by a",
    "  resolved absolute path never sees the mutant (then every mutant survives),",
    "  and files a test writes through symlinked directories land in the real tree.",
  ];
}

function mdReference(report: any, n: number): string[] {
  const ref = report.reference ?? { lines: [], candidates: [] };
  const out: string[] = [
    "", "## Reference lines", "",
    "CRAP per function, near-duplicate function pairs, and surviving mutants, read against fixed reference lines.",
    "The numbers are deterministic; whether a candidate matters is a judgment call (see the caveats below).",
    "Coverage and CRAP cover Python files only; other measured files are not checked.",
    "The mut line evaluates only with --mutate (otherwise it reads na); crap and dup evaluate on every run.", "",
    mdTable(["Line", "Reference", "Status", "Checked", "Above"],
      (ref.lines ?? []).map((l: any) => [l.id, l.reference, l.status, l.checked, l.above])),
  ];
  for (const l of (ref.lines ?? []).filter((x: any) => x.status === "na"))
    out.push(`- **${l.id}**: na (${l.na_reason})`);
  if ((ref.lines ?? []).some((x: any) => x.status === "na"))
    out.push("- **How to get a value**: pass `--coverage FILE` (LCOV); pass `--coverage-command CMD` to run a command that writes an LCOV file; `--mutate --test-command CMD` runs mutation (one test run per mutant).");
  for (const l of (ref.lines ?? []).filter((x: any) => x.not_checked_files))
    out.push(`- **${l.id}**: ${l.not_checked_files} measured non-Python file(s) not checked`);
  for (const l of (ref.lines ?? []).filter((x: any) => x.not_checked))
    out.push(`- **${l.id}**: ${l.not_checked} function(s) not checked (${l.not_checked_reason})`);
  for (const l of (ref.lines ?? []).filter((x: any) => x.truncated))
    out.push(`- **${l.id}**: pair list truncated at 2000 reported pairs`);
  const cands = ref.candidates ?? [];
  if (!cands.length) { out.push("_(no candidates above the reference line)_", ""); return out; }
  const shown = cands.slice(0, n);
  if (cands.length > shown.length) out.push(`_(top ${shown.length} of ${cands.length}; the tool details list all)_`, "");
  out.push("", "### Candidates", "");
  for (const c of shown) {
    out.push(refMdHeading(c), "",
      `- **Why**: ${c.computed}`, `- **Consider**: ${c.suggestion}`, `- **Scope**: ${c.scope_note}`,
      `- **Re-measure**: \`${(ref as any).remeasure.command}\``, "");
  }
  return out;
}

function mdDirectives(report: any): string[] {
  const list = (report.directives?.not_honored ?? []) as any[];
  if (!list.length) return [];
  return [
    "", "## Directives added in this change (not honored)", "",
    "These suppression comments are new in the measured change, so the code they",
    "cover was scored normally.", "",
    mdTable(["Location", "Comment", "Not honored"], list.map((x) => [
      `\`${x.file}:${x.line}\``, `\`${x.text}\``,
      x.rules ? x.rules.join(", ") : `function \`${x.func || "?"}\``,
    ])),
  ];
}

function mdTops(report: any, n: number): string[] {
  return [
    "", `## Top ${n} slop files`, "",
    mdTable(["File", "verdict", "verbosity", "erosion", "flagged/SLOC", "high-CC fns"],
      (report.top_files ?? []).map((f: any) => [`\`${f.file}\``, f.verdict ?? "", f.verbosity, f.erosion, `${f.flagged_loc}/${f.sloc}`, f.high_cc_functions])),
    ...mdFileFindings(report, n),
    `## Top ${n} eroded functions`, "",
    mdTable(["Function", "CC", "cog", "SLOC", "mass", `CC > ${HIGH}?`],
      (report.top_eroded ?? []).slice(0, n).map((f: any) => [`\`${f.file}\` ${f.name}:${f.line}`, f.cc, f.cog, f.sloc, f.mass, f.eroded ? "yes" : "no"])),
  ];
}

export function markdownReport(report: any, cwd: string, now: Date = new Date()): string {
  const n = report.top_n ?? DEFAULT_TOP_N;
  return [
    `# Code quality report — verdict: ${verdictWord(report)}`, "",
    ...mdIntro(),
    ...mdGlossary(),
    ...mdScopeSection(report, cwd, now),
    ...mdCriteria(),
    ...mdScores(report),
    ...mdReference(report, n),
    ...mdDirectives(report),
    ...mdTops(report, n),
    ...mdCaveats(),
  ].join("\n");
}

type ReportOutputs = { toFile?: string | true };

/** Write the report where asked. */
async function deliverReport(report: any, cwd: string, out: ReportOutputs):
    Promise<{ lines: string[]; report_path?: string; json_path?: string; json_error?: string }> {
  const report_path = out.toFile ? writeReport(report, cwd, out.toFile) : undefined;
  const lines = report_path ? [`report: ${report_path}`] : [];
  // An explicit report path inside a checkout would be committable by accident.
  if (out.toFile && typeof out.toFile === "string" && report_path) {
    const root = repoRootOf(report_path);
    if (root) lines.push(`note: report path is inside a repository (${root}); do not commit it`);
  }
  // The JSON file is always attempted; when it cannot be written the
  // measurement still completes and the caller says so on the json: line.
  let json_path: string | undefined;
  let json_error: string | undefined;
  try {
    json_path = writeJsonReport(report);
  } catch (e: any) {
    json_error = String(e?.message || e).trim().slice(0, 200);
  }
  return { lines, report_path, json_path, json_error };
}

export function writeReport(report: any, cwd: string, toFile: string | true): string {
  const path = toFile === true ? defaultReportPath(report) : resolve(cwd, expandHome(toFile));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, markdownReport(report, cwd));
  return path;
}

/**
 * Name of the private report dir under the system temp dir: per user (`pi-slop-<uid>`), so on a
 * multi-user host with a shared /tmp one user's dir never blocks another's. No uid (null; Windows has
 * no getuid): "pi-slop".
 */
export function jsonDirName(uid = typeof process.getuid === "function" ? process.getuid() : null) {
  return uid === null || uid === undefined ? "pi-slop" : `pi-slop-${uid}`;
}
const jsonDir = () => join(tmpdir(), jsonDirName());
// Names pi-slop-check writes: JSON reports, and coverage output + log.
const JSON_NAME_RE = /^(slop-[A-Za-z0-9._-]+\.json|cov-[A-Za-z0-9._-]+\.lcov(\.log)?)$/;
const JSON_SWEEP_MS = 7 * 24 * 3600 * 1000;
let jsonCounter = 0;

export function jsonReportPath(report: any, now: Date = new Date()): string {
  const ts = now.toISOString().replace(/[:.]/g, "-").replace("T", "_").slice(0, 19);
  const base = `slop-${scopeSlug(report)}`;
  // Two runs in the same second would otherwise share a name: insert a counter
  // before the timestamp until the path is free.
  for (let n = 0; ; n++) {
    const stem = n ? `${base}-${n}-${ts}-${process.pid}` : `${base}-${ts}-${process.pid}`;
    const p = join(jsonDir(), `${stem}.json`);
    if (!existsSync(p)) return p;
  }
}

/** The temp dir can be shared (/tmp on Linux): refuse a pre-existing report dir that is a symlink, owned by
 *  someone else, or open to group/other (the creator could swap files in it). */
function assertPrivateDir(dir: string): void {
  const st = lstatSync(dir);
  if (!st.isDirectory()) throw new Error(`${dir} is not a real directory`);
  if (process.getuid && st.uid !== process.getuid()) throw new Error(`${dir} is owned by another user`);
  if (st.mode & 0o077) throw new Error(`${dir} is not private (mode ${(st.mode & 0o777).toString(8)})`);
}

/** The private pi-slop directory, created 0700 and checked on every use. */
export function ensureJsonDir(): string {
  const dir = jsonDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  assertPrivateDir(dir);
  return dir;
}

/** The full structured result as JSON: atomic write (temp file + rename), 0600 in a 0700 dir. */
export function writeJsonReport(report: any, path?: string): string {
  const dest = path ?? jsonReportPath(report);
  const dir = dirname(dest);
  if (dir === jsonDir()) ensureJsonDir();
  else mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${dest}.${process.pid}.${jsonCounter++}.tmp.json`;
  // 'wx' fails on a pre-planted file or symlink instead of following it.
  writeFileSync(tmp, JSON.stringify(report) + "\n", { mode: 0o600, flag: "wx" });
  renameSync(tmp, dest);
  return dest;
}

/** Best-effort sweep of week-old JSON reports and coverage files. Bounded to this directory and
 *  name pattern only; anything else (other files, other dirs) is never touched. */
export function sweepJsonReports(dir: string = jsonDir()): string[] {
  const removed: string[] = [];
  let entries: string[] = [];
  try { entries = readdirSync(dir); } catch { return removed; }
  const cutoff = Date.now() - JSON_SWEEP_MS;
  for (const name of entries) {
    if (!JSON_NAME_RE.test(name)) continue;
    try {
      if (statSync(join(dir, name)).mtimeMs < cutoff) { unlinkSync(join(dir, name)); removed.push(name); }
    } catch { /* best effort */ }
  }
  return removed;
}

export interface Progress {
  stage(name: string, done: number, total: number): void;
  checkCancelled(): void;
}
type Analysis = { files: { file: string; sloc_lines: number[] }[]; functions: Fn[]; clones: CloneCand[];
  ignores: any[]; boundaries: any[]; errors: any[]; dup_pairs: any[]; dup_units: number; dup_truncated: boolean;
  mut_sites: any[] };
type AnalyzerGroup = { label: string; files: string[]; cmd: string; args: string[]; stage: number };

function mergeAnalysis(agg: Analysis, j: any): void {
  agg.files.push(...(j.files ?? []));
  agg.functions.push(...(j.functions ?? []));
  agg.clones.push(...(j.clones ?? []));
  agg.ignores.push(...(j.ignores ?? []));
  agg.boundaries.push(...(j.boundaries ?? []));
  agg.errors.push(...(j.errors ?? []));
  agg.dup_pairs.push(...(j.dup_pairs ?? []));
  agg.mut_sites.push(...(j.mut_sites ?? []));
  agg.dup_units += j.dup_units ?? 0;
  agg.dup_truncated = agg.dup_truncated || (j.dup_truncated ?? false);
}

const FILES_INLINE_MAX = 200;
let filesListCounter = 0;

async function runAnalyzerOnce(g: AnalyzerGroup, extra: string[], prog?: Progress & { signal?: AbortSignal }): Promise<Analysis> {
  let stdout: string;
  try {
    ({ stdout } = await run(g.cmd, [...g.args, ...extra], { signal: prog?.signal }));
  } catch (e: any) {
    throw new Error(`${g.label} analyzer failed: ${String(e?.stderr ?? e).slice(0, 500)}`);
  }
  return JSON.parse(stdout);
}

/** A file list past the inline limit goes to the analyzer as a JSON file path
 *  (ARG_MAX safety). */
async function runGroupLarge(g: AnalyzerGroup, agg: Analysis, prog?: Progress & { signal?: AbortSignal }): Promise<void> {
  const listFile = join(tmpdir(), `pi-slop-files-${process.pid}-${Date.now()}-${filesListCounter++}.json`);
  try {
    writeFileSync(listFile, JSON.stringify(g.files));
    mergeAnalysis(agg, await runAnalyzerOnce(g, ["--files-json", listFile], prog));
  } finally { removeFile(listFile); }
}

async function runGroup(g: AnalyzerGroup, agg: Analysis, prog?: Progress & { signal?: AbortSignal }): Promise<void> {
  if (!g.files.length) return;
  prog?.stage(`parsing ${g.files.length} ${g.label} files`, g.stage, 5); prog?.checkCancelled();
  if (g.files.length > FILES_INLINE_MAX) { await runGroupLarge(g, agg, prog); return; }
  mergeAnalysis(agg, await runAnalyzerOnce(g, g.files, prog));
}

async function runAnalyzer(files: string[], prog?: Progress & { signal?: AbortSignal }, coverageResolved?: string[], displayBase?: string, mutSites?: boolean): Promise<Analysis> {
  const agg: Analysis = { files: [], functions: [], clones: [], ignores: [], boundaries: [], errors: [],
    dup_pairs: [], dup_units: 0, dup_truncated: false, mut_sites: [] };
  const pick = (exts: Set<string>) => files.filter((f) => exts.has(extOf(f)));
  // Coverage is Python-only: only the Python analyzer reads LCOV.
  // --base lets analyze.py also match LCOV SF keys on the display-relative path.
  const covArgs = (coverageResolved ?? []).length
    ? [...coverageResolved!.flatMap((c) => ["--coverage", c]), ...(displayBase ? ["--base", displayBase] : [])]
    : [];
  const pyFiles = pick(PY_EXT);
  const groups: AnalyzerGroup[] = [
    ...(pyFiles.length
      ? [{ label: "Python", files: pyFiles, cmd: pythonInterpreter(),
          args: ["-W", "ignore", ANALYZE_PY, ...covArgs, ...(mutSites ? ["--mut-sites"] : [])], stage: 2 }]
      : []),
    { label: "TS/JS/C/C++/Rust", files: pick(GENERIC_EXT), cmd: "node", args: [ANALYZE_GENERIC], stage: 3 },
  ];
  for (const g of groups) await runGroup(g, agg, prog);
  return agg;
}

/** Report lines for files the parser could only partly read, files skipped with
 *  reasons, and files the analyzer could not read at all. */
function fileWarnings(errors: any[], displayBase: string): string[] {
  const out: string[] = [];
  const partial = errors.filter((e) => /parsed with syntax errors/.test(String(e.error))).length;
  if (partial)
    out.push(`${partial} file(s) contained syntax the parser could not fully read (often macros); they were measured anyway`);
  const skipped = errors.filter((e) => e.skipped);
  const shown = skipped.slice(0, 10)
    .map((e) => `${relative(realDir(displayBase), realDir(resolve(e.file)))} (${String(e.error).replace("skipped: ", "")})`);
  if (skipped.length > shown.length) shown.push(`and ${skipped.length - shown.length} more`);
  if (skipped.length) out.push(`${skipped.length} file(s) skipped: ${shown.join(", ")}`);
  const failed = errors.filter((e) => !e.skipped && !/parsed with syntax errors/.test(String(e.error)));
  const fshown = failed.slice(0, 10)
    .map((e) => `${relative(realDir(displayBase), realDir(resolve(e.file)))} (${String(e.error).slice(0, 120)})`);
  if (failed.length > fshown.length) fshown.push(`and ${failed.length - fshown.length} more`);
  if (failed.length) out.push(`${failed.length} file(s) could not be analyzed: ${fshown.join(", ")}`);
  return out;
}

export function loadRuleData(dir: string = RULES_DIR): { severities: Map<string, string>; thresholds: Map<string, number>; ids: Set<string>; messages: Map<string, string> } {
  const severities = new Map<string, string>();
  const thresholds = new Map<string, number>();
  const messages = new Map<string, string>();
  const ids = new Set<string>(STRUCT_IDS);
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".yaml")).sort()) {
    const text = readFileSync(join(dir, f), "utf8");
    for (const doc of text.split(/^---\s*$/m)) {
      const id = doc.match(/^\s*id:\s*(\S+)/m)?.[1];
      if (!id) continue;
      ids.add(id);
      severities.set(id, doc.match(/^\s*severity:\s*(\S+)/m)?.[1] ?? "warning");
      // The rule's own message is the fix advice; surface it in reports.
      const msg = doc.match(/^\s*message:\s*"((?:\\.|[^"\\])*)"/m)?.[1]?.replace(/\\"/g, '"') ?? doc.match(/^\s*message:\s*(.+)$/m)?.[1];
      if (msg) messages.set(id, msg.trim());
      const mm = doc.match(/min_file_count:\s*(\d+)/);
      if (mm && parseInt(mm[1], 10) > 1) thresholds.set(id, parseInt(mm[1], 10));
    }
  }
  return { severities, thresholds, ids, messages };
}

function removeFile(path: string): void {
  try { unlinkSync(path); } catch {}
}

function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (e: any) { return e?.code === "EPERM"; } // exists but owned by someone else
}

/** Reclaim temp dirs/files left by sessions that died mid-measurement.
 *  `finally` cleanup never runs on SIGKILL/crash, so without this every killed
 *  a commit measurement leaks a staged copy of the commit. Only dead-pid entries are
 *  removed, so concurrent live sessions are never touched. */
export function sweepStaleTemp(dir: string = tmpdir()): string[] {
  const removed: string[] = [];
  let entries: string[] = [];
  try { entries = readdirSync(dir); } catch { return removed; }
  for (const name of entries) {
    const m = name.match(/^pi-slop-(?:commit|rules|base|mut|files)-(\d+)-/);
    if (!m) continue;
    const pid = Number(m[1]);
    if (pid === process.pid || pidAlive(pid)) continue;
    try { rmSync(join(dir, name), { recursive: true, force: true }); removed.push(name); } catch {}
  }
  return removed;
}

let rulesFileCounter = 0;
let stageCounter = 0;
function combinedRulesFile(): string {
  const tmp = join(tmpdir(), `pi-slop-rules-${process.pid}-${Date.now()}-${rulesFileCounter++}.yaml`);
  let out = "";
  for (const f of readdirSync(RULES_DIR).filter((x) => x.endsWith(".yaml")).sort()) {
    const t = readFileSync(join(RULES_DIR, f), "utf8");
    out += t + (t.endsWith("\n") ? "" : "\n");
  }
  writeFileSync(tmp, out);
  return tmp;
}

/**
 * The ast-grep command: an installed `ast-grep` binary (brew, npm -g, cargo, pip: no network per
 * run), else npx fetching @ast-grep/cli. Not `sg`: on Linux that name is also shadow-utils' sg.
 */
export function astGrepCommand(has: (name: string) => boolean = onPath): [string, string[]] {
  return has("ast-grep") ? ["ast-grep", []] : ["npx", ["-y", "-p", "@ast-grep/cli", "ast-grep"]];
}

const AST_GREP_CHUNK = 400;

/** null when ast-grep could not run (none installed and npx has no registry access). */
async function runAstGrep(pyFiles: string[], rulesFile: string, signal?: AbortSignal): Promise<any[] | null> {
  if (!pyFiles.length) return [];
  const hits: any[] = [];
  // Many files exceed the OS argument limit: scan in bounded chunks and merge.
  for (let i = 0; i < pyFiles.length; i += AST_GREP_CHUNK) {
    const got = await runAstGrepChunk(pyFiles.slice(i, i + AST_GREP_CHUNK), rulesFile, signal);
    if (got === null) return null;
    hits.push(...got);
  }
  return hits.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

async function runAstGrepChunk(pyFiles: string[], rulesFile: string, signal?: AbortSignal): Promise<any[] | null> {
  let stdout: string;
  const [cmd, prefix] = astGrepCommand();
  try {
    ({ stdout } = await run(cmd, [...prefix, "scan", "--json=stream", "-r", rulesFile, ...pyFiles],
      { timeout: 180000, signal }));
  } catch (e) {
    if (signal?.aborted) throw new Error("slop cancelled");
    return null; // hard failure -> clones+erosion still produced; the caller warns
  }
  const hits: any[] = [];
  for (const line of (stdout ?? "").split("\n")) {
    if (!line.trim()) continue;
    try {
      const p = JSON.parse(line);
      const sev = ["info", "warning", "critical"].includes(p.severity) ? p.severity : "warning";
      hits.push({ file: resolve(String(p.file)), line: Number(p.range.start.line) + 1,
        end_line: Number(p.range.end.line) + 1, start: Number(p.range.start.line) + 1,
        end: Number(p.range.end.line) + 1, rule_id: String(p.ruleId), severity: sev });
    } catch { /* skip malformed */ }
  }
  return hits;
}

/** Trivial-wrapper detection (Python-only): single
 *  `return X` forwarding a param to a scanned project function, or returning a
 *  param directly. Skips dunder, decorated, literals, and calls to unknown
 *  (external) names. */
function trivialWrappers(functions: Fn[], sources: Map<string, string>): any[] {
  const names = new Set(functions.filter((f) => PY_EXT.has(extOf(f.file))).map((f) => f.name));
  const out: any[] = [];
  for (const fn of functions) {
    if (!PY_EXT.has(extOf(fn.file)) || fn.dunder || fn.decorators > 0) continue;
    const src = sources.get(fn.file);
    if (!src) continue;
    const expr = singleReturnExpr(fn, src);
    if (expr === null) continue;
    const params = callParams(src.split("\n")[fn.start - 1] ?? "");
    if (isForwardingCall(expr, params, names) || isBareName(expr, params))
      out.push(wrapperFinding(fn));
  }
  return out;
}

function singleLineReturnExpr(fn: Fn, src: string): string | null {
  if (fn.start !== fn.end) return null;
  const line = (src.split("\n")[fn.start - 1] ?? "").trim();
  const py = line.match(/^(?:async\s+)?def\s+\w+\s*\(.*\)\s*(?:->\s*[^:]+)?\s*:\s*return\s+(.+)$/);
  return py ? stripLineComment(py[1]).trim() : null;
}

/** Drop triple-quoted docstrings so a docstring is not mistaken for the body. */
function stripDocstrings(text: string): string {
  return text.replace(/"""[\s\S]*?"""|'''[\s\S]*?'''/g, "");
}

/** Strip a trailing `# ...` comment, ignoring `#` inside a string literal. */
function stripLineComment(line: string): string {
  let quote = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) { if (c === quote) quote = ""; continue; }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === "#") return line.slice(0, i);
  }
  return line;
}

function singleReturnExpr(fn: Fn, src: string): string | null {
  const raw = src.split("\n").slice(fn.start, fn.end).join("\n"); // skip def/decorator line(s)
  const body = stripDocstrings(raw).split("\n")
    .map((l) => l.trim()).filter((l) => l && !l.startsWith("#") && !l.startsWith('"') && !l.startsWith("'") && !l.startsWith("@"));
  if (body.length === 1 && body[0].startsWith("return ")) return stripLineComment(body[0].slice("return ".length)).trim();
  if (!body.length) return singleLineReturnExpr(fn, src);
  return null;
}

function callParams(defLine: string): Set<string> {
  // Non-greedy paren match: on single-line `def f(x): return ...` a greedy
  // `(.*)` would swallow the trailing `): ...` and corrupt names (e.g. "x)").
  return new Set(
    (defLine.match(/\(([^()]*)\)/)?.[1] ?? "").split(",")
      .map((p) => p.trim().split(/[:=\s]/)[0]).filter((p) => /^[A-Za-z_]\w*$/.test(p) && p !== "self" && p !== "cls"));
}

/** A bare parameter, or `k=p` / `*p` / `**p` for a parameter p; anything
 *  transformed (`x * 2 + 1`, `x.strip()`) or literal (`99`) fails. */
function forwardsParam(arg: string, params: Set<string>): boolean {
  const m = arg.match(/^(?:\*\*|\*|[A-Za-z_]\w*\s*=\s*)?([A-Za-z_]\w*)$/);
  return !!m && params.has(m[1]);
}

function isForwardingCall(expr: string, params: Set<string>, projectNames: Set<string>): boolean {
  const call = expr.match(/^([A-Za-z_][\w.]*)\((.*)\)$/);
  if (!call) return false;
  if (!projectNames.has(call[1].split(".").pop()!)) return false; // external call -> keep
  if (!call[2].trim()) return false; // a forwarding call passes arguments
  return call[2].split(",").every((a) => forwardsParam(a.trim(), params));
}

function isBareName(expr: string, params: Set<string>): boolean {
  return /^[A-Za-z_]\w*$/.test(expr) && params.has(expr);
}

function wrapperFinding(fn: Fn): any {
  return { file: fn.file, start: fn.start, end: fn.end, rule_id: "trivial-wrapper",
    subject: fn.name, message: `\`${fn.name}\` adds no behavior` };
}

type ScopeOpts = { cwd: string; mode: "commit" | "files" | "path"; path?: string; files?: string[];
  commit?: string; includeTests?: boolean };

/** Human summary of which extensions a change touches (for empty-scope hints). */
function extSummary(files: string[]): string[] {
  const counts = new Map<string, number>();
  for (const f of files) {
    const dot = f.lastIndexOf(".");
    const ext = dot > 0 ? f.slice(dot) : "(no ext)";
    counts.set(ext, (counts.get(ext) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([e, n]) => `${n} ${e}`);
}

function removeDir(path: string): void {
  try { rmSync(path, { recursive: true, force: true }); } catch {}
}

function keepSupported(cwd: string, includeTests: boolean, fs: string[]): string[] {
  const kept = fs.filter(isSupported);
  return includeTests ? kept : kept.filter((f) => !isTestPath(relative(cwd, f)));
}

async function scopeFromPath(opts: ScopeOpts, includeTests: boolean): Promise<string[]> {
  const root = resolve(opts.cwd, expandHome(opts.path ?? "."));
  let isDir = false;
  try { isDir = statSync(root).isDirectory(); } catch { throw new Error(`path does not exist: ${opts.path ?? "."}`); }
  if (!isDir) return [root];
  const files = walk(root, includeTests);
  if (files.length >= MAX_WALK_FILES)
    throw new Error(`scope too broad (${files.length} files capped): narrow --path or use files mode`);
  return files;
}

/** Display form of a commit hash: shortened. */
function commitLabel(id: string): string {
  return id.slice(0, 12).toLowerCase();
}

/** A commit-ish must not start with '-' (option injection). */
function checkCommitArg(commit: string): string {
  if (commit.startsWith("-")) throw new Error(`invalid commit ${commit}: a commit must not start with '-'`);
  return commit;
}

/** Stage a commit's post-image files to temp (mirror layout). */
async function stageCommitScope(opts: ScopeOpts, includeTests: boolean, prog?: Progress & { signal?: AbortSignal }) {
  prog?.stage(`resolving ${commitLabel(opts.commit!)}`, 1, 5); prog?.checkCancelled();
  const commit = checkCommitArg(opts.commit!);
  const gitRoot = await gitRootFor(opts.cwd, commit, prog?.signal);
  if (!gitRoot)
    throw new Error(`commit ${commit.slice(0, 12)} not found in a git repository at or above ${opts.cwd} ` +
      `(measure from inside the repository that holds the commit)`);
  const parents = await gitParents(gitRoot, commit, prog?.signal);
  const staged = new Set<string>();
  const listed = await gitChangedFiles(gitRoot, commit, prog?.signal, parents);
  const { dir, skipped } = await stageGitFiles(gitRoot, commit, prog?.signal, staged, listed);
  const scope = stagedScope(dir, staged, includeTests, commitLabel(commit),
    { commit, skipped, touched_exts: extSummary(listed) }, prog);
  return { ...scope, base: gitBase(gitRoot, parents[0] ?? null, dir) };
}

async function gitRootAt(dir: string, signal?: AbortSignal): Promise<string | null> {
  if (!existsSync(dir) || !onPath("git")) return null;
  try {
    const { stdout } = await run("git", ["rev-parse", "--show-toplevel"], { cwd: dir, timeout: 60000, signal });
    const root = stdout.trim();
    return root && existsSync(join(root, ".git")) ? root : null;
  } catch { return null; }
}

async function gitHasCommit(root: string, commit: string, signal?: AbortSignal): Promise<boolean> {
  try {
    checkCommitArg(commit);
    await run("git", ["cat-file", "-e", `${commit}^{commit}`], { cwd: root, timeout: 120000, signal });
    return true;
  } catch {
    if (signal?.aborted) throw new Error("slop cancelled");
    return false;
  }
}

async function gitRootFor(cwd: string, commit: string, signal?: AbortSignal): Promise<string | null> {
  const root = await gitRootAt(cwd, signal);
  return root && (await gitHasCommit(root, commit, signal)) ? root : null;
}

/** Parents of a commit, first parent first. */
async function gitParents(root: string, commit: string, signal?: AbortSignal): Promise<string[]> {
  const { stdout } = await run("git", ["rev-list", "--parents", "-n", "1", commit], { cwd: root, signal });
  return stdout.trim().split(/\s+/).filter(Boolean).slice(1);
}

/** Files changed by a commit, split on NUL (diff-tree -z never quotes). */
async function gitChangedFiles(root: string, commit: string, signal?: AbortSignal, parents?: string[]): Promise<string[]> {
  const ps = parents ?? (await gitParents(root, commit, signal));
  const args = ps.length
    ? ["diff-tree", "--no-commit-id", "--name-only", "-r", "-z", ps[0], commit, "--"]
    : ["diff-tree", "--no-commit-id", "--name-only", "-r", "-z", "--root", commit, "--"];
  const { stdout } = await run("git", args, { cwd: root, signal });
  return stdout.split("\0").filter(Boolean);
}

/** Stage a git commit's post-image files to temp (mirror layout). */
async function stageGitFiles(root: string, commit: string, signal: AbortSignal | undefined, out: Set<string>, fileList: string[]): Promise<{ dir: string; skipped: string[] }> {
  const dir = join(realTmp(), `pi-slop-commit-${process.pid}-${Date.now()}-${stageCounter++}`);
  mkdirSync(dir, { recursive: true });
  const skipped: string[] = [];
  for (const f of fileList) {
    if (!isSupported(f)) continue;
    const dest = join(dir, f);
    try {
      mkdirSync(dirname(dest), { recursive: true });
      const { stdout: content } = await run("git", ["show", `${commit}:${f}`], { cwd: root, signal });
      writeFileSync(dest, content);
      out.add(dest);
    } catch {
      if (signal?.aborted) throw new Error("slop cancelled");
      skipped.push(f); // deleted at this rev
    }
  }
  return { dir, skipped };
}

/** Stage a staged-scope result: post-image files in temp + scope metadata. */
/* ---------------------------------------------------------------------------
 * Suppression-comment policy. A comment ADDED by the change being measured is
 * not honored: an agent optimising the score could otherwise hide its own
 * findings. Comments already present in the base revision are honored.
 *
 * Identity across revisions is whitespace-insensitive and position-free:
 *   ignore   -> (rule id, normalized text of the code line it targets)
 *   boundary -> (enclosing function's qualified name)
 * so a re-indent or a move *together with its code* keeps the comment. Matching
 * is a multiset: copying an existing comment onto a duplicate of its line only
 * honors as many copies as the base had. Editing the targeted line itself, or
 * moving the comment to different code, makes it new.
 * ------------------------------------------------------------------------- */
type DirectiveBase = { root: string; rev: string | null; relOf: (f: string) => string; vcs: "git" };

function gitBase(root: string, rev: string | null, relRoot: string): DirectiveBase {
  const realRoot = realDir(relRoot);
  return { root, rev, relOf: (f) => relative(realRoot, realDir(f)), vcs: "git" };
}

async function baseContent(base: DirectiveBase, rel: string, signal?: AbortSignal): Promise<string | null> {
  if (!base.rev) return null;
  try {
    return (await run("git", ["show", `${base.rev}:${rel}`], { cwd: base.root, signal })).stdout;
  } catch {
    if (signal?.aborted) throw new Error("slop cancelled");
    return null; // file did not exist at base
  }
}

type BaseDirectives = Map<string, { ignores: any[]; boundaries: any[] }>;

/** Parse suppression comments of `rels` as they were at the base revision. */
async function baseDirectives(base: DirectiveBase, rels: string[], signal?: AbortSignal): Promise<BaseDirectives> {
  const out: BaseDirectives = new Map();
  const dir = join(realTmp(), `pi-slop-base-${process.pid}-${Date.now()}-${stageCounter++}`);
  mkdirSync(dir, { recursive: true });
  try {
    const staged: string[] = [];
    for (const rel of rels) {
      const content = await baseContent(base, rel, signal);
      if (content === null) continue;
      const dest = join(dir, rel);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, content);
      staged.push(dest);
    }
    if (!staged.length) return out;
    const { stdout } = await run(pythonInterpreter(), ["-W", "ignore", ANALYZE_PY, "--directives-only", ...staged], { signal });
    const j = JSON.parse(stdout);
    const entry = (f: string) => {
      const rel = relative(dir, f);
      if (!out.has(rel)) out.set(rel, { ignores: [], boundaries: [] });
      return out.get(rel)!;
    };
    for (const ig of j.ignores) entry(ig.file).ignores.push(ig);
    for (const b of j.boundaries) entry(b.file).boundaries.push(b);
    return out;
  } finally {
    removeDir(dir);
  }
}

function uniqIds(raw: string): string[] {
  return [...new Set(String(raw).split(",").map((s) => s.trim()).filter(Boolean))];
}

const ignoreKey = (id: string, ig: any) => `i|${id}|${ig.target_text ?? ""}`;
const boundaryKey = (b: any) => `b|${b.func ?? ""}`;

function keyCounts(entry?: { ignores: any[]; boundaries: any[] }): Map<string, number> {
  const keys = [
    ...(entry?.ignores ?? []).flatMap((ig) => uniqIds(ig.raw).map((id) => ignoreKey(id, ig))),
    ...(entry?.boundaries ?? []).map(boundaryKey),
  ];
  const m = new Map<string, number>();
  for (const k of keys) m.set(k, (m.get(k) ?? 0) + 1);
  return m;
}

function takeKey(counts: Map<string, number>, key: string): boolean {
  const n = counts.get(key) ?? 0;
  if (n <= 0) return false;
  counts.set(key, n - 1);
  return true;
}

const byFileLine = (a: any, b: any) => String(a.file).localeCompare(String(b.file)) || a.line - b.line;

/** Split post-image comments into honored (present at base) and not honored. */
export function checkAgainstBase(A: { ignores: any[]; boundaries: any[] }, baseByRel: BaseDirectives, relOf: (f: string) => string) {
  const countsByRel = new Map<string, Map<string, number>>();
  const counts = (file: string) => {
    const rel = relOf(file);
    if (!countsByRel.has(rel)) countsByRel.set(rel, keyCounts(baseByRel.get(rel)));
    return countsByRel.get(rel)!;
  };
  const notHonored: any[] = [];
  const ignores: any[] = [];
  for (const ig of [...A.ignores].sort(byFileLine)) {
    const c = counts(ig.file);
    const ids = uniqIds(ig.raw);
    const kept = ids.filter((id) => takeKey(c, ignoreKey(id, ig)));
    const dropped = ids.filter((id) => !kept.includes(id));
    if (kept.length) ignores.push({ ...ig, raw: kept.join(",") });
    if (dropped.length) notHonored.push({ file: ig.file, line: ig.line, text: ig.text ?? `# slop ignore[${ig.raw}]`, rules: dropped });
  }
  const boundaries: any[] = [];
  for (const b of [...A.boundaries].sort(byFileLine)) {
    if (takeKey(counts(b.file), boundaryKey(b))) boundaries.push(b);
    else notHonored.push({ file: b.file, line: b.line, text: b.text ?? "# slop boundary", func: b.func });
  }
  return { ignores, boundaries, notHonored };
}

/** Apply the policy in place on the analyzer output; returns report metadata. */
async function applyDirectivePolicy(A: { ignores: any[]; boundaries: any[] }, base: DirectiveBase | undefined, signal?: AbortSignal) {
  const found = A.ignores.length + A.boundaries.length;
  if (!base) return { base_checked: false, honored: found, not_honored: [] as any[] };
  if (!found) return { base_checked: true, honored: 0, not_honored: [] as any[] };
  const rels = [...new Set([...A.ignores, ...A.boundaries].map((d) => base.relOf(resolve(d.file))))];
  const baseByRel = await baseDirectives(base, rels, signal);
  const r = checkAgainstBase(A, baseByRel, (f) => base.relOf(resolve(f)));
  A.ignores = r.ignores;
  A.boundaries = r.boundaries;
  return { base_checked: true, honored: r.ignores.length + r.boundaries.length, not_honored: r.notHonored };
}

function stagedScope(dir: string, staged: Set<string>, includeTests: boolean, label: string,
  note: Record<string, unknown>, prog?: Progress & { signal?: AbortSignal }) {
  const cleanup = () => removeDir(dir);
  try {
    const files = [...new Set(keepSupported(dir, includeTests, [...staged]))].sort();
    if (!files.length) {
      const touched = (note.touched_exts as string[]) ?? [];
      const detail = staged.size
        ? " (only test files? retry with --include-tests)"
        : touched.length ? ` (it touches only ${touched.join(", ")})` : "";
      throw new Error(`no ${SUPPORTED_DESC} files in ${label}${detail}`);
    }
    prog?.stage(`scope: ${files.length} files (${label})`, 1, 5); prog?.checkCancelled();
    return { files, cleanup, scopeNote: { ...note, stripBase: dir + "/" } };
  } catch (e) { cleanup(); throw e; }
}

/** `root` is the scope's own root (scan root or repo root): test paths are
 *  judged relative to it, never to the cwd, so a scope under some `tests/`
 *  ancestor measures the same from anywhere. */
function localScope(includeTests: boolean, raw: string[], root: string, target: string, prog?: Progress & { signal?: AbortSignal }) {
  const files = [...new Set(keepSupported(root, includeTests, raw))].sort();
  if (!files.length && !includeTests && raw.length)
    throw new Error(`no supported source files (${SUPPORTED_DESC}) in scope (all filtered as tests? retry with --include-tests)`);
  if (!files.length) throw new Error(`no supported source files (${SUPPORTED_DESC}) in scope`);
  prog?.stage(`scope: ${files.length} files`, 1, 5); prog?.checkCancelled();
  return { files, cleanup: () => {}, scopeNote: { target } as Record<string, unknown> };
}

/** Local scope resolution plus a human label of *what* was measured, so both
 *  the status line and the report can name the target instead of "path scope". */
async function rawLocalFiles(opts: ScopeOpts, includeTests: boolean):
    Promise<{ raw: string[]; root: string; target: string }> {
  if (opts.mode === "path") {
    const root = resolve(opts.cwd, expandHome(opts.path ?? "."));
    return { raw: await scopeFromPath(opts, includeTests), root, target: shortPath(root, opts.cwd) };
  }
  if (opts.mode === "files") {
    const raw = (opts.files ?? []).map((f) => resolve(opts.cwd, expandHome(f))).filter((f) => existsSync(f));
    return { raw, root: resolve(opts.cwd), target: fileListLabel(raw) };
  }
  throw new Error(NO_TARGET);
}

/** Trim a path for display: relative to cwd when inside it, else last segments. */
function shortPath(p: string, cwd: string): string {
  const rel = relative(cwd, p);
  const pick = rel && !rel.startsWith("..") ? rel : p;
  const parts = pick.split("/").filter(Boolean);
  return parts.length > 3 ? ".../" + parts.slice(-2).join("/") : (pick || ".");
}

function fileListLabel(files: string[]): string {
  const names = files.map((f) => f.split("/").pop() ?? f);
  if (!names.length) return "no files";
  if (names.length === 1) return names[0];
  return `${names[0]} +${names.length - 1} more`;
}

async function resolveScope(opts: ScopeOpts, prog?: Progress & { signal?: AbortSignal }): Promise<{ files: string[]; cleanup: () => void; scopeNote: Record<string, unknown>; base?: DirectiveBase }> {
  // Explicitly listed files are an intentional choice: never filter them as
  // tests. Directory/commit scopes keep the skip-tests default.
  const includeTests = (opts.includeTests ?? false) || opts.mode === "files";
  if (opts.mode === "commit") return stageCommitScope(opts, includeTests, prog);
  prog?.stage("resolving scope", 1, 5); prog?.checkCancelled();
  const { raw, root, target } = await rawLocalFiles(opts, includeTests);
  return localScope(includeTests, raw, root, target, prog);
}

function filterHitsBySeverity(hits: any[], severities: Map<string, string>, thresholds: Map<string, number>): any[] {
  const out = hits.filter((h) => (severities.get(h.rule_id) ?? "warning") !== "info");
  if (!thresholds.size) return out;
  const counts = new Map<string, number>();
  for (const h of out) counts.set(h.rule_id + "\0" + h.file, (counts.get(h.rule_id + "\0" + h.file) ?? 0) + 1);
  return out.filter((h) => {
    const t = thresholds.get(h.rule_id);
    return t === undefined || (counts.get(h.rule_id + "\0" + h.file) ?? 0) >= t;
  });
}

function validateIgnoreIds(ig: any, validIds: Set<string>, dirErrors: string[]): string[] | null {
  const uniq = [...new Set(String(ig.raw).split(",").map((s: string) => s.trim()).filter(Boolean))];
  if (!uniq.length) { dirErrors.push(`${ig.file}:${ig.line}: slop ignore requires at least one rule id`); return null; }
  let bad = false;
  for (const id of uniq) {
    if (id === "*") { dirErrors.push(`${ig.file}:${ig.line}: wildcard ignores are not supported`); bad = true; }
    else if (!validIds.has(id)) { dirErrors.push(`${ig.file}:${ig.line}: unknown rule id: ${id}`); bad = true; }
  }
  return bad ? null : uniq;
}

function ignoreTargetLine(ig: any, slocByFile: Map<string, Set<number>>, dirErrors: string[]): number | null {
  if (ig.same_line) return ig.line;
  const code = slocByFile.get(resolve(ig.file)) ?? new Set<number>();
  const next = [...code].filter((l) => l > ig.line).sort((a, b) => a - b)[0];
  if (next === undefined) dirErrors.push(`${ig.file}:${ig.line}: slop ignore has no target code line`);
  return next ?? null;
}

function boundaryRange(b: any, funcs: any[], dirErrors: string[]): { file: string; start: number; end: number } | null {
  const rf = resolve(b.file);
  const cands = funcs.filter((f) => f.file === rf && f.start < b.line && b.line <= f.end)
    .sort((x, y) => x.end - y.end);
  if (!cands.length) { dirErrors.push(`${b.file}:${b.line}: slop boundary must be inside a function body`); return null; }
  return { file: rf, start: cands[0].start, end: cands[0].end };
}

function collectIgnores(ignores: any[], slocByFile: Map<string, Set<number>>, validIds: Set<string>, dirErrors: string[]): Set<string> {
  const keys = new Set<string>();
  for (const ig of ignores) {
    const uniq = validateIgnoreIds(ig, validIds, dirErrors);
    const target = uniq ? ignoreTargetLine(ig, slocByFile, dirErrors) : null;
    if (!uniq || target === null) continue;
    const rf = resolve(ig.file);
    for (const id of uniq) keys.add(`${rf}\0${target}\0${id}`);
  }
  return keys;
}

function collectBoundaries(boundaries: any[], funcs: any[], dirErrors: string[]): { file: string; start: number; end: number }[] {
  const ranges: { file: string; start: number; end: number }[] = [];
  for (const b of boundaries) {
    const r = boundaryRange(b, funcs, dirErrors);
    if (r) ranges.push(r);
  }
  return ranges;
}

function collectDirectives(A: any, funcs: any[], slocByFile: Map<string, Set<number>>, validIds: Set<string>) {
  const dirErrors: string[] = [];
  const ignoredKeys = collectIgnores(A.ignores, slocByFile, validIds, dirErrors);
  const boundaryRanges = collectBoundaries(A.boundaries, funcs, dirErrors);
  if (dirErrors.length) throw new Error("invalid directives:\n" + dirErrors.join("\n"));
  return { ignoredKeys, boundaryRanges };
}

function groupClones(clones: any[]): { groups: Map<string, any[]>; blocks: any[] } {
  const groups = new Map<string, any[]>();
  for (const c of clones) {
    if (!groups.has(c.hash)) groups.set(c.hash, []);
    groups.get(c.hash)!.push(c);
  }
  return { groups, blocks: [...groups.values()].filter((g) => g.length >= 2).flat() };
}

function projectLines(slocByFile: Map<string, Set<number>>) {
  return (items: { file: string; start: number; end: number }[]) => {
    const m = new Map<string, Set<number>>();
    for (const it of items) {
      const slocSet = slocByFile.get(resolve(it.file));
      if (!slocSet) continue;
      for (let l = it.start; l <= it.end; l++) if (slocSet.has(l)) {
        const rf = resolve(it.file);
        if (!m.has(rf)) m.set(rf, new Set());
        m.get(rf)!.add(l);
      }
    }
    return m;
  };
}

/** Per-file union of flagged SLOC lines (dedup across clone/rule/structural). */
function unionByFile(sets: Map<string, Set<number>>[]): Map<string, Set<number>> {
  const paths = new Set(sets.flatMap((m) => [...m.keys()]));
  const out = new Map<string, Set<number>>();
  for (const p of paths) {
    const u = new Set<number>();
    for (const m of sets) for (const l of m.get(p) ?? []) u.add(l);
    out.set(p, u);
  }
  return out;
}

const fnMass = (f: Fn) => f.cc * Math.sqrt(f.sloc);
const fnCogMass = (f: Fn) => f.cog * Math.sqrt(f.sloc);

function massShares(funcs: Fn[]): { totalMass: number; highMass: number; totalCog: number; highCog: number } {
  let totalMass = 0, highMass = 0, totalCog = 0, highCog = 0;
  for (const f of funcs) {
    if (f.sloc <= 0) continue;
    totalMass += fnMass(f);
    totalCog += fnCogMass(f);
    if (f.cc > HIGH) highMass += fnMass(f);
    if (f.cog > HIGH) highCog += fnCogMass(f);
  }
  return { totalMass, highMass, totalCog, highCog };
}

function scopePublic(scopeNote: Record<string, unknown>): Record<string, unknown> {
  const { stripBase: _stripped, ...rest } = scopeNote as any;
  return rest;
}

type FileRow = { flagged: number; sloc: number; mass: number; highMass: number; highFns: number };

function fileRows(funcs: Fn[], slocByFile: Map<string, Set<number>>,
  flaggedByFile: Map<string, Set<number>>): Map<string, FileRow> {
  const rows = new Map<string, FileRow>();
  const row = (f: string) => {
    if (!rows.has(f)) rows.set(f, { flagged: 0, sloc: slocByFile.get(f)?.size ?? 0, mass: 0, highMass: 0, highFns: 0 });
    return rows.get(f)!;
  };
  for (const f of slocByFile.keys()) row(f); // every measured file, with or without functions
  for (const [f, lines] of flaggedByFile) row(f).flagged = lines.size;
  for (const fn of funcs) {
    if (fn.sloc <= 0) continue;
    const r = row(fn.file);
    r.mass += fnMass(fn);
    if (fn.cc > HIGH) { r.highMass += fnMass(fn); r.highFns += 1; }
  }
  return rows;
}

type FileEvidence = {
  rules: Map<string, number>;          // rule id -> hits in this file
  cloneLoc: number;                    // SLOC covered by duplicated blocks
  clonePartners: Set<string>;          // files sharing those blocks
  wrappers: string[];                  // trivial-wrapper subjects
  highFns: { name: string; line: number; cc: number; cog: number; massShare: number }[];
  maxCc: number;
};

function emptyEvidence(): FileEvidence {
  return { rules: new Map(), cloneLoc: 0, clonePartners: new Set(), wrappers: [], highFns: [], maxCc: 0 };
}

/** Collect, per file, the findings that produced its score, so reports can say
 *  *why* a file is good or bad instead of only showing numbers. */
function addClonePartners(ev: Map<string, FileEvidence>, cloneBlocks: any[], at: (f: string) => FileEvidence): void {
  const byHash = new Map<string, any[]>();
  for (const c of cloneBlocks) byHash.set(c.hash, [...(byHash.get(c.hash) ?? []), c]);
  for (const group of byHash.values())
    for (const c of group) {
      const e = at(c.file);
      for (const other of group)
        if (resolve(other.file) !== resolve(c.file)) e.clonePartners.add(resolve(other.file));
    }
}

function massByFile(funcs: Fn[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const fn of funcs)
    if (fn.sloc > 0) out.set(resolve(fn.file), (out.get(resolve(fn.file)) ?? 0) + fnMass(fn));
  return out;
}

function addFunctionEvidence(funcs: Fn[], at: (f: string) => FileEvidence): void {
  const fileMass = massByFile(funcs);
  for (const fn of funcs) {
    if (fn.sloc <= 0) continue;
    const e = at(fn.file);
    e.maxCc = Math.max(e.maxCc, fn.cc);
    if (fn.cc <= HIGH) continue;
    const total = fileMass.get(resolve(fn.file)) ?? 0;
    e.highFns.push({ name: fn.name, line: fn.start, cc: fn.cc, cog: fn.cog,
      massShare: total ? Math.round((fnMass(fn) / total) * 100) : 0 });
  }
}

export function collectEvidence(funcs: Fn[], hits: any[], structural: any[],
  cloneBlocks: any[], cloneLines: Map<string, Set<number>>): Map<string, FileEvidence> {
  const ev = new Map<string, FileEvidence>();
  const at = (f: string) => {
    const key = resolve(f);
    if (!ev.has(key)) ev.set(key, emptyEvidence());
    return ev.get(key)!;
  };
  for (const h of hits) at(h.file).rules.set(h.rule_id, (at(h.file).rules.get(h.rule_id) ?? 0) + 1);
  for (const s of structural) at(s.file).wrappers.push(s.subject ?? s.rule_id);
  for (const [file, lines] of cloneLines) at(file).cloneLoc = lines.size;
  addClonePartners(ev, cloneBlocks, at);
  addFunctionEvidence(funcs, at);
  for (const e of ev.values()) e.highFns.sort((a, b) => b.massShare - a.massShare);
  return ev;
}

type ReasonRow = { verbosity: number; erosion: number; flagged_loc: number; sloc: number; high_cc_functions: number };
type Findings = { reasons: string[]; actions: string[] };

function cloneReason(row: ReasonRow, e: FileEvidence, vb: Band, out: Findings): void {
  if (!e.cloneLoc) return;
  const partners = [...e.clonePartners].map((p) => p.split("/").pop()).slice(0, 3);
  out.reasons.push(`verbosity ${row.verbosity} (${vb}): ${e.cloneLoc} of ${row.sloc} SLOC sit in duplicated blocks` +
    (partners.length ? ` shared with ${partners.join(", ")}` : " repeated inside this file"));
  out.actions.push(partners.length
    ? `extract the shared block into a helper used by this file and ${partners.join(", ")}`
    : "collapse the repeated blocks in this file into one helper");
}

function ruleReason(row: ReasonRow, e: FileEvidence, vb: Band, messages: Map<string, string>, out: Findings): void {
  const top = [...e.rules.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  if (!top.length) return;
  const total = [...e.rules.values()].reduce((a, b) => a + b, 0);
  out.reasons.push(`verbosity ${row.verbosity} (${vb}): slop rules fired ${total}× — ` +
    top.map(([id, n]) => `${id}×${n}`).join(", "));
  for (const [id] of top) {
    const msg = messages.get(id);
    if (msg) out.actions.push(`${id}: ${msg}`);
  }
}

function wrapperReason(row: ReasonRow, e: FileEvidence, vb: Band, out: Findings): void {
  if (!e.wrappers.length) return;
  const names = e.wrappers.slice(0, 3).join(", ");
  out.reasons.push(`verbosity ${row.verbosity} (${vb}): ${e.wrappers.length} pass-through wrapper(s) — ${names}`);
  out.actions.push(`inline the wrapper(s): ${names}`);
}

function erosionReason(row: ReasonRow, e: FileEvidence, eb: Band, out: Findings): void {
  if (!row.high_cc_functions) {
    if (row.flagged_loc)
      out.reasons.push(`erosion ${row.erosion} (${eb}): no function over CC ${HIGH} (max CC ${e.maxCc}) — duplication, not complexity`);
    return;
  }
  const worst = e.highFns[0];
  out.reasons.push(`erosion ${row.erosion} (${eb}): ${row.high_cc_functions} function(s) over CC ${HIGH}` +
    (worst ? `; \`${worst.name}\`:${worst.line} alone is CC ${worst.cc} (${worst.massShare}% of this file's mass)` : ""));
  if (worst) out.actions.push(`split \`${worst.name}\` (line ${worst.line}, CC ${worst.cc}, cog ${worst.cog}) into focused helpers`);
}

/** Plain-language reasons for a file's bands, plus what to do about them. */
export function fileReasons(row: ReasonRow, e: FileEvidence | undefined, messages: Map<string, string>): Findings {
  const out: Findings = { reasons: [], actions: [] };
  if (!e || (!row.flagged_loc && !row.high_cc_functions)) {
    out.reasons.push(`clean: no flagged lines, no function over CC ${HIGH}` + (e?.maxCc ? ` (max CC ${e.maxCc})` : ""));
    return out;
  }
  const vb = band(row.verbosity, VERBOSITY_BANDS.goodMax, VERBOSITY_BANDS.badMin);
  const eb = band(row.erosion, EROSION_BANDS.goodMax, EROSION_BANDS.badMin);
  cloneReason(row, e, vb, out);
  ruleReason(row, e, vb, messages, out);
  wrapperReason(row, e, vb, out);
  erosionReason(row, e, eb, out);
  return out;
}

/** Per-file slop ranking: share of the scope's flagged lines + share of its
 *  high-CC mass, so duplication-heavy and complexity-heavy files both surface. */
export function topFiles(base: string, funcs: Fn[], slocByFile: Map<string, Set<number>>,
  flaggedByFile: Map<string, Set<number>>, totalFlagged: number, totalMass: number, topN: number,
  evidence?: Map<string, FileEvidence>, messages?: Map<string, string>): any[] {
  const rows = fileRows(funcs, slocByFile, flaggedByFile);
  const score = (r: { flagged: number; highMass: number }) =>
    (totalFlagged ? r.flagged / totalFlagged : 0) + (totalMass ? r.highMass / totalMass : 0);
  return [...rows.entries()]
    .map(([file, r]) => {
      const row = {
        file: relative(base, file),
        verbosity: r.sloc ? Math.round((r.flagged / r.sloc) * 1000) / 1000 : 0,
        erosion: r.mass ? Math.round((r.highMass / r.mass) * 1000) / 1000 : 0,
        flagged_loc: r.flagged, sloc: r.sloc,
        mass: Math.round(r.mass * 100) / 100, high_cc_functions: r.highFns,
        score: Math.round(score(r) * 1000) / 1000,
      };
      const { reasons, actions } = fileReasons(row, evidence?.get(resolve(file)), messages ?? new Map());
      return { ...row, verdict: worst(
        band(row.verbosity, VERBOSITY_BANDS.goodMax, VERBOSITY_BANDS.badMin),
        band(row.erosion, EROSION_BANDS.goodMax, EROSION_BANDS.badMin)), reasons, actions };
    })
    // Flagged files first (worst score first), then the largest clean files so
    // a mostly-clean scope still explains why each reported file passed.
    .sort((a, b) => {
      const flagged = (r: typeof a) => Number(r.flagged_loc > 0 || r.high_cc_functions > 0);
      return flagged(b) - flagged(a) || b.score - a.score || b.mass - a.mass;
    })
    .slice(0, topN);
}

function topEroded(base: string, funcs: Fn[], topN: number): any[] {
  return [...funcs].sort((a, b) => (b.sloc > 0 ? fnMass(b) : 0) - (a.sloc > 0 ? fnMass(a) : 0))
    .slice(0, topN).map((f) => ({ file: relative(base, f.file), name: f.name,
      line: f.start, cc: f.cc, cog: f.cog, sloc: f.sloc,
      mass: Math.round(fnMass(f) * 100) / 100, eroded: f.cc > HIGH }));
}

/** Every measured file, untruncated, for the JSON file (same numbers as top_files). */
function allFiles(base: string, funcs: Fn[], slocByFile: Map<string, Set<number>>,
  flaggedByFile: Map<string, Set<number>>): any[] {
  return [...fileRows(funcs, slocByFile, flaggedByFile).entries()]
    .map(([file, r]) => {
      const verbosity = r.sloc ? Math.round((r.flagged / r.sloc) * 1000) / 1000 : 0;
      const erosion = r.mass ? Math.round((r.highMass / r.mass) * 1000) / 1000 : 0;
      return { file: relative(base, file), sloc: r.sloc, flagged_loc: r.flagged, verbosity, erosion,
        mass: Math.round(r.mass * 100) / 100, high_cc_functions: r.highFns,
        verdict: worst(
          band(verbosity, VERBOSITY_BANDS.goodMax, VERBOSITY_BANDS.badMin),
          band(erosion, EROSION_BANDS.goodMax, EROSION_BANDS.badMin)) };
    })
    .sort((a, b) => cmpCodepoint(a.file, b.file));
}

/** Every measured function, untruncated, for the JSON file. coverage/crap are
 *  null without a coverage file (and always null off Python). */
function allFunctions(base: string, funcs: Fn[]): any[] {
  return funcs
    .map((f) => ({ file: relative(base, f.file), name: f.name, qualified: f.qualified, kind: f.kind,
      start: f.start, end: f.end, sloc: f.sloc, cc: f.cc, cog: f.cog,
      mass: Math.round(fnMass(f) * 100) / 100,
      coverage: (f as any).coverage ?? null, crap: (f as any).crap ?? null }))
    .sort((a, b) => cmpCodepoint(a.file, b.file) || a.start - b.start || cmpCodepoint(a.name, b.name));
}

function suppressHits(hits: any[], ignoredKeys: Set<string>, boundaryRanges: { file: string; start: number; end: number }[]): any[] {
  return hits.filter((h) =>
    !ignoredKeys.has(`${h.file}\0${h.line}\0${h.rule_id}`) &&
    !boundaryRanges.some((r) => r.file === h.file && r.start <= h.line && h.line <= r.end));
}

/* ---------------------------------------------------------------------------
 * Reference lines (CRAP + near-duplicates). lines[] lists the evaluators;
 * ids are stable. Opt-in mutation mode adds "mut".
 * A candidate is a deterministic measurement read against a fixed
 * reference line -- never a verdict. Statuses: within / above / na (with reason).
 * A line may also carry not_checked_files (measured non-Python files; CRAP is Python-only).
 * ------------------------------------------------------------------------- */
const CRAP_REF = "CRAP 10 per function";

/** Exactly 10.0 reads above the line. Exported for tests. */
export function crapAbove(crap: number): boolean {
  return crap >= 10;
}

function crapComputed(f: any): string {
  const d = f.coverage_detail;
  const src = d && d.kind === "brda"
    ? `coverage ${f.coverage} from ${d.hit}/${d.total} BRDA taken over lines ${f.start}-${f.end}`
    : d && (d as any).absent
      ? `coverage ${f.coverage} (file absent from coverage report, counted as uncovered)`
      : d
        ? `coverage ${f.coverage} over ${d.hit}/${d.total} listed executable lines in ${f.start}-${f.end}`
        : `coverage ${f.coverage} over listed executable lines in ${f.start}-${f.end}`;
  return `CRAP = CC^2 * (1-COV)^3 + CC = ${f.cc}^2 * (1-${f.coverage})^3 + ${f.cc} = ${f.crap} (CC ${f.cc}, ${src})`;
}

function crapSuggestion(f: any): string {
  const full = f.coverage === 1;
  const what = full
    ? `\`${f.name}\` has CC ${f.cc} and CRAP ${f.crap} even at full coverage; splitting it into smaller helpers would lower it`
    : `\`${f.name}\` has CC ${f.cc} and CRAP ${f.crap} at coverage ${f.coverage}; splitting it into smaller helpers, or adding tests covering lines ${f.start}-${f.end}, would lower it`;
  return `${what}; it may be intentional if this is entry-point glue, deliberately linear dispatch, or intentionally untested code.`;
}

function scopeNoteFor(opts: any, scopeNote: Record<string, unknown>): string {
  if (scopeNote.commit) return `file touched by commit ${String(scopeNote.commit).slice(0, 12)}`;
  if (opts.mode === "files") return `named file list`;
  return `in directory ${String(scopeNote.target ?? opts.path ?? "path")}`;
}

function quotePath(p: string): string {
  return p.includes(" ") ? `"${p}"` : p;
}

function remeasureTarget(opts: any): { params: any; target: string } {
  if (opts.mode === "commit") return { params: { commit: opts.commit }, target: String(opts.commit) };
  if (opts.mode === "files")
    return { params: { files: [...(opts.files ?? [])] }, target: (opts.files ?? []).map(quotePath).join(" ") };
  return { params: { path: opts.path }, target: quotePath(String(opts.path)) };
}

/** Quote a value so splitArgs reads it back unchanged. A value with a space or
 *  a quote is wrapped; a value holding both quote kinds is double-quoted with
 *  backslash escapes. */
function quoteArg(v: string): string {
  if (!/[\s"']/.test(v)) return v;
  if (v.includes('"') && !v.includes("'")) return `'${v}'`;
  return `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** Mutation params that repeat the run; defaults (factor 10, one worker) are left out. */
function mutationRemeasure(opts: any): { params: any; flags: string } {
  const params: any = { mutate: true, testCommand: opts.testCommand };
  let flags = ` --mutate --test-command ${quoteArg(opts.testCommand)}`;
  if (opts.timeoutFactor !== undefined && opts.timeoutFactor !== 10) {
    params.timeoutFactor = opts.timeoutFactor; flags += ` --mutate-timeout-factor ${opts.timeoutFactor}`;
  }
  if (opts.maxWorkers !== undefined && opts.maxWorkers !== 1) {
    params.maxWorkers = opts.maxWorkers; flags += ` --mutate-max-workers ${opts.maxWorkers}`;
  }
  if (opts.lines) { params.lines = [...opts.lines]; flags += ` --mutate-lines ${opts.lines.join(",")}`; }
  return { params, flags };
}

function remeasureFor(opts: any): { tool: string; params: any; command: string } {
  const { params, target } = remeasureTarget(opts);
  if ((opts.coverage ?? []).length) params.coverage = [...opts.coverage];
  if (opts.includeTests) params.includeTests = true;
  let flags = `${opts.includeTests ? " --include-tests" : ""}${(opts.coverage ?? []).map((c: string) => ` --coverage ${quotePath(c)}`).join("")}`;
  if (opts.coverageCommand !== undefined) {
    params.coverageCommand = opts.coverageCommand;
    flags += ` --coverage-command ${quoteArg(opts.coverageCommand)}`;
  }
  if (opts.coverageTimeout !== undefined && opts.coverageTimeout !== DEFAULT_COVERAGE_TIMEOUT_S) {
    params.coverageTimeout = opts.coverageTimeout;
    flags += ` --coverage-timeout ${opts.coverageTimeout}`;
  }
  if (opts.mutate) {
    const m = mutationRemeasure(opts);
    Object.assign(params, m.params);
    flags += m.flags;
  }
  return { tool: "measure_slop", params, command: `/slop ${target}${flags}` };
}

/** Locale-independent string order (UTF-16 code unit), so reports match across machines. */
function cmpCodepoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareCandidates(a: { file: string; start: number; metric: string }, b: { file: string; start: number; metric: string }): number {
  return cmpCodepoint(a.file, b.file) || a.start - b.start || cmpCodepoint(a.metric, b.metric);
}

/** CRAP >= 10 needs CC >= 3 at any coverage: at CC 2 the max is 2^2*1+2 = 6; CC 1 gives 2. */
function crapHint(funcs: Fn[]): string {
  const total = funcs.filter((f) => PY_EXT.has(extOf(f.file))).length;
  const n = funcs.filter((f) => PY_EXT.has(extOf(f.file)) && f.cc >= 3).length;
  return `${n} of ${total} functions have CC >= 3, the only ones that can exceed CRAP 10 at any coverage`;
}

const CRAP_HOWTO = "pass --coverage FILE (LCOV), or --coverage-command CMD to run a command that writes an LCOV file";

function crapLineStatus(coverageGiven: boolean, checked: number, above: number, hint: string, howto: string): { status: string; naReason?: string } {
  if (!coverageGiven) return { status: "na", naReason: `no coverage file: ${howto}; ${hint}` };
  if (!checked) return { status: "na", naReason: `no functions with CRAP in scope; ${hint}` };
  return { status: above ? "above" : "within" };
}

const MUT_HOWTO = "pass --mutate --test-command CMD (one test run per mutant)";

const DUP_REF = "similarity 0.8";

function dupLineStatus(pyFiles: number, pairs: number): { status: string; naReason?: string } {
  if (!pyFiles) return { status: "na", naReason: "no Python files measured" };
  if (pairs) return { status: "above" };
  return { status: "within" };
}

function dupComputed(p: any): string {
  return `jaccard = |A n B| / |A u B| = ${p.score} over the subtree-print sets of the two functions (normalized trees of ${p.nodes_a}/${p.nodes_b} nodes); minima 4 lines/20 nodes, reference line 0.8`;
}

function dupSuggestion(p: any): string {
  return `the shared shape of \`${p.a.name}\` and \`${p.b.name}\` could live in one helper; deliberate duplication for clarity may be fine.`;
}

function dupCandidate(p: any, displayBase: string, note: string): any {
  const aFile = relative(displayBase, resolve(p.a.file));
  const bFile = relative(displayBase, resolve(p.b.file));
  return {
    id: `DUP-${aFile}-${p.a.start}-${bFile}-${p.b.start}`,
    line: p.a.start,
    file: aFile,
    function: p.a.name,
    start: p.a.start,
    end: p.a.end,
    other_file: bFile,
    other_function: p.b.name,
    other_start: p.b.start,
    other_end: p.b.end,
    metric: "similarity",
    value: p.score,
    reference: DUP_REF,
    computed: dupComputed(p),
    suggestion: dupSuggestion(p),
    scope_note: note,
  };
}

type DupIn = { pairs: any[]; units: number; truncated: boolean; pyFiles: number };

function buildDupLine(dup: DupIn, displayBase: string, note: string, notChecked: number): any {
  const { status, naReason } = dupLineStatus(dup.pyFiles, dup.pairs.length);
  return {
    line: {
      id: "dup", name: "Near-duplicates", reference: DUP_REF, status,
      checked: dup.units, above: dup.pairs.length,
      ...(naReason ? { na_reason: naReason } : {}),
      ...(dup.truncated ? { truncated: true } : {}),
      ...(notChecked ? { not_checked_files: notChecked } : {}),
    },
    candidates: dup.pairs.map((p) => dupCandidate(p, displayBase, note)),
  };
}

function buildReference(opts: any, scopeNote: Record<string, unknown>, displayBase: string, funcs: Fn[], notChecked: number, dup: DupIn, coverageGiven: boolean): any {
  const valued = funcs.filter((f) => typeof (f as any).crap === "number");
  const above = valued.filter((f) => crapAbove((f as any).crap));
  const note = scopeNoteFor(opts, scopeNote);
  const builtDup = buildDupLine(dup, displayBase, note, notChecked);
  const candidates = above
    .map((f) => {
      const file = relative(displayBase, f.file);
      return {
        id: `CRAP-${file}-${f.name}-${f.start}`,
        line: f.start,
        file,
        function: f.name,
        start: f.start,
        end: f.end,
        metric: "crap",
        value: (f as any).crap,
        reference: CRAP_REF,
        computed: crapComputed(f),
        suggestion: crapSuggestion(f),
        scope_note: note,
      };
    });
  const { status, naReason } = (opts as any).coverageNaReason && !coverageGiven
    ? { status: "na", naReason: (opts as any).coverageNaReason }
    : crapLineStatus(coverageGiven, valued.length, above.length, crapHint(funcs), CRAP_HOWTO);
  const notListed = funcs.filter((f) => (f as any).coverage_detail?.no_listed);
  return {
    lines: [{
      id: "crap", name: "CRAP", reference: CRAP_REF, status,
      checked: valued.length, above: above.length,
      ...(naReason ? { na_reason: naReason } : {}),
      ...(coverageGiven && notChecked ? { not_checked_files: notChecked } : {}),
      ...(notListed.length ? { not_checked: notListed.length,
        not_checked_reason: "coverage report lists no executable line in the span" } : {}),
    }, builtDup.line],
    candidates: [...candidates, ...builtDup.candidates].sort(compareCandidates),
  };
}

function referenceCountLines(report: any): { status: string; text: string }[] {
  return ((report.reference ?? {}).lines ?? []).flatMap((l: any) => [{
    status: l.status,
    text: l.status === "na"
      ? `reference: ${l.id} na (${l.na_reason})`
      : `reference: ${l.id} ${l.above} above of ${l.checked}${l.truncated ? " (pair list truncated at 2000)" : ""}`,
  }, ...(l.not_checked_files
    ? [{ status: "na", text: `reference: ${l.id} covers Python files only; ${l.not_checked_files} measured file(s) not checked` }]
    : []),
  ...(l.not_checked
    ? [{ status: "na", text: `reference: ${l.id} ${l.not_checked} not checked (${l.not_checked_reason})` }]
    : [])]);
}

function paintReference(theme: any, status: string, s: string): string {
  if (!theme || typeof theme.fg !== "function") return s;
  if (status === "above") return `${ORANGE}${s}${COLOR_RESET}`;
  if (status === "within") return theme.fg("success", s);
  return theme.fg("dim", s);
}

/** Survivor rows name the site from the candidate's own fields; uncovered rows name the span. */
function mutLead(c: any): string {
  return c.kind === "survived"
    ? `${c.function}:${c.line}:${c.col} ${c.original}->${c.mutant} survived`
    : `${c.function}:${c.start}-${c.end} uncovered (${c.value} lines, sites never ran)`;
}

function refRowLead(c: any): string {
  if (c.metric === "similarity")
    return `  \u00b7 ${c.file} ${c.function}:${c.start}-${c.end} <> ${c.other_file} ${c.other_function}:${c.other_start}-${c.other_end} similarity ${c.value} (ref 0.8)`;
  if (c.metric === "mutation") return `  \u00b7 ${c.file} ${mutLead(c)}`;
  return `  \u00b7 ${c.file} ${c.function}:${c.start}-${c.end} CRAP ${c.value} (ref 10)`;
}

function refMdHeading(c: any): string {
  if (c.metric === "similarity")
    return `### \`${c.file}\` ${c.function}:${c.start}-${c.end} <> \`${c.other_file}\` ${c.other_function}:${c.other_start}-${c.other_end} \u2014 similarity ${c.value} (ref 0.8)`;
  if (c.metric === "mutation")
    return `### \`${c.file}\` ${c.kind === "survived" ? mutLead(c) : `${c.function}:${c.start}-${c.end} \u2014 uncovered`}`;
  return `### \`${c.file}\` ${c.function}:${c.start}-${c.end} \u2014 CRAP ${c.value} (ref 10)`;
}

function referenceRows(report: any, jsonPath?: string): string[] {
  const n = report.top_n ?? DEFAULT_TOP_N;
  const cands = (report.reference ?? {}).candidates ?? [];
  const out: string[] = [];
  for (const c of cands.slice(0, n)) {
    out.push(refRowLead(c));
    out.push(`      why: ${c.computed}`);
    out.push(`      consider: ${c.suggestion}`);
  }
  const rest = cands.length - Math.min(cands.length, n);
  if (rest > 0) out.push(`  \u00b7 and ${rest} more above (see ${jsonPath ?? "details"})`);
  return out;
}

export function referenceBlock(report: any, jsonPath?: string): string {
  return [...referenceCountLines(report).map((l) => l.text), ...referenceRows(report, jsonPath)].join("\n");
}

export function referenceBlockColored(report: any, theme: any, jsonPath?: string): string {
  const counts = referenceCountLines(report).map((l) => paintReference(theme, l.status, l.text));
  return [...counts, ...referenceRows(report, jsonPath)].join("\n");
}

/** Coverage lines for the result text: the run line, then any failure with its last log lines. */
export function coverageTextLines(report: any): string[] {
  const out: string[] = [];
  const r = report.coverage_run;
  if (r) {
    out.push(`coverage run: \`${r.command}\` -> ${r.out} (${(r.seconds ?? 0).toFixed(1)}s, exit ${r.exit ?? "?"})`);
  }
  const f = report.coverage_failure;
  if (f) {
    const lines = (f.last_lines ?? []).map((l: string) => `  ${l}`);
    out.push([f.reason, ...lines].join("\n"));
  }
  return out;
}

/** Report path inside a repository (an ancestor with .git), or null. */
function repoRootOf(p: string): string | null {
  let cur = dirname(resolve(p));
  while (true) {
    if (existsSync(join(cur, ".git"))) return cur;
    const parent = dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

export function jsonLine(json_path?: string, json_error?: string): string {
  return json_path ? `json: ${json_path}` : `json: not written (${json_error ?? "unknown error"})`;
}

/** One line: which file keys to query, with a jq and a python example (both run). */
export function jsonHint(json_path: string): string {
  return `query the file, read only what you need (keys: reference.lines, reference.candidates, functions, files): ` +
    `jq -r '.reference.candidates[].id' ${json_path} ; ` +
    `python3 -c "import json;print([c['id'] for c in json.load(open('${json_path}'))['reference']['candidates']])"`;
}

export const DEFAULT_TOP_N = 5;

/* ---------------------------------------------------------------------------
 * Coverage runs (--coverage-command). Nothing expensive runs unless asked.
 * A run writes its output + log into the private pi-slop dir. Every failure
 * is a visible CRAP na reason; the measurement still completes.
 * ------------------------------------------------------------------------- */

/** Scope slug for coverage output names (same sanitizer as the JSON report). */
function coverageScopeSlug(opts: any): string {
  if (opts.mode === "path") return scopeSlug({ scope: { mode: "path", target: opts.path } });
  if (opts.mode === "files")
    return scopeSlug({ scope: { mode: "files", target: fileListLabel((opts.files ?? []).map((f: string) => resolve(opts.cwd, expandHome(f)))) } });
  return "scope";
}

export function coverageOutPath(slug: string, now: Date = new Date()): string {
  const ts = now.toISOString().replace(/[:.]/g, "-").replace("T", "_").slice(0, 19);
  const base = `cov-${slug}`;
  // Check the log path too: runCoverageProcess opens it with 'wx'.
  for (let n = 0; ; n++) {
    const stem = n ? `${base}-${n}-${ts}-${process.pid}` : `${base}-${ts}-${process.pid}`;
    const p = join(jsonDir(), `${stem}.lcov`);
    if (!existsSync(p) && !existsSync(`${p}.log`)) return p;
  }
}

type CoverageRunResult = { exit: number | null; signal?: string | null; seconds: number; started: number;
  timedOut: boolean; aborted: boolean; spawnError?: string; tail: string };

const KILL_GRACE_MS = 3000;

/** Signal a child's whole process group first, then the child itself (a stub
 *  that execs or ignores the group signal must still die). */
function signalGroup(child: any, sig: string): void {
  if (!child?.pid) return;
  try { process.kill(-child.pid, sig as any); } catch {}
  try { child.kill(sig as any); } catch {}
}

/** Call done once no member of the child's group is left, or after a bounded
 *  wait (the pending SIGKILL is due within the grace; the hard stop follows). */
function whenGroupGone(child: any, done: () => void): void {
  if (!child?.pid) { done(); return; }
  const hardStop = Date.now() + KILL_GRACE_MS + 2000;
  const poll = setInterval(() => {
    let alive = true;
    try { process.kill(-child.pid, 0); } catch { alive = false; }
    if (alive && Date.now() < hardStop) return;
    clearInterval(poll);
    done();
  }, 100);
}

const startCoverageChild = (shellCmd: string, cwd: string, env: any) =>
  spawn("sh", ["-c", shellCmd], { cwd, detached: true, env });

/** Run a coverage shell command writing its log file. On timeout/abort the whole
 *  process group gets SIGTERM, then SIGKILL after the grace even when the direct
 *  child already exited; the result is returned only once no group member is
 *  left (or shortly after the SIGKILL). */
async function runCoverageProcess(shellCmd: string, cwd: string,
    timeoutMs: number, signal: AbortSignal | undefined, logPath: string, env: any): Promise<CoverageRunResult> {
  return new Promise((resolveP) => {
    const start = Date.now();
    let tail = "";
    let logError = "";
    // 'wx' fails on a pre-planted file or symlink instead of following it; the
    // unique names from coverageOutPath make a collision impossible.
    const logStream = createWriteStream(logPath, { flags: "wx", mode: 0o600 });
    const push = (d: string) => { tail = (tail + d).slice(-8192); if (!logError) logStream.write(d); };
    let child: any;
    let done = false;
    let timedOut = false;
    let aborted = false;
    let killTimer: any;
    const result = (extra: Partial<CoverageRunResult>): CoverageRunResult =>
      ({ exit: null, seconds: (Date.now() - start) / 1000, started: start, timedOut, aborted, tail,
        ...(logError ? { spawnError: logError } : {}), ...extra });
    const finish = (r: CoverageRunResult) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(killTimer);
      signal?.removeEventListener("abort", onAbort);
      try { logStream.end(); } catch {}
      resolveP(r);
    };
    // The SIGKILL timer outlives the child's exit (finish clears it only after the group is gone).
    const terminate = () => {
      signalGroup(child, "SIGTERM");
      killTimer = setTimeout(() => signalGroup(child, "SIGKILL"), KILL_GRACE_MS);
    };
    const onAbort = () => { aborted = true; terminate(); };
    const timer = setTimeout(() => { timedOut = true; terminate(); }, timeoutMs);
    signal?.addEventListener("abort", onAbort, { once: true });
    // A write error (bad path, full disk) must fail the run, not crash Node.
    logStream.on("error", (e: any) => {
      if (done) return;
      logError = `log write failed: ${String(e?.message ?? e)}`;
      terminate();
    });
    try {
      child = startCoverageChild(shellCmd, cwd, env);
    } catch (e: any) {
      finish(result({ spawnError: String(e?.message ?? e) }));
      return;
    }
    if (signal?.aborted) onAbort();
    child.stdout.on("data", (d: any) => push(String(d)));
    child.stderr.on("data", (d: any) => push(String(d)));
    child.on("error", (e: any) => finish(result({ spawnError: String(e?.message ?? e) })));
    // 'close' (not 'exit') so stdout/stderr are fully flushed before tail is read.
    child.on("close", (code: number | null, sig: string | null) => {
      const r = result({ exit: code, signal: sig });
      if (timedOut || aborted) whenGroupGone(child, () => finish(r)); else finish(r);
    });
  });
}

/** OUT is usable when it exists, is non-empty, and opens for reading. */
function outputUsable(out: string): boolean {
  try { if (statSync(out).size === 0) return false; } catch { return false; }
  try { const fd = openSync(out, "r"); closeSync(fd); } catch { return false; }
  return true;
}

function lastLogLines(tail: string, n: number): string[] {
  return tail.split("\n").map((l) => l.trim()).filter(Boolean).slice(-n);
}

/** Last n non-empty lines of a log file, or [] when it cannot be read. */
function lastLinesOfFile(path: string, n: number): string[] {
  try { return lastLogLines(readFileSync(path, "utf8"), n); } catch { return []; }
}

type CoverageAcquired = { extraResolved: string[]; coverageRun?: any; coverageNaReason?: string; coverageFailure?: any };
type CoverageRunInfo = { cmd: string; out: string; log: string; mode: string; timeoutS: number };

/** How a finished process ended, for a reason text: exit code or killing signal. */
function endedText(run: CoverageRunResult): string {
  return run.exit === null && run.signal ? `killed by signal ${run.signal}` : `exited ${run.exit}`;
}

/** Turn one finished coverage run into its outcome: success, or a failure: a
 *  compact na reason plus a structured record (exit, signal, log, last 5 log
 *  lines) so the JSON tells a failed run from no run. */
function finishCoverageRun(run: CoverageRunResult, info: CoverageRunInfo): CoverageAcquired {
  const { cmd, out, log, mode, timeoutS } = info;
  const fail = (reason: string): CoverageAcquired => ({ extraResolved: [], coverageNaReason: reason,
    coverageFailure: { reason, mode, command: cmd, out, log, seconds: run.seconds, exit: run.exit,
      signal: run.signal ?? null, last_lines: lastLogLines(run.tail, 5) } });
  if (run.spawnError) return fail(`coverage run failed: \`${cmd}\` could not start: ${run.spawnError} (log: ${log})`);
  if (run.timedOut) return fail(`coverage run timed out after ${timeoutS}s: \`${cmd}\` (log: ${log})`);
  if (run.exit !== 0) return fail(`coverage run failed: \`${cmd}\` ${endedText(run)} (log: ${log})`);
  if (!outputUsable(out)) return fail(`coverage run produced no coverage output: \`${cmd}\` (log: ${log})`);
  return { extraResolved: [out], coverageRun: { mode, command: cmd, out, log, seconds: run.seconds, exit: 0 } };
}

type CoverageCtx = { opts: any; scopeFiles: string[]; scopeDir: string; out: string; log: string; timeoutS: number;
  prog?: Progress & { signal?: AbortSignal }; confirm?: (cmd: string) => Promise<boolean> };

/** Run one coverage process after the confirm step; abort cancels the
 *  measurement. Without a dialog the run proceeds. */
async function confirmAndRun(c: CoverageCtx, info: Omit<CoverageRunInfo, "out" | "log" | "timeoutS">, shown: string,
    shellCmd: string, cwd: string, env: any): Promise<CoverageAcquired> {
  if (c.confirm && !(await c.confirm(shown)))
    return { extraResolved: [], coverageNaReason: "coverage run declined" };
  const run = await runCoverageProcess(shellCmd, cwd, c.timeoutS * 1000, c.prog?.signal, c.log, env);
  if (run.aborted) throw new Error("slop cancelled");
  return finishCoverageRun(run, { ...info, out: c.out, log: c.log, timeoutS: c.timeoutS });
}

/** --coverage-command: always runs. */
async function runCoverageCommand(c: CoverageCtx): Promise<CoverageAcquired> {
  const displayCmd = `sh -c ${c.opts.coverageCommand}`;
  return confirmAndRun(c, { cmd: displayCmd, mode: "command" }, `${displayCmd}\nSLOP_COVERAGE_OUT=${c.out}`,
    c.opts.coverageCommand, c.scopeDir, { ...process.env, SLOP_COVERAGE_OUT: c.out });
}

/** A path that names a file is measured from its directory (never ENOTDIR). */
function fileToDir(raw: string): string {
  try { return statSync(raw).isFile() ? dirname(raw) : raw; } catch { return raw; }
}

/** The scope directory a coverage run works from (a file scope uses its directory). */
function coverageScopeDir(opts: any): string {
  const raw = opts.mode === "path"
    ? resolve(opts.cwd, expandHome(opts.path ?? "."))
    : resolve(opts.cwd, expandHome((opts.files ?? [])[0] ?? "."));
  return fileToDir(raw);
}

/** Produce coverage for this run: run, or decline. Coverage problems come
 *  back as na reasons so the measurement still completes; only an abort
 *  throws (slop cancelled). */
async function acquireCoverage(opts: any, scopeFiles: string[], prog?: Progress & { signal?: AbortSignal },
    confirm?: (cmd: string) => Promise<boolean>): Promise<CoverageAcquired> {
  if (opts.coverageCommand === undefined) return { extraResolved: [] };
  const out = coverageOutPath(coverageScopeSlug(opts));
  const log = `${out}.log`;
  const cmd = `sh -c ${opts.coverageCommand}`;
  try {
    ensureJsonDir();
  } catch (e) {
    // A non-private or unwritable report dir must not abort the measurement:
    // it becomes a visible CRAP na reason like any other coverage failure.
    const reason = `coverage run failed: cannot use the report directory: ${String((e as Error)?.message ?? e).slice(0, 200)}`;
    return { extraResolved: [], coverageNaReason: reason,
      coverageFailure: { reason, mode: "command", command: cmd, out, log, seconds: 0, exit: null, signal: null, last_lines: [] } };
  }
  const ctx: CoverageCtx = { opts, scopeFiles, scopeDir: coverageScopeDir(opts), out, log,
    timeoutS: opts.coverageTimeout ?? DEFAULT_COVERAGE_TIMEOUT_S, prog, confirm };
  return runCoverageCommand(ctx);
}

/** Analyze with the acquired coverage. Generated coverage that matches nothing
 *  must not fail the measurement when no explicit coverage was given: retry
 *  without it, keeping the run on record and the failure visible. */
async function analyzeWithCoverage(opts: any, scope: { files: string[]; scopeNote: Record<string, unknown>; base?: DirectiveBase;
    skipped: SkippedFile[] }, coverageResolved: string[], cov: CoverageAcquired, prog?: Progress & { signal?: AbortSignal }) {
  try {
    return await analyzeAndScore({ ...opts, coverageNaReason: cov.coverageNaReason },
      { ...scope, coverageResolved: [...coverageResolved, ...cov.extraResolved] }, prog);
  } catch (e) {
    const unmatched = cov.extraResolved.length && !coverageResolved.length &&
      /coverage matched no measured Python file/.test(String((e as Error).message));
    if (!unmatched) throw e;
    const reason = `coverage run produced no matching files (log: ${cov.coverageRun?.log ?? ""})`;
    const result = await analyzeAndScore({ ...opts, coverageNaReason: reason }, { ...scope, coverageResolved }, prog);
    result.report.coverage_failure = { ...cov.coverageRun, reason, signal: null,
      last_lines: lastLinesOfFile(cov.coverageRun?.log ?? "", 5) };
    return result;
  }
}

function checkMeasureOptions(opts: any): void {
  if (opts.mutate && !opts.testCommand) throw new Error("--mutate needs --test-command");
  if (opts.mutate && opts.mode === "commit")
    throw new Error("--mutate needs files or directory scope");
  if (opts.coverageCommand !== undefined && opts.mode === "commit")
    throw new Error("--coverage-command needs files or directory scope");
}

/** Coverage paths resolve against the scope cwd (as-given strings stay in opts for the
 *  report scope and re-measure params; the analyzer gets resolved paths). */
function resolveCoverageFiles(opts: any): string[] {
  const given: string[] = opts.coverage ?? [];
  return given.map((c) => {
    const full = resolve(opts.cwd, expandHome(c));
    let st: any = null;
    try { st = statSync(full); } catch { st = null; }
    if (!st || !st.isFile()) throw new Error(`coverage file not readable: ${c}`);
    return full;
  });
}

export async function measure(opts: {
  cwd: string; mode: "commit" | "files" | "path"; path?: string; files?: string[];
  commit?: string; includeTests?: boolean; topN?: number; coverage?: string[];
  coverageCommand?: string; coverageTimeout?: number;
  mutate?: boolean; testCommand?: string; timeoutFactor?: number; maxWorkers?: number; lines?: number[];
}, prog?: Progress & { signal?: AbortSignal }, confirm?: (cmd: string) => Promise<boolean>) {
  sweepStaleTemp();
  sweepJsonReports();
  checkMeasureOptions(opts);
  const coverageResolved = resolveCoverageFiles(opts);
  const { files: resolved, cleanup, scopeNote, base } = await resolveScope(opts, prog);
  try {
    const { files, skipped } = splitGenerated(resolved, opts.mode === "files");
    const cov = await acquireCoverage(opts, files, prog, confirm);
    const result = await analyzeWithCoverage(opts, { files, scopeNote, base, skipped }, coverageResolved, cov, prog);
    if (cov.coverageRun && !result.report.coverage_failure) result.report.coverage_run = cov.coverageRun;
    if (cov.coverageFailure && !result.report.coverage_failure) result.report.coverage_failure = cov.coverageFailure;
    cleanup();
    return result;
  } catch (e) { cleanup(); throw e; }
}

type MeasuredScope = { files: string[]; scopeNote: Record<string, unknown>; base?: DirectiveBase; skipped: SkippedFile[];
  coverageResolved: string[] };

function checkCoverageMatched(files: { file: string; sloc_lines: number[] }[], resolved: string[], asGiven: string[]): void {
  if (resolved.length && !files.some((f) => (f as any).coverage_matched))
    throw new Error(`coverage matched no measured Python file (${asGiven.join(", ")}); ` +
      `coverage paths are matched against measured files (a filepath matches only when the measured absolute path ends with '/' + the whole path), and coverage is Python-only`);
}

function reportScope(opts: any, scopeNote: Record<string, unknown>, fileCount: number): Record<string, unknown> {
  const s: Record<string, unknown> = { mode: opts.mode, files: fileCount, ...scopePublic(scopeNote) };
  if (((opts as any).coverage ?? []).length) s.coverage = (opts as any).coverage;
  return s;
}

/* ---------------------------------------------------------------------------
 * Mutation testing (opt-in mutation mode, only via --mutate + --test-command).
 * Sites come from analyze.py (mut_sites); this side builds temp overlays
 * (symlinks + one private copy per mutated file), runs the baseline once and
 * each mutant with a timeout, then rolls up per function. The real tree is
 * never written: mutants apply to overlay copies only.
 * ------------------------------------------------------------------------- */
const MUT_REF = "no survivors, no uncovered";
const MUTATION_BASELINE_TIMEOUT_MS = 120000;
let mutCounter = 0;

/** Per-mutant timeout: max(2s, baseline x factor). Exported for tests. */
export function mutTimeoutMs(baselineMs: number, factor: number): number {
  return Math.max(2000, baselineMs * factor);
}

type TestResult = { code: number | null; timedOut: boolean; seconds: number; tail: string };

function tailOf(out: string): string {
  const lines = out.trim().split("\n").filter((l) => l.trim());
  return (lines[lines.length - 1] ?? "").slice(0, 200);
}

/** Run a shell command with a timeout, killing the whole process group. Exported for tests.
 *  overlayDir pins Python imports inside the overlay: a script reached through a symlink
 *  sets sys.path[0] to the REAL dir (verified), so without PYTHONSAFEPATH + PYTHONPATH
 *  every mutant would silently miss. Existing PYTHONPATH entries are kept after it. */
export function runTestCommand(cmd: string, cwd: string, timeoutMs: number, signal?: AbortSignal, overlayDir?: string): Promise<TestResult> {
  return new Promise((resolveP, reject) => {
    const start = Date.now();
    const overlayEnv = overlayDir ? { PYTHONSAFEPATH: "1",
      PYTHONPATH: process.env.PYTHONPATH ? `${overlayDir}:${process.env.PYTHONPATH}` : overlayDir } : {};
    const child = spawn(cmd, { cwd, shell: true, detached: true,
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", ...overlayEnv } });
    let out = "", done = false;
    const finish = (r: TestResult) => { if (!done) { done = true; cleanup(); resolveP(r); } };
    const fail = (e: unknown) => { if (!done) { done = true; cleanup(); reject(e); } };
    const killGroup = () => { try { process.kill(-child.pid!, "SIGKILL"); } catch {} };
    const timer = setTimeout(() => {
      killGroup();
      finish({ code: null, timedOut: true, seconds: (Date.now() - start) / 1000, tail: tailOf(out) });
    }, timeoutMs);
    const onAbort = () => { killGroup(); fail(new Error("slop cancelled")); };
    const cleanup = () => { clearTimeout(timer); signal?.removeEventListener("abort", onAbort); };
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) return onAbort();
    child.stdout.on("data", (d) => { out += String(d).slice(0, 262144 - out.length); });
    child.stderr.on("data", (d) => { out += String(d).slice(0, 262144 - out.length); });
    child.on("error", (e) => fail(e));
    child.on("exit", (code) => finish({ code, timedOut: false, seconds: (Date.now() - start) / 1000, tail: tailOf(out) }));
  });
}

function mirrorOverlay(srcDir: string, destDir: string, segs: string[]): void {
  for (const e of readdirSync(srcDir)) {
    if (e === "__pycache__") continue;
    if (e !== segs[0]) { symlinkSync(join(srcDir, e), join(destDir, e)); continue; }
    if (segs.length === 1) continue; // the mutated file: private copy made by the caller
    mkdirSync(join(destDir, e), { recursive: true });
    mirrorOverlay(join(srcDir, e), join(destDir, e), segs.slice(1));
  }
}

/** Temp overlay of rootReal with mutatedReal as a private copy. Exported for tests. */
// Limits: a test that reaches the real tree by resolved absolute path never sees the mutant (every mutant then survives); artifacts a test writes through symlinked directories land in the real tree.
export function createMutationOverlay(rootReal: string, mutatedReal: string, tag: string): string {
  const dir = join(realTmp(), `pi-slop-mut-${process.pid}-${Date.now()}-${mutCounter++}-${tag}`);
  mkdirSync(dir, { recursive: true });
  const rel = relative(rootReal, mutatedReal);
  mirrorOverlay(rootReal, dir, rel.split("/").filter(Boolean));
  const dest = join(dir, rel);
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(mutatedReal, dest); // keeps the source mode: an executable script stays runnable
  return dir;
}

type MutOutcome = { site: any; killed: boolean };

/** The analyzer could not splice a site: a tool fault, shown as a visible na (never a lost run). */
class MutApplyError extends Error {}

async function runOneMutant(site: any, overlayDir: string, copyPath: string, original: any,
    cmd: string, timeoutMs: number, signal?: AbortSignal): Promise<MutOutcome> {
  const specFile = join(tmpdir(), `pi-slop-mut-${process.pid}-${Date.now()}-${mutCounter++}-site.json`);
  const spec = { start_line: site.line, start_col: site.col, end_line: site.end_line, end_col: site.end_col,
    original: site.original, replacement: site.replacement };
  writeFileSync(specFile, JSON.stringify(spec));
  const py = pythonInterpreter();
  try {
    try {
      await run(py, ["-W", "ignore", ANALYZE_PY, "--apply-mutation", specFile, copyPath], { timeout: 60000 });
    } catch (e: any) {
      throw new MutApplyError(`cannot apply mutant ${site.original}->${site.replacement} at ${basename(site.file)}:${site.line}:${site.col}: ${tailOf(String(e?.stderr ?? e?.message ?? e))}`);
    }
    const r = await runTestCommand(cmd, overlayDir, timeoutMs, signal, overlayDir);
    return { site, killed: r.code !== 0 || r.timedOut };
  } finally {
    removeFile(specFile);
    writeFileSync(copyPath, original);
  }
}

async function runMutChain(chunk: any[], overlayDir: string, copyPath: string, original: any, cmd: string,
    timeoutMs: number, prog: (Progress & { signal?: AbortSignal }) | undefined, signal: AbortSignal,
    progress: { done: number; total: number }): Promise<MutOutcome[]> {
  const out: MutOutcome[] = [];
  for (const site of chunk) {
    if (signal.aborted) throw new Error("slop cancelled");
    prog?.checkCancelled();
    out.push(await runOneMutant(site, overlayDir, copyPath, original, cmd, timeoutMs, signal));
    progress.done++;
    prog?.stage(`mutation ${progress.done}/${progress.total} mutants`, 5, 5);
  }
  return out;
}

function siteKey(s: any): string {
  return `${s.file}\0${s.line}\0${s.col}\0${s.op}`;
}

function mutSurvivorCandidate(s: any, id: string, displayBase: string, cmd: string, note: string): any {
  const file = relative(displayBase, resolve(s.file));
  return {
    id,
    line: s.line, file, function: s.function, start: s.line, end: s.end_line,
    metric: "mutation", kind: "survived", col: s.col, original: s.original, mutant: s.replacement,
    value: 1, reference: MUT_REF,
    computed: `mutant ${s.original}->${s.replacement} at ${s.line}:${s.col} survived \`${cmd}\``,
    suggestion: `a test that fails when \`${s.original}\` becomes \`${s.replacement}\` at ${file}:${s.line} would catch this mutant; it may be an equivalent mutant (behavior unchanged), which cannot be killed.`,
    scope_note: note,
  };
}

function mutUncoveredCandidate(f: any, displayBase: string, k: number, n: number, m: number, note: string, unit = "listed executable lines"): any {
  const file = relative(displayBase, resolve(f.file));
  return {
    id: `MUT-${file}-${f.start}-uncovered`,
    line: f.start, file, function: f.qualified, start: f.start, end: f.end,
    metric: "mutation", kind: "uncovered", value: k, reference: MUT_REF,
    computed: `function ${f.qualified} lines ${f.start}-${f.end} has ${k} of ${n} ${unit} uncovered (coverage ${f.coverage}); ${m} uncovered sites there never ran`,
    suggestion: `covering lines ${f.start}-${f.end} of \`${f.qualified}\` would run these sites; uncovered code may be intentional.`,
    scope_note: note,
  };
}

function mutLine(above: number, checked: number, naReason: string | undefined, notChecked: number): any {
  return { id: "mut", name: "Mutation", reference: MUT_REF,
    status: naReason ? "na" : above ? "above" : "within",
    checked, above,
    ...(naReason ? { na_reason: naReason } : {}),
    ...(naReason || !notChecked ? {} : { not_checked_files: notChecked }) };
}

function mutNa(reason: string): { line: any; candidates: any[]; forms: any[]; survivors: any[] } {
  return { line: mutLine(0, 0, reason, 0), candidates: [], forms: [], survivors: [] };
}

/** MUT-<file>-<line>-<op>; the column joins the id only where one line holds the same operator twice. */
function mutSurvivorIds(rows: any[], displayBase: string): string[] {
  const base = rows.map((s) => `MUT-${relative(displayBase, resolve(s.file))}-${s.line}-${s.op}`);
  const count = new Map<string, number>();
  for (const b of base) count.set(b, (count.get(b) ?? 0) + 1);
  return rows.map((s, i) => (count.get(base[i])! > 1
    ? `MUT-${relative(displayBase, resolve(s.file))}-${s.line}-${s.col}-${s.op}` : base[i]));
}

function mutFormKey(file: string, fn: string): string {
  return `${file}\0${fn}`;
}

/** Run the chains side by side. The first failure stops the others, and every chain has
 *  ended (its test process killed) before the caller removes the overlays. */
async function runChains(chains: any[][], ovs: string[], file: string, rootReal: string, cmd: string, timeout: number,
    prog: (Progress & { signal?: AbortSignal }) | undefined, progress: { done: number; total: number }): Promise<MutOutcome[][]> {
  const ctl = new AbortController();
  prog?.signal?.addEventListener("abort", () => ctl.abort(), { once: true });
  const rel = relative(rootReal, file);
  const original = readFileSync(file);
  const done = await Promise.allSettled(chains.map((chunk, w) =>
    runMutChain(chunk, ovs[w], join(ovs[w], rel), original, cmd, timeout, prog, ctl.signal, progress)
      .catch((e) => { ctl.abort(); throw e; })));
  const failed = done.filter((d): d is PromiseRejectedResult => d.status === "rejected").map((d) => d.reason);
  if (failed.length) throw failed.find((e) => e instanceof MutApplyError) ?? failed[0];
  return done.map((d) => (d as PromiseFulfilledResult<MutOutcome[]>).value);
}

type MutRun = { outcomes: MutOutcome[] } | { na: string };

/** Resolved, symlink-free path of a site's file. rootReal is a realpath, so the
 *  site file must be one too before comparing: /tmp and $TMPDIR on macOS, or any
 *  symlinked checkout, name the same file by a different path. */
function siteFileReal(s: any): string {
  return realDir(resolve(s.file));
}

/** Sites in scope: --mutate-lines applied, every file inside the overlay root. */
function mutSitesInScope(opts: any, A: Analysis, root: string, rootReal: string): any[] {
  const sites = opts.lines ? A.mut_sites.filter((s) => opts.lines.includes(s.line)) : A.mut_sites;
  for (const s of sites) {
    const full = siteFileReal(s);
    if (full !== rootReal && !full.startsWith(rootReal + "/"))
      throw new Error(`mutation cannot overlay files outside ${root} (${s.file})`);
  }
  return sites;
}

function groupByFile(sites: any[]): Map<string, any[]> {
  const byFile = new Map<string, any[]>();
  for (const s of sites) {
    const k = siteFileReal(s); // createMutationOverlay takes paths relative to rootReal
    byFile.set(k, [...(byFile.get(k) ?? []), s]);
  }
  return byFile;
}

/** Baseline once in an overlay (never in the real tree): the passing result, or the visible na reason. */
async function mutBaseline(cmd: string, rootReal: string, file: string, prog?: Progress & { signal?: AbortSignal }): Promise<TestResult | string> {
  const baseOv = createMutationOverlay(rootReal, file, "base");
  let base: TestResult;
  try {
    prog?.stage("mutation baseline", 5, 5); prog?.checkCancelled();
    base = await runTestCommand(cmd, baseOv, MUTATION_BASELINE_TIMEOUT_MS, prog?.signal, baseOv);
  } finally { removeDir(baseOv); }
  if (!base.timedOut && base.code === 0) return base;
  return base.timedOut ? `baseline timed out after 120s: \`${cmd}\`` :
    `baseline failed: \`${cmd}\` exited ${base.code}${base.tail ? `: ${base.tail}` : ""}`;
}

/** Run every runnable site, file by file; each file gets its own overlay per worker. */
async function runMutants(opts: any, byFile: Map<string, any[]>, rootReal: string, total: number,
    prog?: Progress & { signal?: AbortSignal }): Promise<MutRun> {
  const cmd = opts.testCommand;
  const base = await mutBaseline(cmd, rootReal, [...byFile.keys()][0], prog);
  if (typeof base === "string") return { na: base };
  const timeout = mutTimeoutMs(base.seconds * 1000, opts.timeoutFactor ?? 10);
  const progress = { done: 0, total };
  const outcomes: MutOutcome[] = [];
  for (const [file, fsites] of byFile) {
    const n = Math.min(Math.max(1, opts.maxWorkers ?? 1), fsites.length);
    const chains: any[][] = [...Array(n)].map(() => []);
    fsites.forEach((s, i) => chains[i % n].push(s));
    const ovs = chains.map((_, w) => createMutationOverlay(rootReal, file, `w${w}`));
    try {
      for (const p of await runChains(chains, ovs, file, rootReal, cmd, timeout, prog, progress)) outcomes.push(...p);
    } catch (e) {
      if (e instanceof MutApplyError) return { na: e.message };
      throw e;
    } finally {
      for (const d of ovs) removeDir(d);
    }
  }
  return { outcomes };
}

/** Per-function roll-up rows: one per function that has sites or an uncovered row. */
function mutForms(sites: any[], outcomes: MutOutcome[], uncoveredFns: Fn[], funcs: Fn[], displayBase: string): any[] {
  const killedKeys = new Set(outcomes.filter((o) => o.killed).map((o) => siteKey(o.site)));
  const defLine = new Map(funcs.map((f) => [mutFormKey(relative(displayBase, resolve(f.file)), f.qualified), f.start]));
  const rows = new Map<string, any>();
  const entry = (file: string, fn: string) => {
    const k = mutFormKey(file, fn);
    if (!rows.has(k)) rows.set(k, { file, function: fn, line: defLine.get(k) ?? 0, killed: 0, survived: 0, uncovered: 0, sites: 0 });
    return rows.get(k);
  };
  for (const s of sites) {
    const e = entry(relative(displayBase, resolve(s.file)), s.function);
    e.sites++;
    e[s.covered === false ? "uncovered" : killedKeys.has(siteKey(s)) ? "killed" : "survived"]++;
  }
  for (const f of uncoveredFns) entry(relative(displayBase, resolve(f.file)), f.qualified);
  return [...rows.values()].map((e) => ({ ...e,
    score: e.killed + e.survived ? Math.round((e.killed / (e.killed + e.survived)) * 10000) / 10000 : null,
  })).sort((a, b) => cmpCodepoint(a.file, b.file) || a.line - b.line);
}

/** Python functions with coverage below 1 (and a --mutate-lines hit when lines are given). */
function mutUncoveredFns(opts: any, funcs: Fn[]): Fn[] {
  return funcs.filter((f) => PY_EXT.has(extOf(f.file)) && typeof (f as any).coverage === "number" && (f as any).coverage < 1 &&
    (!opts.lines || opts.lines.some((n: number) => n >= f.start && n <= f.end)));
}

async function runMutation(opts: any, scopeNote: Record<string, unknown>, displayBase: string, A: Analysis,
    funcs: Fn[], notChecked: number, prog?: Progress & { signal?: AbortSignal }): Promise<{ line: any; candidates: any[]; forms: any[]; survivors: any[] }> {
  if (!opts.mutate) return mutNa(`mutation not requested: ${MUT_HOWTO}`);
  const rawRoot = opts.mode === "path" ? resolve(opts.cwd, expandHome(opts.path ?? ".")) : resolve(opts.cwd);
  const root = fileToDir(rawRoot);
  const rootReal = realDir(root);
  if (!A.files.some((f) => PY_EXT.has(extOf(f.file)))) return mutNa("no Python files measured");
  const sites = mutSitesInScope(opts, A, root, rootReal);
  const runnable = sites.filter((s) => s.covered !== false);
  const ran: MutRun = runnable.length
    ? await runMutants(opts, groupByFile(runnable), rootReal, runnable.length, prog) : { outcomes: [] };
  if ("na" in ran) return mutNa(ran.na);
  const note = scopeNoteFor(opts, scopeNote);
  const uncFns = mutUncoveredFns(opts, funcs);
  const forms = mutForms(sites, ran.outcomes, uncFns, funcs, displayBase);
  const uncRows = uncFns.flatMap((f) => {
    const d = (f as any).coverage_detail;
    const e = forms.find((x) => x.file === relative(displayBase, resolve(f.file)) && x.function === f.qualified);
    const uncovered = e?.uncovered ?? 0;
    // A BRDA-only shortfall with every site run is not an uncovered-site story.
    if (d?.kind === "brda" && !uncovered) return [];
    // A file absent from the report is counted as uncovered, so every SLOC
    // line there is uncovered; a file in the report counts listed lines.
    const absent = !!d?.absent;
    const unit = absent ? "SLOC lines" : d?.kind === "brda" ? "BRDA branches" : "listed executable lines";
    return [mutUncoveredCandidate(f, displayBase, absent ? f.sloc : (d ? d.total - d.hit : 0),
      absent ? f.sloc : (d ? d.total : 0), uncovered, note, unit)];
  });
  const survRows = ran.outcomes.filter((o) => !o.killed).map((o) => o.site)
    .sort((a, b) => cmpCodepoint(a.file, b.file) || a.line - b.line || a.col - b.col || cmpCodepoint(a.op, b.op));
  const survivors = survRows.map((s) => ({ file: relative(displayBase, resolve(s.file)),
    line: s.line, col: s.col, op: s.op, original: s.original, mutant: s.replacement, function: s.function }));
  const ids = mutSurvivorIds(survRows, displayBase);
  const candidates = [...survRows.map((s, i) => mutSurvivorCandidate(s, ids[i], displayBase, opts.testCommand, note)), ...uncRows]
    .sort(compareCandidates);
  // The line counts sites (survivors + never-run sites); uncovered-function rows are candidates only.
  const unrun = sites.length - runnable.length;
  return { line: mutLine(survRows.length + unrun, sites.length, undefined, notChecked), candidates, forms, survivors };
}

async function analyzeAndScore(opts: { cwd: string; topN?: number; mutate?: boolean }, scope: MeasuredScope,
  prog?: Progress & { signal?: AbortSignal }) {
  const { files, scopeNote, base } = scope;
  const displayBase = ((scopeNote as any).stripBase as string | undefined) ?? opts.cwd;
  const A = await runAnalyzer(files, prog, scope.coverageResolved, displayBase, (opts as any).mutate);
  checkCoverageMatched(A.files, scope.coverageResolved, (opts as any).coverage ?? []);
  const warnings = fileWarnings([...scope.skipped, ...A.errors], displayBase);
  if (!A.files.length) throw new Error(`no file could be measured: ${warnings.join("; ") || "no analyzable files"}`);
  const directives = await applyDirectivePolicy(A, base, prog?.signal);
  const slocByFile = new Map(A.files.map((f) => [resolve(f.file), new Set(f.sloc_lines)] as const));
  const totalLoc = [...slocByFile.values()].reduce((n, s) => n + s.size, 0);

  // --- ast-grep (Python only) ---
  const { severities, thresholds, ids, messages } = loadRuleData();
  const pyFiles = files.filter((f) => PY_EXT.has(extOf(f)));
  prog?.stage(`ast-grep rules over ${pyFiles.length} Python files`, 4, 5); prog?.checkCancelled();
  const rulesFile = combinedRulesFile();
  let hits: any[];
  try {
    const got = await runAstGrep(pyFiles, rulesFile, prog?.signal);
    if (got === null) warnings.push("ast-grep unavailable (no ast-grep on PATH, and npx @ast-grep/cli failed): no Python rule hits");
    hits = got ?? [];
  } finally {
    removeFile(rulesFile);
  }
  prog?.stage("scoring", 5, 5); prog?.checkCancelled();
  hits = filterHitsBySeverity(hits, severities, thresholds);

  // --- directives (tokenize-based ignore + boundary) ---
  const funcs = A.functions.map((f) => ({ ...f, file: resolve(f.file) }));
  const { ignoredKeys, boundaryRanges } = collectDirectives(A, funcs, slocByFile, ids);
  hits = suppressHits(hits, ignoredKeys, boundaryRanges);

  // --- structural: trivial-wrapper (simplified semantic port) ---
  const sources = new Map<string, string>();
  for (const f of files) { try { sources.set(resolve(f), readFileSync(f, "utf8")); } catch {} }
  let structural = trivialWrappers(funcs, sources);
  structural = structural.filter((s) =>
    !ignoredKeys.has(`${s.file}\0${s.start}\0${s.rule_id}`));

  // --- clones: group by hash (>=2 instances), SLOC projection ---
  const { groups: byHash, blocks: cloneBlocks } = groupClones(A.clones);

  // --- line sets (SLOC intersection, _collect_sloc_lines) ---
  const project = projectLines(slocByFile);
  const cloneLines = project(cloneBlocks);
  const astLines = project(hits);
  const structLines = project(structural);
  const flaggedByFile = unionByFile([cloneLines, astLines, structLines]);
  const flagged = [...flaggedByFile.values()].reduce((n, s) => n + s.size, 0);
  const sumLines = (m: Map<string, Set<number>>) => [...m.values()].reduce((n, s) => n + s.size, 0);

  // --- mass shares (threshold >10, sqrt) ---
  const shares = massShares(funcs);
  const { totalMass, highMass, totalCog, highCog } = shares;
  const topN = opts.topN ?? DEFAULT_TOP_N;
  const notChecked = A.files.filter((f) => !PY_EXT.has(extOf(f.file))).length;
  // coverageGiven is the EFFECTIVE coverage passed to the analyzer (explicit
  // files plus a run/command file), not just --coverage: a run that
  // supplied the file must read above/within, never na.
  const reference = buildReference(opts, scopeNote, displayBase, funcs, notChecked,
    { pairs: A.dup_pairs, units: A.dup_units, truncated: A.dup_truncated,
      pyFiles: A.files.filter((f) => PY_EXT.has(extOf(f.file))).length },
    scope.coverageResolved.length > 0);
  const mut = await runMutation(opts, scopeNote, displayBase, A, funcs, notChecked, prog);
  reference.lines.push(mut.line);
  reference.candidates.push(...mut.candidates);
  reference.candidates.sort(compareCandidates);
  (reference as any).mut_forms = mut.forms;
  (reference as any).survivors = mut.survivors;
  // One remeasure for the whole block: every candidate repeats the same scope+params.
  (reference as any).remeasure = remeasureFor(opts);

  const report = {
    engine: ENGINE,
    ...(warnings.length ? { warnings } : {}),
    scope: reportScope(opts, scopeNote, files.length),
    verbosity: totalLoc ? flagged / totalLoc : 0,
    erosion: totalMass ? highMass / totalMass : 0,
    cog_erosion: totalCog ? highCog / totalCog : 0,
    files_scanned: slocByFile.size,
    total_loc: totalLoc,
    verbosity_flagged_loc: flagged,
    clone_loc: sumLines(cloneLines),
    ast_grep_flagged_loc: sumLines(astLines),
    structural_rule_loc: sumLines(structLines),
    structural_rule_findings: structural.length,
    total_functions: funcs.length,
    high_cc_functions: funcs.filter((f) => f.cc > HIGH).length,
    high_cog_functions: funcs.filter((f) => f.cog > HIGH).length,
    total_mass: Math.round(totalMass * 100) / 100,
    high_cc_mass: Math.round(highMass * 100) / 100,
    total_cog_mass: Math.round(totalCog * 100) / 100,
    high_cog_mass: Math.round(highCog * 100) / 100,
    top_n: topN,
    top_files: topFiles(displayBase, funcs, slocByFile, flaggedByFile, flagged, totalMass, topN,
      collectEvidence(funcs, hits, structural, cloneBlocks, cloneLines), messages),
    top_eroded: topEroded(displayBase, funcs, topN),
    reference,
    files: allFiles(displayBase, funcs, slocByFile, flaggedByFile),
    functions: allFunctions(displayBase, funcs),
    directives: {
      base_checked: directives.base_checked,
      honored: directives.honored,
      not_honored: directives.not_honored.map((d) => ({ ...d, file: relative(realDir(displayBase), realDir(resolve(d.file))) })),
    },
  };
  return { report, hits, structural, cloneGroups: [...byHash.values()].filter((g) => g.length >= 2).length,
    analyzerErrors: A.errors, warnings };
}

/** One-line summary of a measure_slop call for the tool-call row. */
function callSummary(args: any): string {
  if (args.commit) return `commit ${String(args.commit).slice(0, 12)}`;
  if (args.files?.length) {
    const n = args.files.length;
    return n === 1 ? `files ${basename(args.files[0])}` : `files ${n} files`;
  }
  if (args.path) return `path ${args.path}`;
  if (args.target) return args.mode ? `${args.mode} ${args.target}` : String(args.target);
  return "";
}

const measureSlopTool: any = {
    name: "measure_slop",
    label: "Measure slop",
    description: "Measures how redundant (verbosity) and how complexity-concentrated (erosion) code is, for a commit hash, files, or directory, plus CRAP-per-function reference lines (Python files only) when coverage files are given. It also lists near-duplicate Python function pairs (structural similarity 0.8 or higher) as reference candidates. Mutation testing is opt-in only (mutate with testCommand, files or directory scope): each mutant runs the test command in a temp copy of the project, never the real tree, and mutants the tests miss are listed as reference candidates. This is a mechanical reference without development context: the numbers are deterministic, but interpretation is the agent's judgment. A candidate may be intentional (deliberate duplication for clarity, generated or test-support code, entry-point glue, intentionally untested code); when the agent leaves a candidate alone it should say why in its own report. Uses static rules only: treat results as a reference, not a target, and note that a good score does not mean good design. Call it when the user asks, or once after finishing a piece of work. Cost: the base measurement plus near-duplicates takes seconds; CRAP needs coverage (pass a coverage file, or run a coverage command that writes an LCOV file); mutate runs the test command once per mutant (use lines to limit it). You decide when each is worth it; nothing expensive runs unless asked. The complete structured result is saved to a JSON file whose path is in the result as `json:` (and `json_path` in details); read only the parts you need from the file. `topN` controls how many rows the text shows.",
    parameters: Type.Object({
      target: Type.Optional(Type.String({ description: "What to measure: commit hash, directory, or file. Required unless path, files, or commit is given. Auto-classified; `mode` forces how it is read." })),
      mode: Type.Optional(Type.Union([Type.Literal("commit"), Type.Literal("files"), Type.Literal("path")],
        { description: "How to read `target` when its kind is ambiguous: commit, path (directory) or files" })),
      path: Type.Optional(Type.String({ description: "Directory/file for path mode" })),
      files: Type.Optional(Type.Array(Type.String(), { description: "Files for files mode" })),
      commit: Type.Optional(Type.String({ description: "A commit hash in a git repository; the files changed by that commit are measured" })),
      includeTests: Type.Optional(Type.Boolean({ description: "Include test/spec files" })),
      topN: Type.Optional(Type.Number({ description: `How many top-slop files to report (default ${DEFAULT_TOP_N})` })),
      toFile: Type.Optional(Type.Union([Type.String(), Type.Boolean()],
        { description: "Also write a markdown report: true for the default $HOME/slop-reports/<name>.md, or an explicit path" })),
      coverage: Type.Optional(Type.Array(Type.String(), { description: "Coverage files for the CRAP reference line (LCOV, repeatable; Python files only, other files are not checked); without them CRAP reads na" })),
      coverageCommand: Type.Optional(Type.String({ description: "Custom coverage command run via sh -c with SLOP_COVERAGE_OUT set to the output path; the command must write an LCOV file there" })),
      coverageTimeout: Type.Optional(Type.Number({ description: "Seconds allowed for a coverage run (default 1800)" })),
      mutate: Type.Optional(Type.Boolean({ description: "Run mutation testing in a temp copy (opt-in only; needs testCommand; files/directory scopes only)" })),
      testCommand: Type.Optional(Type.String({ description: "Test command run per mutant in the overlay copy, e.g. 'python3 check.py'" })),
      timeoutFactor: Type.Optional(Type.Number({ description: "Per-mutant timeout is max(2s, baseline x this) (default 10)" })),
      maxWorkers: Type.Optional(Type.Number({ description: "Mutant chains run in parallel, each in its own overlay copy (default 1: sequential is deterministic and cheap; raise for speed on multi-core)" })),
      lines: Type.Optional(Type.Array(Type.Number(), { description: "Restrict mutation sites to these 1-based line numbers" })),
    }),
    async execute(_id, params, signal, onUpdate, ctx) {
      return runToolCall(params, ctx, signal, onUpdate);
    },
    renderCall(args, theme, _context) {
      const detail = callSummary(args ?? {});
      const text = detail
        ? theme.fg("toolTitle", theme.bold("slop ")) + theme.fg("accent", detail)
        : theme.fg("toolTitle", theme.bold("slop"));
      return new Text(text, 0, 0);
    },
    renderResult(result, { expanded, isPartial }, theme, _context) {
      return renderSlopResult(result, expanded, isPartial, theme);
    },
};

function reportBands(report: any): { vb: Band; eb: Band; cb: Band; w: Band } {
  const vb = band(report.verbosity, VERBOSITY_BANDS.goodMax, VERBOSITY_BANDS.badMin);
  const eb = band(report.erosion, EROSION_BANDS.goodMax, EROSION_BANDS.badMin);
  const cb = band(report.cog_erosion, EROSION_BANDS.goodMax, EROSION_BANDS.badMin);
  return { vb, eb, cb, w: worst(vb, eb, cb) };
}

function verdictHead(report: any, theme: any): string {
  const { vb, eb, cb, w } = reportBands(report);
  const paint = (b: Band, s: string) => bandColor(theme, b)(s);
  return paint(w, `SLOP ${w.toUpperCase()}`) +
    theme.fg("text", "  ") + paint(vb, `v ${report.verbosity.toFixed(3)}`) +
    theme.fg("text", " · ") + paint(eb, `e ${report.erosion.toFixed(3)}`) +
    theme.fg("text", " · ") + paint(cb, `cog ${report.cog_erosion.toFixed(3)}`) +
    theme.fg("dim", `  ${report.files_scanned} files · ${report.total_loc} SLOC`);
}

function erodedRows(report: any, theme: any): string {
  return (report.top_eroded as any[]).slice(0, 5).map((f: any) =>
    bandColor(theme, f.eroded ? "bad" : "good")(
      `  ${f.eroded ? "✖" : "·"} ${f.file} ${f.name}:${f.line} CC ${f.cc} mass ${f.mass}`)).join("\n");
}

function renderSlopResult(result: any, expanded: boolean, isPartial: boolean, theme: any): any {
  if (isPartial) return new Text(theme.fg("warning", "slop: measuring…"), 0, 0);
  const report = (result.details ?? {}) as any;
  if (result.isError || report.verbosity === undefined)
    return new Text(theme.fg("error", "slop failed"), 0, 0);
  const head = verdictHead(report, theme);
  if (!expanded) return new Text(head, 0, 0);
  const rows = erodedRows(report, theme);
  const counts = referenceCountLines(report).map((l) => paintReference(theme, l.status, `  ${l.text}`)).join("\n");
  return new Text(head + "\n" + theme.fg("dim",
    `  clones ${report.clone_loc} · rules ${report.ast_grep_flagged_loc} · wrappers ${report.structural_rule_findings}`) +
    (counts ? "\n" + counts : "") + (rows ? "\n" + rows : ""), 0, 0);
}

type CommandOpts = { mode?: "commit" | "files" | "path"; path?: string; files: string[];
  includeTests: boolean; commit?: string; topN: number; toFile?: string | true;
  coverage: string[]; coverageCommand?: string; coverageTimeout: number;
  mutate: boolean; testCommand?: string; timeoutFactor: number; maxWorkers: number; lines?: number[] };

const SUPPORTED_KINDS = "a commit hash in a git repository, a directory, or files";

export const DEFAULT_COVERAGE_TIMEOUT_S = 1800;

function takeValue(parts: string[], i: number): string | undefined {
  return parts[i + 1] && !parts[i + 1].startsWith("--") ? parts[i + 1] : undefined;
}

/** A commit hash: 7-40 hex characters. */
const isCommitHash = (tok: string) => /^[0-9a-f]{7,40}$/i.test(tok);

type ArgScan = { out: string[]; cur: string; quote: string; started: boolean };

/** Append the pending token and reset the scan state. */
function flushArg(s: ArgScan): number {
  if (!s.started) return 0;
  s.out.push(s.cur);
  s.cur = "";
  s.started = false;
  return 0;
}

/** Inside an open quote: close on the matching quote, else append. */
function quoteStep(s: ArgScan, c: string): number {
  if (c === s.quote) s.quote = "";
  else s.cur += c;
  return 0;
}

/** Consume one character; returns the extra characters consumed (a backslash
 *  escape eats the next character). */
function argScanStep(s: ArgScan, args: string, i: number): number {
  const c = args[i];
  if (c === "\\" && s.quote !== "'" && i + 1 < args.length) { s.cur += args[i + 1]; s.started = true; return 1; }
  if (s.quote) return quoteStep(s, c);
  if (c === '"' || c === "'") { s.quote = c; s.started = true; return 0; }
  if (/\s/.test(c)) return flushArg(s);
  s.cur += c; s.started = true;
  return 0;
}

/** Split /slop arguments on whitespace; '…' and "…" group a path with spaces.
 *  A backslash escapes the next character outside quotes and inside "…"; a
 *  single-quoted span is literal. */
export function splitArgs(args: string): string[] {
  const s: ArgScan = { out: [], cur: "", quote: "", started: false };
  for (let i = 0; i < args.length; ) i += 1 + argScanStep(s, args, i);
  if (s.started) s.out.push(s.cur);
  return s.out;
}

type TargetKind = "commit" | "dir" | "file";

/** Classify one bare argument: a commit hash, an existing dir = path scope,
 *  an existing file = files scope. Anything else names the supported targets. */
export function classifyTarget(tok: string, cwd: string): { kind: TargetKind; value: string } {
  requireTarget(tok, "target");
  const resolved = resolve(cwd, expandHome(tok));
  if (existsSync(resolved))
    return { kind: statSync(resolved).isDirectory() ? "dir" : "file", value: resolved };
  if (isCommitHash(tok)) return { kind: "commit", value: tok };
  throw new Error(`don't know what '${tok}' is: not a commit hash or an existing path (slop measures ${SUPPORTED_KINDS})`);
}

/** Map bare arguments onto a scope. Mixed kinds are rejected loudly. */
export function applyTargets(o: CommandOpts, tokens: string[], cwd: string): void {
  if (!tokens.length) return;
  const classified = tokens.map((t) => classifyTarget(t, cwd));
  const kinds = new Set(classified.map((c) => c.kind));
  if (kinds.size > 1)
    throw new Error(`mixed argument kinds: ${tokens.join(" ")} (pass one commit, one directory, or a list of files)`);
  const kind = classified[0].kind;
  if (kind === "commit") {
    if (classified.length > 1) throw new Error("pass a single commit hash");
    o.mode = "commit"; o.commit = classified[0].value;
    return;
  }
  if (kind === "dir") {
    if (classified.length > 1) throw new Error("pass a single directory");
    o.mode = "path"; o.path = classified[0].value;
    return;
  }
  o.mode = "files"; o.files.push(...classified.map((c) => c.value));
}

type FlagHandler = (o: CommandOpts, parts: string[], i: number) => number;
const FLAG_HANDLERS: Record<string, FlagHandler> = {
  "--include-tests": (o) => { o.includeTests = true; return -1; },
  "--top-n": (o, parts, i) => {
    const v = takeValue(parts, i);
    const n = Number(v);
    if (!v || !Number.isInteger(n) || n < 1) throw new Error(`--top-n needs a positive integer (got ${v ?? "nothing"})`);
    o.topN = n;
    return i + 1;
  },
  // The next token is the report path only if it names a markdown file, so a
  // target after the flag (`--to-file 1b6c9b14`) is never swallowed as the path.
  "--to-file": (o, parts, i) => {
    const v = takeValue(parts, i);
    if (v && /\.md$/i.test(v)) { o.toFile = v; return i + 1; }
    o.toFile = true;
    return -1;
  },
  // Repeatable; any value is a valid path, so a bare --coverage swallows the next
  // token (order-dependent by design).
  "--coverage": (o, parts, i) => {
    const v = takeValue(parts, i);
    if (!v) throw new Error(`--coverage needs a file path (got nothing)`);
    o.coverage.push(v);
    return i + 1;
  },
  // Like --coverage, a bare --coverage-command swallows the next token (any
  // value is a valid command; SLOP_COVERAGE_OUT carries the output path).
  "--coverage-command": (o, parts, i) => {
    const v = takeValue(parts, i);
    if (!v) throw new Error(`--coverage-command needs a command (got nothing)`);
    o.coverageCommand = v;
    return i + 1;
  },
  "--coverage-timeout": (o, parts, i) => {
    const v = takeValue(parts, i);
    const n = Number(v);
    if (!v || !Number.isInteger(n) || n < 1) throw new Error(`--coverage-timeout needs a positive integer (got ${v ?? "nothing"})`);
    o.coverageTimeout = n;
    return i + 1;
  },
  "--mutate": (o) => { o.mutate = true; return -1; },
  // Like --coverage, a bare --test-command swallows the next token (any value
  // is a valid command).
  "--test-command": (o, parts, i) => {
    const v = takeValue(parts, i);
    if (!v) throw new Error(`--test-command needs a command (got nothing)`);
    o.testCommand = v;
    return i + 1;
  },
  "--mutate-timeout-factor": (o, parts, i) => {
    const v = takeValue(parts, i);
    const n = Number(v);
    if (!v || !Number.isInteger(n) || n < 1) throw new Error(`--mutate-timeout-factor needs a positive integer (got ${v ?? "nothing"})`);
    o.timeoutFactor = n;
    return i + 1;
  },
  "--mutate-max-workers": (o, parts, i) => {
    const v = takeValue(parts, i);
    const n = Number(v);
    if (!v || !Number.isInteger(n) || n < 1) throw new Error(`--mutate-max-workers needs a positive integer (got ${v ?? "nothing"})`);
    o.maxWorkers = n;
    return i + 1;
  },
  "--mutate-lines": (o, parts, i) => {
    const v = takeValue(parts, i);
    const ns = (v ?? "").split(",").map(Number);
    if (!v || !ns.every((n) => Number.isInteger(n) && n > 0))
      throw new Error(`--mutate-lines needs a comma list of positive integers (got ${v ?? "nothing"})`);
    o.lines = ns;
    return i + 1;
  },
}

export function parseCommandArgs(args: string | undefined, cwd: string = process.cwd()): CommandOpts {
  const parts = splitArgs(args ?? "");
  const o: CommandOpts = { mode: undefined, files: [], includeTests: false,
    topN: DEFAULT_TOP_N, commit: undefined, coverage: [],
    coverageCommand: undefined, coverageTimeout: DEFAULT_COVERAGE_TIMEOUT_S,
    mutate: false, testCommand: undefined, timeoutFactor: 10, maxWorkers: 1, lines: undefined };
  const positionals: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const handler = FLAG_HANDLERS[parts[i]];
    if (handler) {
      const next = handler(o, parts, i);
      if (next >= 0) i = next;
      continue;
    }
    if (parts[i].startsWith("--")) throw new Error(`unknown option ${parts[i]} (see /slop with no args for usage)`);
    positionals.push(parts[i]);
  }
  // Bare args are auto-classified (commit / dir / files).
  applyTargets(o, positionals, cwd);
  return o;
}


export const USAGE = [
  "/slop measures one target:",
  "  /slop 1b6c9b14                 a commit (the files it changed, in a git repository)",
  "  /slop path/to/dir              a directory",
  "  /slop a.py b.ts                specific files (quote paths with spaces)",
  "Flags: --include-tests  --top-n N  --to-file [report.md]  --coverage FILE (repeatable)  --coverage-command CMD  --coverage-timeout SECONDS (default 1800)",
  "Mutation (opt-in): --mutate --test-command CMD [--mutate-timeout-factor N] [--mutate-max-workers N] [--mutate-lines n,n]",
].join("\n");

const hasTarget = (o: CommandOpts) => Boolean(o.mode);

const TARGET_PICKS: { label: string; hint: string; prefix: string }[] = [
  { label: "A commit", hint: "a commit hash", prefix: "" },
  { label: "A directory", hint: "path/to/dir", prefix: "" },
  { label: "Files", hint: "a.py b.ts", prefix: "" },
];

/** Bare /slop: show the usage, then (with a UI) ask what to measure. Returns
 *  the target arguments, or undefined when there is nothing to measure. */
async function askTarget(ctx: any): Promise<string | undefined> {
  emit(ctx, USAGE, "info");
  if (ctx.hasUI === false || typeof ctx.ui?.select !== "function") return undefined;
  const choice = await ctx.ui.select("What should slop measure?", TARGET_PICKS.map((p) => p.label));
  const pick = TARGET_PICKS.find((p) => p.label === choice);
  if (!pick) return undefined;
  const value = String((await ctx.ui.input(pick.label, pick.hint)) ?? "").trim();
  if (!value) return undefined;
  return pick.prefix + targetArg(pick.label, value);
}

/** The target argument a picked label yields: a spaced directory is quoted
 *  unless the user already wrapped it in matching quotes. */
export function targetArg(label: string, value: string): string {
  return label === "A directory" && !/^(["']).*\1$/.test(value) ? quotePath(value) : value;
}

/** Parse, keeping usage errors in our own voice instead of pi's "Extension error". */
function parseOrReport(args: string, ctx: any): CommandOpts | undefined {
  try { return parseCommandArgs(args, ctx.cwd); }
  catch (e) { emit(ctx, `slop: ${e instanceof Error ? e.message : String(e)}`, "error"); return undefined; }
}

const slopCommand: any = {
    description: "Measure slop: /slop commit | path | file... [--include-tests] [--top-n 5] [--to-file [report.md]] [--coverage FILE] [--coverage-command CMD] [--coverage-timeout SECONDS] [--mutate --test-command CMD]  (no args: shows usage and asks what to measure)",
    async handler(args: any, ctx: any) {
      let opts = parseOrReport(String(args ?? ""), ctx);
      if (opts && !hasTarget(opts)) {
        const target = await askTarget(ctx);
        opts = target ? parseOrReport(`${target} ${args ?? ""}`, ctx) : undefined;
      }
      if (opts) await runSlopCommand(opts, ctx);
    },
};

export default function (pi: ExtensionAPI) {
  pi.registerTool(measureSlopTool);
  pi.registerCommand("slop", slopCommand);
}

function widgetSetter(ctx: any): (lines: string[]) => void {
  return (lines: string[]) => { try { ctx.ui.setWidget("slop", lines); } catch {} };
}

function toolProgress(ctx: any, signal: AbortSignal | undefined, onUpdate: any): Progress & { signal?: AbortSignal } {
  const widget = widgetSetter(ctx);
  return {
    signal: signal ?? undefined,
    stage: (name, done, total) => {
      const line = `slop ${done}/${total} · ${name}`;
      widget([line]);
      onUpdate?.({ content: [{ type: "text" as const, text: line }] });
    },
    checkCancelled: () => { if (signal?.aborted) throw new Error("slop cancelled"); },
  };
}

function failureResult(e: unknown): { content: { type: "text"; text: string }[]; details: {}; isError: boolean } {
  return { content: [{ type: "text" as const, text: `slop measurement failed: ${String(e)}` }],
    details: {}, isError: true };
}

/** Build measure() options from tool params. One scope source per call
 *  (target, path, files, or commit): two are an error, never one
 *  silently dropped. */
const TOOL_PARAMS = new Set(["target", "path", "files", "commit", "mode", "includeTests", "topN", "toFile", "coverage", "coverageCommand", "coverageTimeout", "mutate", "testCommand", "timeoutFactor", "maxWorkers", "lines"]);

function checkToolKeys(params: any): void {
  for (const key of Object.keys(params ?? {}))
    if (!TOOL_PARAMS.has(key)) throw new Error(`unsupported parameter "${key}": slop measures ${SUPPORTED_KINDS}`);
}

/** Reject empty scope values before any of them is read as a target. */
function checkScopeValues(params: any): void {
  for (const key of ["target", "path", "commit"])
    if (params[key] !== undefined) requireTarget(params[key], key);
  if (Array.isArray(params.files)) for (const f of params.files) requireTarget(f, "file path");
}

function checkPositiveInt(params: any, key: string): void {
  const v = params[key];
  if (v !== undefined && !(Number.isInteger(v) && v > 0))
    throw new Error(`${key} must be a positive integer (got ${v})`);
}

function checkLines(params: any): void {
  if (params.lines !== undefined && !(Array.isArray(params.lines) && params.lines.every((n: any) => Number.isInteger(n) && n > 0)))
    throw new Error(`lines must list positive integers (got ${JSON.stringify(params.lines)})`);
}

export function toolScope(params: any, cwd: string): any {
  checkToolKeys(params);
  checkScopeValues(params);
  checkPositiveInt(params, "topN");
  checkPositiveInt(params, "timeoutFactor");
  checkPositiveInt(params, "maxWorkers");
  checkLines(params);
  checkPositiveInt(params, "coverageTimeout");
  const sources = Object.entries({ target: params.target, path: params.path,
    files: params.files?.length ? params.files : undefined, commit: params.commit })
    .filter(([, v]) => v !== undefined).map(([k]) => k);
  if (sources.length > 1) throw new Error(`conflicting scope parameters: ${sources.join(", ")} (pass one)`);
  const scope = sources[0] === "target" ? targetScope(String(params.target), params.mode, cwd) : sourceScope(params, sources[0]);
  return { cwd, includeTests: params.includeTests, topN: params.topN, coverage: params.coverage,
    coverageCommand: params.coverageCommand, coverageTimeout: params.coverageTimeout,
    mutate: params.mutate, testCommand: params.testCommand, timeoutFactor: params.timeoutFactor,
    maxWorkers: params.maxWorkers, lines: params.lines, ...scope };
}

/** `target` read as `mode` says, or auto-classified. */
function targetScope(target: string, mode: string | undefined, cwd: string): any {
  requireTarget(target, "target");
  if (mode === "path") return { mode: "path", path: target };
  if (mode === "files") return { mode: "files", files: [target] };
  if (mode === "commit") return { mode: "commit", commit: target };
  if (mode !== undefined) throw new Error(`mode ${mode} is not supported (slop measures ${SUPPORTED_KINDS})`);
  const t = classifyTarget(target, cwd);
  if (t.kind === "commit") return { mode: "commit", commit: t.value };
  if (t.kind === "dir") return { mode: "path", path: t.value };
  return { mode: "files", files: [t.value] };
}

const SOURCE_MODE: Record<string, string> = { path: "path", files: "files", commit: "commit" };

/** An explicit scope parameter; `mode` must agree. */
function sourceScope(params: any, source: string | undefined): any {
  if (!source) throw new Error(NO_TARGET);
  const kind = SOURCE_MODE[source];
  if (params.mode && params.mode !== kind)
    throw new Error(`mode ${params.mode} does not match ${source} (mode ${kind})`);
  if (source === "path") return { mode: "path", path: requireTarget(params.path, "path") };
  if (source === "files") return { mode: "files", files: (params.files ?? []).map((f: any) => requireTarget(f, "file path")) };
  if (source === "commit") return { mode: "commit", commit: requireTarget(params.commit, "commit") };
  return {};
}

async function runToolCall(params: any, ctx: any, signal: AbortSignal | undefined, onUpdate: any): Promise<any> {
  const widget = widgetSetter(ctx);
  const prog = toolProgress(ctx, signal, onUpdate);
  try {
    widget(["slop 0/5 · starting"]);
    const { report } = await measure(toolScope(params, ctx.cwd), prog);
    widget([verdictLineColored(report, (ctx.ui as any)?.theme)]); // persistent verdict above the input box
    const { lines, report_path, json_path, json_error } = await deliverReport(report, ctx.cwd, params);
    const text = [verdictLine(report), ...lines, detailBlock(report, ctx.cwd), referenceBlock(report, json_path),
      ...coverageTextLines(report),
      jsonLine(json_path, json_error), ...(json_path ? [jsonHint(json_path)] : [])].join("\n");
    return { content: [{ type: "text" as const, text }], details: { ...report, report_path, json_path } };
  } catch (e) {
    widget(["slop failed"]);
    return failureResult(e);
  }
}

function commandLevel(report: any): "info" | "warning" {
  const vb = band(report.verbosity, VERBOSITY_BANDS.goodMax, VERBOSITY_BANDS.badMin);
  const eb = band(report.erosion, EROSION_BANDS.goodMax, EROSION_BANDS.badMin);
  const cb = band(report.cog_erosion, EROSION_BANDS.goodMax, EROSION_BANDS.badMin);
  // A bad verdict is a measurement, not a failure: never "error".
  return worst(vb, eb, cb) === "good" ? "info" : "warning";
}

/** Print/JSON mode has no UI: notify/setWidget are no-ops there, so fall back
 *  to stdout or the command output would vanish entirely. */
function emit(ctx: any, text: string, level: "info" | "warning" | "error"): void {
  if (ctx.hasUI !== false) {
    ctx.ui.notify(text, level);
    return;
  }
  if (level === "error") console.error(text);
  else console.log(text);
}

async function runSlopCommand(o: CommandOpts, ctx: any): Promise<void> {
  const widget = widgetSetter(ctx);
  const prog: Progress & { signal?: AbortSignal } = {
    signal: ctx.signal ?? undefined,
    stage: (name, done, _total) => { widget([`slop ${done}/5 · ${name}`]); },
    checkCancelled: () => { if (ctx.signal?.aborted) throw new Error("slop cancelled"); },
  };
  try {
    widget(["slop 0/5 · starting"]);
    // The /slop command asks before running coverage (ui.confirm).
    // Without a UI there is no dialog and the run proceeds.
    const confirm = (ctx.hasUI === false || typeof ctx.ui?.confirm !== "function") ? undefined
      : async (cmd: string): Promise<boolean> => {
          try { return !!(await ctx.ui.confirm("Run coverage?", cmd)); } catch { return false; }
        };
    const { report } = await measure({ cwd: ctx.cwd, mode: o.mode as "commit" | "files" | "path", path: o.path,
      files: o.files.length ? o.files : undefined, commit: o.commit,
      includeTests: o.includeTests, topN: o.topN, coverage: o.coverage,
      coverageCommand: o.coverageCommand, coverageTimeout: o.coverageTimeout,
      mutate: o.mutate, testCommand: o.testCommand, timeoutFactor: o.timeoutFactor, maxWorkers: o.maxWorkers, lines: o.lines }, prog, confirm);
    const { lines, json_path, json_error } = await deliverReport(report, ctx.cwd, o);
    const line = verdictLineColored(report, (ctx.ui as any)?.theme);
    widget([line]); // persistent verdict above the input box
    emit(ctx, [line, ...lines, detailBlock(report, ctx.cwd), referenceBlockColored(report, (ctx.ui as any)?.theme, json_path),
      ...coverageTextLines(report), jsonLine(json_path, json_error)].join("\n"), commandLevel(report));
  } catch (e) {
    widget(["slop failed"]);
    emit(ctx, `slop failed: ${String(e)}`, "error");
  }
}
