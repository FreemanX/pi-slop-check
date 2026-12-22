# pi-slop-check

Measures how redundant (**verbosity**) and how complexity-concentrated
(**erosion**) code is, for a commit, files, or a directory. It shows where
code quality degrades under iterative edits, using SlopCodeBench metrics and
a port of its reference checker scb-check. Supports Python, TypeScript/TSX,
JavaScript/JSX, C/C++ and Rust.

## What it does

`pi-slop-check` checks how redundant and how complexity-concentrated code is, so
you can see where quality degrades under iterative edits. It measures a
commit, files, or a directory and gives you:

- **Verdict scores.** Verbosity, erosion and cognitive erosion, each with
  its own good/watch/bad band; the verdict is the worst band.
- **Reference lines** next to the verdict scores. They never change the
  verdict: CRAP per function (needs coverage), near-duplicate function pairs
  (always on, Python) and opt-in mutation testing. See
  [Reference lines](#reference-lines).
- **Coverage.** `--coverage FILE` reads LCOV coverage,
  `--coverage-command CMD` runs a command that writes an LCOV file, and the
  agent tool takes `coverageCommand` and `coverageTimeout`, so the agent
  decides when a test run is worth it. See [Coverage](#coverage).
- **The full report is saved to a JSON file** under the temp directory. The
  tool text is a short summary plus the path of that file, and you read only
  the parts you need. See
  [Where the full report goes](#where-the-full-report-goes).

The measurement is static and mechanical. Treat it as a reference, not a
target: bad code usually scores badly, but a good score does not mean good
design.

Humans run `/slop`; agents call the `measure_slop` tool (by default when
the user asks, or once after finishing a piece of work).

## Install

```
pi install git:github.com/FreemanX/pi-slop-check
```

No `npm install` is needed: the analyzer ships as a self-contained bundle.

## Usage

A real Pi session (only the pi-slop-check extension installed) calling `measure_slop` on a small `demo.py`:

![Real Pi TUI capture: measure_slop on demo.py shows the slop tool header, SLOP BAD verdict, verbosity 0.222, erosion 0.000 and cog 0.000, the flagged pass-through wrapper, top eroded functions and the full JSON report path](docs/screenshot.png)

### `/slop` command

```
/slop                             # shows usage and asks what to measure
/slop 1b6c9b14                    # any commit hash
/slop path/to/dir                 # recursive directory scan
/slop a.py b.ts                   # specific files
```

The argument is auto-classified (commit / directory / files).

| Flag | Meaning |
|---|---|
| `--include-tests` | measure test/spec files too (skipped by default) |
| `--top-n N` | how many top files/functions to report (default 5) |
| `--to-file [report.md]` | also write the markdown report; default `$HOME/slop-reports/slop-<scope>-<timestamp>.md`. The next argument is taken as the report path only if it ends in `.md`, so `--to-file 1b6c9b14` measures that commit |
| `--coverage FILE` | coverage file for the CRAP reference line (LCOV); repeatable, merged; Python files only (see [Reference lines](#reference-lines)) |
| `--coverage-command CMD` | custom coverage command via `sh -c` with `SLOP_COVERAGE_OUT` set to the output path; the command must write an LCOV file there |
| `--coverage-timeout SECONDS` | seconds allowed for a coverage run (default 1800) |
| `--mutate` | run mutation testing too (opt-in; needs `--test-command`; files and directory scopes only) |
| `--test-command CMD` | test command run in the overlay copy per mutant, e.g. `python3 check.py` |
| `--mutate-timeout-factor N` | per-mutant timeout is max(2s, baseline x N) (default 10) |
| `--mutate-max-workers N` | mutant chains in parallel, each in its own overlay copy (default 1: sequential is deterministic and cheap) |
| `--mutate-lines n,n` | restrict mutation sites to these 1-based line numbers |

Test files and generated files are skipped by default; files you name
explicitly are always measured.

With `--mutate`, the test command runs in the overlay copy with
`PYTHONSAFEPATH=1` and `PYTHONPATH=<overlay>` set, so a script reached
through a symlink still imports the mutated file. Running a Python script
directly (`python3 check.py`) relies on `PYTHONSAFEPATH=1`, which needs
Python 3.11+; on Python 3.9-3.10 use `python3 -c "import check"` (or
`python3 -m pytest` / `python3 -m unittest`) so the overlay directory
takes precedence on `sys.path`.

Every argument is a documented flag, that flag's value, or the target, and
flag order does not matter. Unknown flags and mixed target kinds fail with
a message rather than measuring the wrong thing. Paths accept `~`; quote a
path with spaces (`/slop "my dir"`).

### `measure_slop` tool

The agent-facing `measure_slop` tool takes the same scope as `target`, or
one of `path` / `files` / `commit`; two scope parameters in one call are an
error. Flags mirror as camelCase params: `includeTests`, `topN`, `toFile`,
`coverage` (string array), `coverageCommand`, `coverageTimeout`, `mutate`,
`testCommand`, `timeoutFactor`, `maxWorkers`, `lines` (number array).

### Sample output

The text block below is the `/slop` output for two small files:

```
SLOP BAD [god.py +1 more] — verbosity 0.350 (bad) · erosion 0.794 (bad) · cog 0.794 (bad) · 2 files, 40 SLOC, 1/3 high-CC
clones 14 SLOC · rules 0 SLOC · wrappers 0 · mass 77.06 (high 61.19)
Top 5 slop files:
  · clones.py  v 1 · e 0 · 14/14 flagged · 0 high-CC
      why: verbosity 1 (bad): 14 of 14 SLOC sit in duplicated blocks repeated inside this file
      why: erosion 0 (good): no function over CC 10 (max CC 3) — duplication, not complexity
      fix: collapse the repeated blocks in this file into one helper
  ✖ god.py  v 0 · e 1 · 0/26 flagged · 1 high-CC
      why: erosion 1 (bad): 1 function(s) over CC 10; `process`:1 alone is CC 12 (100% of this file's mass)
      fix: split `process` (line 1, CC 12, cog 16) into focused helpers
Top 5 eroded functions:
  ✖ god.py process:1 CC 12 cog 16 SLOC 26 mass 61.19
  · clones.py handle_a:1 CC 3 cog 4 SLOC 7 mass 7.94
  · clones.py handle_b:9 CC 3 cog 4 SLOC 7 mass 7.94
reference: crap na (no coverage file: pass --coverage FILE (LCOV), or --coverage-command CMD to run a command that writes an LCOV file; 3 of 3 functions have CC >= 3, the only ones that can exceed CRAP 10 at any coverage)
reference: dup 1 above of 3
reference: mut na (mutation not requested: pass --mutate --test-command CMD (one test run per mutant))
  · clones.py handle_a:1-7 <> clones.py handle_b:9-15 similarity 1 (ref 0.8)
      why: jaccard = |A n B| / |A u B| = 1 over the subtree-print sets of the two functions (normalized trees of 54/54 nodes); minima 4 lines/20 nodes, reference line 0.8
      consider: the shared shape of `handle_a` and `handle_b` could live in one helper; deliberate duplication for clarity may be fine.
json: /tmp/pi-slop-501/slop-god-py-1-more-2026-01-02_03-04-05-12345.json
```

(The `json:` path varies per run; the timestamp and pid live in the
name.)

- **First line**: the verdict (the worst band) and each metric with its own
  band; in the TUI each metric is colored green (good), orange (watch) or red
  (bad).
- **Second line**: what makes up verbosity (SLOC in clones, SLOC hit by slop
  rules, pass-through wrappers) and the complexity mass (CC·√SLOC) with its
  share in functions over CC 10.
- **Top slop files**: each file's scores, **why** it scored that way, and a
  **fix** taken from the finding (the rule's own message for slop-rule hits).
- **Top eroded functions**: the functions carrying the most complexity mass.
- **Reference lines** (see below): one counts line per evaluator plus the
  top-N candidate rows, each with its evidence (`why:`) and suggestion
  (`consider:`), then the `json:` line with the full report's path.

With `--to-file` the same results go to a self-contained markdown report
that also explains every term and how each score is computed. The
agent-facing tool takes `toFile` the same way.

## Requirements

- `node`: 16+ for the standalone tree-sitter analyzer bundle. Pi itself
  (`@earendil-works/pi-coding-agent`) needs `Node 22.19+`, and the
  `SLOP_OFFLINE=1` tests need `Node 22.18+`.
- **macOS / Linux (POSIX)**: `pi-slop-check` uses POSIX `PATH`, `sh -c`,
  process-group signaling, and `0700`/`0600` permissions; native Windows
  is not supported.
- Python: `python3` 3.9 or newer. A file with syntax newer than that Python
  - `match`: 3.10, `except*`: 3.11 - is reported as a per-file syntax error.
  With no `python3` on PATH, Python files are rejected with one message;
  scopes with no Python files still work.
- `git` for commit-hash targets in a git repository.
- `ast-grep` for the Python slop rules: an installed binary (macOS `brew install ast-grep`;
  Linux `npm install -g @ast-grep/cli`) is used directly; else `npx` fetches `@ast-grep/cli`
  on each run (needs network).
  With neither, the Python rule hits are empty, the report warns "ast-grep
  unavailable", and the rest of the measurement still runs.

## Configuration

There is no settings file: every run takes its options from the `/slop`
flags or the `measure_slop` tool parameters listed under [Usage](#usage).

- `SLOP_COVERAGE_OUT`: set by `pi-slop-check` for the `--coverage-command` /
  `coverageCommand` run; its value is the LCOV path the command must write.
- Reports: the JSON report goes to `$TMPDIR/pi-slop-<uid>/`; the optional
  markdown report defaults to `$HOME/slop-reports/` (see
  [Where the full report goes](#where-the-full-report-goes)).
- Development/test overrides used by `tests/run-all.sh`: `SLOP_OFFLINE=1`
  (no npm, loads `extensions/pi-slop-check/index.ts` directly, node >= 22.18),
  `SLOP_BUNDLE=<file>` (skip builds, use that bundle), and
  `SLOP_ANALYZER_DIR` (directory holding the analyzer files).

## Design

![Architecture](docs/architecture.svg)

### How it works

- **No implicit scope**: `/slop` measures only an explicit target. Bare
  `/slop` shows the usage and, in the TUI, asks what to measure (a commit,
  a directory, or files); in print mode it only shows the usage. A tool
  call without a target is an error. Nothing falls back to the working
  copy or the current directory.
- **Commit review**: the files changed by the commit are staged to temp
  (`git diff-tree` against the first parent, `git show` for post-image
  content), and your working copy is never touched.
- **Directory scans** skip dependency, VCS, virtualenv and build-output
  directories by default (`.git`, `node_modules`, `site-packages`, venvs,
  `__pycache__`, `dist`, `build`, `target/`, `.next`, `.nuxt`, `.cache`,
  tool caches); they stop after 5000 files with a "scope too broad" error,
  and stay inside the scan root (symlinks escaping it are skipped, cycles
  are safe).
- **Generated code** is skipped by default in every scope (see deviation 7).
- **Temp hygiene**: staged files live under `$TMPDIR/pi-slop-*-<pid>-…` (the OS temp dir, by realpath); each run
  sweeps entries whose owning pid is dead and never touches live sessions.

### Language support

| Language | Extensions | Analyzer | Complexity + clones | Slop rules + wrappers |
|---|---|---|---|---|
| Python | `.py`, `.pyw` | `analyze.py` (stdlib `ast` + `tokenize`) | ✅ | ✅ (Python-only upstream) |
| TypeScript | `.ts`, `.tsx` | `analyze_generic.mjs` (tree-sitter) | ✅ | — |
| JavaScript | `.js`, `.jsx`, `.mjs`, `.cjs` | `analyze_generic.mjs` (tree-sitter) | ✅ | — |
| C++ | `.cpp`, `.cc`, `.cxx`, `.c++`, `.hpp`, `.hh`, `.hxx`, `.h` | `analyze_generic.mjs` (tree-sitter) | ✅ | — |
| C | `.c` | `analyze_generic.mjs` (tree-sitter, C++ table) | ✅ | — |
| Rust | `.rs` | `analyze_generic.mjs` (tree-sitter) | ✅ | — |
| Zig, Haskell | — | not supported | — | — |

All non-Python languages share one generic walker (a port of upstream's
`generic.py`) driven by per-language tables (`cpp.py`, `rust.py`,
`typescript.py`, `javascript.py`):

- **CC** = 1 + branches (`if`, `switch`/`match`, ternary, `catch`) + loops +
  each `&&`/`||`. `case`/`match` arms and `??` add nothing.
- **Cognitive** = each branch/loop costs 1 + its nesting depth; each
  `&&`/`||` and `break`/`continue` costs 1.
- **SLOC** = lines with non-comment text that is not punctuation-only
  (`}`, `});`, `)` lines are not code).
- **Functions**: lambdas and closures are not separate functions. An unnamed
  JS/TS function takes the name of its nearest enclosing declaration
  (`const pick = xs.filter((v) => …)` reports `pick`); otherwise it is not
  reported. Either way its complexity counts toward the enclosing function.
- **Clones**: blocks with ≥ 2 statements, normalized structurally
  (identifiers renamed, literal kinds kept distinct), ≥ 2 instances.

Grammars are vendored as prebuilt WASM in `resources/grammars/` at upstream's
pinned versions (see `VERSIONS`), loaded through `web-tree-sitter`; no native
build is needed. `.h` is parsed as C++. CamelCase test files
(`BufferTest.cpp`) count as tests.

`.tsx` and `.jsx` go beyond upstream's suffix table (deviation 8): `.tsx`
uses tree-sitter's `tsx` grammar with the TypeScript table, `.jsx` the
JavaScript grammar (which includes JSX). JSX adds no branches of its own:
`{cond && <X/>}` counts its `&&` and `{a ? <X/> : <Y/>}` its ternary, as
anywhere else; closing-tag lines are code.

Upstream counts a function's whole subtree, nested functions included, so a
component's inline handlers (`const onX = useCallback(() => …)`) are reported
on their own *and* add to the component. Big React components score high for
this reason; we keep the upstream rule for consistency.

### Scores (port of `scb-check/reporting/score.py`)

Verbosity is the share of lines that are AST-Grep flagged, structural
duplicates, or trivial wrappers; erosion is the share of
cyclomatic-complexity mass in high-complexity functions; cognitive
erosion is the same with cognitive complexity.

- `total_loc`: SLOC summed over measured files
- `verbosity = |clone SLOC ∪ slop-rule SLOC ∪ wrapper SLOC| / total_loc`
- `erosion = Σ CC·√SLOC over functions with CC > 10 / Σ CC·√SLOC over all`
- `cog_erosion`: the same with cognitive complexity

| Score | Good | Watch | Bad |
|---|---|---|---|
| verbosity | < 0.05 | 0.05–0.15 | ≥ 0.15 |
| erosion | < 0.30 | 0.30–0.60 | ≥ 0.60 |
| cog_erosion | < 0.30 | 0.30–0.60 | ≥ 0.60 |

Bands come from the paper (agent code is 2.3× more verbose and 2.0× more
eroded than 473 human repos) and scb-check's "good code" guide. The verdict
(`SLOP GOOD/WATCH/BAD`) is the worst band.

### Reference lines

Scores say how a scope measures as a whole. Reference lines read individual
functions and function pairs against fixed numbers: CRAP 10 per function,
near-duplicate similarity 0.8, and no surviving or uncovered mutants. They
are a mechanical reference without development context: the numbers are
deterministic, but interpretation is the agent's judgment. There are no
gates here and no pass/fail; a candidate above a line is a prompt for a
look, not a defect. When the agent leaves a candidate alone it should say
why in its own report.

Three evaluators, each with its own line in every report:

- **crap** needs coverage (repeatable `--coverage FILE`, merged): CRAP =
  CC^2 * (1-coverage)^3 + CC per Python function, from `pi-slop-check`'s own CC
  and covered / listed executable lines in the span: a multi-line
  statement lists once, on its first line, so continuation lines never
  count as uncovered. LCOV uses DA records (or the BRDA-taken share
  when the span holds branch records). A span with no listed
  line is not checked; a file absent from the report counts 0.0.
  Exactly 10.0 reads above. Without coverage the line reads na with
  how to get it (see [Coverage](#coverage)).
- **dup** needs no flag: every pair of Python functions (depth-0 units,
  methods kept) whose normalized subtree-print sets score Jaccard 0.8 or
  higher, over units of at least 4 lines and 20 nodes. At most 2000 pairs
  are reported (`truncated` says so).
- **mut** needs `--mutate --test-command CMD` (opt-in only, files or
  directory scope): each one-token mutant runs the test command in a temp
  overlay copy of the project (symlinks plus one private copy per mutated
  file; the real tree is never written). Killed = the command failed or
  timed out; survived = it still passed; uncovered = the listed line that
  starts the site's statement is not hit in the coverage report, so it
  never runs (a site on a continuation line takes its statement's
  state). The baseline runs once in the overlay; a failing baseline
  is a visible na, never a silent skip.
  Per-mutant timeout is max(2s, baseline x `--mutate-timeout-factor`,
  default 10); `--mutate-max-workers` (default 1) runs chains side by
  side, each in its own overlay; `--mutate-lines n,n` keeps only sites on
  those lines. Commit scopes with `--mutate` are rejected.

The flags mirror as camelCase tool params: `coverage` (string array),
`coverageCommand`, `coverageTimeout`, `mutate`,
`testCommand`, `timeoutFactor`, `maxWorkers`, `lines` (number array).
`--mutate` without `--test-command` is a usage error, as is a bad
timeout factor, worker count, or line list (positive integers only),
and so is a bad coverage timeout.

#### The `reference` block (stable JSON in tool details and the JSON file)

`report.reference` always carries five keys: `lines`, `candidates`,
`mut_forms`, `survivors`, `remeasure`. `details.reference` is never
truncated; text and markdown show the top N (`--top-n`).

- `lines[]`: one row per evaluator: `{id, name, reference, status,
  checked, above, na_reason?, not_checked_files?, not_checked?,
  not_checked_reason?, truncated?}`. `status`
  is `within`, `above`, or `na` with `na_reason`. `checked` counts what
  was read (functions with CRAP, dup units clearing the minima, mutation
  sites in scope); `above` counts what crossed the line (CRAP >= 10,
  pairs, surviving plus never-run sites). `not_checked` counts
  functions left out because the report lists no executable line in
  their span, with `not_checked_reason` saying so.
- `candidates[]`: one row per item above a line, ordered by file, start
  line, metric (UTF-16 code-unit order, the same on every machine):
  `{id, line, file, function, start, end, metric, value, reference,
  computed, suggestion, scope_note}`, with extras per kind:
  dup rows add `other_file/other_function/other_start/other_end`;
  surviving-mutant rows add `kind: "survived", col, original, mutant`;
  uncovered rows add `kind: "uncovered"`. `id` is stable
  (`CRAP-<file>-<func>-<start>`, `DUP-<fileA>-<startA>-<fileB>-<startB>`,
  `MUT-<file>-<line>-<op>` with `-<col>-` spliced in when one line holds
  the same operator twice, or `MUT-<file>-<start>-uncovered`). `computed`
  states the fixed rule that fired; `suggestion` is non-imperative and
  names when the shape may be intentional (deliberate duplication, glue
  or test-support code, equivalent mutants, intentionally untested code).
  `scope_note` says how the file entered the scope (`named file list`,
  `in directory ...`, `file touched by commit ...`).
- `remeasure`: the run repeated once for the whole block
  (`{tool: "measure_slop", params, command}`) with no expected outcome;
  candidates list it once.
- `mut_forms[]`: per-function roll-up `{file, function, line, killed,
  survived, uncovered, sites, score}`, where `score` is
  killed/(killed+survived), or null when nothing ran.
- `survivors[]`: every surviving site `{file, line, col, op, original,
  mutant, function}`.

Text shows one `reference: ...` counts line per evaluator plus the top-N
candidate rows (each followed by its evidence as `why:` and its suggestion
as `consider:`), then a `json:` line with the full report's path; the TUI
colors counts green (within), orange (above), dim (na), never red; the
markdown report carries the same lines table and candidates under
`## Reference lines`, with glossary, per-line criteria, and caveats.
A short sample (mutation run over one file):

```
reference: crap 0 above of 6
reference: dup 0 above of 4
reference: mut 5 above of 14
  · calc.py classify:2:11 0->1 survived
      why: mutant 0->1 at 2:11 survived `python3 check.py`
```

Read it as an agent the way the tool description says: the numbers are
deterministic but the call is yours. Duplication may be deliberate, glue
and test-support code may be simple on purpose, a surviving mutant may be
equivalent, uncovered code may be intentional; when a candidate stays, say
why in your own report, and re-run its `remeasure` call to see the new
numbers. Where this differs from the reference tools it reimplements, the
difference is listed under [Deviations from upstream](#deviations-from-upstream).

### Where the full report goes

The readable text is a summary: counts lines plus at most `--top-n`
candidate rows. The complete structured measurement is saved to a JSON
file on every run, for both the agent tool and `/slop`, and the text
names its path on the `json:` line (the tool also returns it as
`json_path` in details, with one hint line of query examples). Read only
the parts you need from the file; there is no need to feed the whole
thing to the agent.

- **Path**: `$TMPDIR/pi-slop-<uid>/slop-<scope>-<UTC timestamp>-<pid>.json` (per user: a shared /tmp on a multi-user host never blocks another user)
  (`$TMPDIR` is the OS temp dir). The name holds only
  `[A-Za-z0-9._-]`; the scope label is sanitized, the timestamp is UTC
  (`YYYY-MM-DD_HH-MM-SS`). If the file cannot be written the text says
  `json: not written (<reason>)` and the measurement still completes;
  the JSON is never dumped into the text.
- **Permissions**: the directory is created 0700 and the file is 0600,
  written atomically (temp file + rename, opened exclusively so a
  planted file or symlink makes the write fail). An existing directory
  is used only if it is a real directory, owned by the current user,
  with no group/other permission bits; otherwise the text says
  `json: not written (<reason>)`.
- **Sweep**: each run deletes files in that directory matching
  `slop-*.json` and the coverage files (`cov-*.lcov`, `.lcov.log`)
  older than 7 days. Only that directory and those patterns are ever
  touched.
- **Content**: the complete `report` object plus complete untruncated
  arrays: `files[]` (every measured file: file, sloc, flagged_loc,
  verbosity, erosion, mass, high_cc_functions, verdict), `functions[]`
  (every measured function: file, name, qualified, kind, start, end,
  sloc, cc, cog, mass, coverage or null, crap or null, ordered by file,
  start, name), and the whole `reference` block (`lines`, `candidates`,
  `mut_forms`, `survivors`, `remeasure`). The content is deterministic
  bytes for the same input (the timestamp and pid live in the file name,
  never in the content).
- **Queries**: any JSON tooling works. The two examples from the hint
  line, against a path `P`:

```
jq -r '.reference.candidates[].id' P
python3 -c "import json;print([c['id'] for c in json.load(open('P'))['reference']['candidates']])"
```

Other useful roots: `reference.lines[]`, `functions[]` (e.g.
`jq '.functions[] | select(.cc > 10) | .qualified' P`), `files[]`.

`--top-n` controls how many rows the text (and the markdown report,
`--to-file`) shows; it never truncates the JSON file or the tool details.
`--to-file` writes the human markdown report, a different artifact from
the machine JSON file.

### Coverage

CRAP coverage is the share of the executable lines the coverage report
lists inside a function, so multi-line statements do not read as
untested.

CRAP needs coverage: a file or a custom command. Nothing expensive runs
unless asked; the base measurement is static.

- **Format.** `--coverage FILE` accepts LCOV (`SF:`/`DA:`/`BRDA:`).
  A coverage `SF:` key matches a measured file when the measured
  absolute path ends with `/` + the whole key (or the two name the same
  file by exact/realpath/display-relative match). A key that carries a
  directory prefix (`pkg/a/__init__.py`) therefore keeps same-basename
  files distinct (`pkg/a/__init__.py` vs `pkg/b/__init__.py`), while a
  bare-basename key (`__init__.py`) matches every measured file with that
  basename. Repeated `--coverage` files merge as LCOV does.
- **Custom command (`--coverage-command CMD`).** Run via `sh -c CMD`
  with env `SLOP_COVERAGE_OUT=<OUT path>`; the command must write an
  LCOV file there. OUT is `$TMPDIR/pi-slop-<uid>/cov-<scope>-<UTC>-<pid>.lcov`
  in the same hardened private directory as the JSON report; the log
  (stdout+stderr) sits next to it as `<OUT>.log`. Default timeout
  1800 s (`--coverage-timeout SECONDS`, positive integer only).
  Abort (Esc, the tool's AbortSignal) and timeout kill the whole
  process group: SIGTERM, then SIGKILL to the group after 3 s even
  when the direct child already exited (a member that ignores SIGTERM
  cannot survive); the run returns only when no group member is left.
  Every failure is a visible CRAP na reason with exit code or signal
  (`exited 3`, `killed by signal SIGKILL`), the log path, and the last
  5 log lines in the text; the measurement still completes: spawn
  error, non-zero exit or signal, timeout, exit 0 but no OUT file,
  OUT unreadable. Abort is the one exception: it kills the run and
  cancels the whole measurement (`slop cancelled`), as for every other
  `pi-slop-check` stage. In the `/slop` command, `pi-slop-check` shows the exact command and
  asks yes/no (`ui.confirm`); declined means no run, CRAP na with
  `coverage run declined`. The tool path has no dialog (the agent chose
  the parameter) but the result text shows the command that ran. With
  no UI (print mode) the explicit flag itself is the opt-in and no
  dialog is shown. The command may combine with `--coverage FILE`
  (merged).
- **Report.** The JSON report gains `coverage_run` ({mode: command,
  command, out, log, seconds, exit}) only on a successful run. A run
  that failed leaves `coverage_failure` instead ({reason, mode,
  command, out, log, seconds, exit, signal, last_lines}; `exit` is
  null and `signal` set when the process was killed), so the JSON
  tells a failed run from no run. A run whose output matches no
  measured file also sets `coverage_failure`. The report's `coverage`
  field still lists only explicit `--coverage` files. The na reasons
  stay `na`: crap na says why and how, with a hint counting the
  functions that can exceed CRAP 10 at any coverage (CC ≥ 3; CC 1
  maxes at 2, CC 2 at 6).

### Deviations from upstream

1. **Unreadable files (C/C++ mainly).** Upstream skips any file with a syntax
   error. Tree-sitter cannot see through macros, so that would drop a large
   share of C++ files, yet the median such file is 99.9% readable (one macro).
   We measure files that are at most 20% unreadable and skip the rest; the
   report lists skipped files with their unreadable share and counts the
   partly read ones under Warnings.
2. **Python** uses stdlib `ast` instead of tree-sitter: chained
   `a and b and c` counts `n-1`; `elif` counts as a nested `if` (same total);
   clone normalization is AST-based with the same grouping and SLOC projection.
3. **`trivial-wrapper`** is a simplified port: a single `return` forwarding a
   parameter to a scanned project function (or returning a parameter); skips
   dunder, decorated, literal and external callees. No full `ProjectIR`
   role analysis. Multi-line `def` signatures can be missed.
4. **Qualified names** in analyzer output are `ns::Class::fn` (C/C++/Rust)
   and `Class.method` (TS/JS) rather than upstream's `module.Class.fn`.
   Reports show bare names; no score effect.
5. **C** has no upstream adapter: C uses the C++ table.
6. **Suppression comments** added by the measured change are not honored (see
   below). Upstream honors all of them.
7. **Generated files are skipped** (upstream measures them): files whose first
   4 KB carry the generated tag (`@` + `generated`; `@partially-generated`
   files are still measured) or that live under `__generated__/`. Nobody
   edits them by hand, and they swamp the scores: one generated visitor
   (CC 363) made 82% of a directory's erosion. Skipped files are listed in
   the report; named files are always measured; a scope that is entirely
   generated is an error.
8. **`.tsx` / `.jsx` are measured** (upstream's suffix table stops at `.ts` /
   `.js`). The TS/JS tables apply unchanged. Grammar: `tree-sitter-tsx`
   0.23.2, from the same package as the TypeScript grammar.

The rest depart from the reference tools the [reference
lines](#reference-lines) reimplement (crapper, dryer, mutator; see
[Credits](#credits)), whose behavior was the
spec where no `pi-slop-check` rule already covered it:

9. **`pi-slop-check` CC is the single CC.** CRAP consumes `pi-slop-check`'s own complexity.
   Python counts `0` for a `match` statement itself and for each `case`
   arm, so a `match`-only function reads CC 1 and cog 0; C/C++/JS/TS/Rust
   add `+1` for the `switch`/`match` statement itself, and their `case`
   arms add nothing; `??` adds nothing anywhere. crapper counts one per
   arm. One measurement, one implementation: match arms are usually flat
   dispatch, and a second CC definition would let the two disagree about
   the same function.
10. **CRAP exactly 10.0 reads above** (the reference reads only strictly
    greater). A function sitting exactly on the line deserves the same
    look as one just over it.
11. **Coverage reads 0.0 when the file is missing from a provided report,
    na when no report is given.** A measured file no LCOV record matches
    counts as untested (0.0) once `--coverage` names a file; without the
    flag there is nothing to read against, so the line is na. The span
    denominator is the listed executable lines in `[start, end]`
    (see deviation 19); when any BRDA record lies in the span, the
    BRDA-taken share replaces the line share. An `SF:` key matches when
    the measured absolute path ends with `/` + the whole key (or the two
    name the same file by exact/realpath/display-relative match; see
    [Coverage](#coverage)); the longest key wins, and a tie between
    distinct keys matches nothing. A key carrying a directory prefix
    keeps same-basename files apart (`pkg/a/__init__.py` vs
    `pkg/b/__init__.py`), while a bare-basename key serves every measured
    file with that basename.
12. **Near-duplicates sit next to the exact-clone machinery.** They share
    its spans and plumbing but not its normalizer (identifier renaming +
    literal kinds for dup, callee/operator-kept markers for clones), so
    verbosity semantics are untouched. Only depth-0 function definitions
    are units (methods kept; nested functions fold into their outer
    function for dup only); pairs are capped at 2000 with a `truncated`
    flag; the minima (0.8 similarity, 4 lines, 20 nodes) are fixed with
    no flag, as calibrated.
13. **Any function with CC ≥ 3 and 0% coverage is above CRAP 10**
    (3^2+3=12). That is inherent to the formula, not a bug: uncovered
    branching reads as risk even at low complexity.
14. **Mutation is opt-in, overlay-based, and forgetful.** The baseline
    runs once in the symlink overlay, never in the real tree (stricter
    than the reference); there is no persistence across runs and no
    automatic test-command detection (`--test-command` is required), so
    every run is hermetic and nothing is written to the repo.
    Commit scopes with `--mutate` are rejected (no runnable tree).
    String-formatting `%` mutants (a `BinOp` `Mod` on a string) always
    die with `TypeError`, which can inflate the score; a string-format
    filter is possible later work, not built now.
15. **Deep expressions become errors entries.** A file whose nesting
    overflows the AST walkers (~500+ nested operators) is recorded as a
    per-file errors entry (`expression too deeply nested`) instead of
    crashing the run; its clones are dropped. Making the walkers
    iterative is a separate task.
16. **Candidate order is UTF-16 code-unit order, not locale** (file,
    start, metric): reports are byte-identical across machines.
17. **Per-file analyzer errors surface in `report.warnings`.** Syntax
    errors, encoding errors, and expressions too deeply nested to walk
    are listed as warnings (at most 10 shown, the rest counted) while
    still shrinking the measured set: the affected file drops out or
    loses its clones, so a broken file never silently distorts the
    scores.
18. **The tool text is a short summary plus the path of the report JSON.**
    On a big scope the JSON ran to
    ~122 KB (~30K tokens) and flooded the agent's context for one call;
    the same data now goes to the JSON file (see [Where the full report
    goes](#where-the-full-report-goes)) and the text keeps the summary.
19. **CRAP divides by listed executable lines, not SLOC lines.**
    Coverage tools list a multi-line statement once, on its first
    line: a function with a 16-line dict-literal return and
    multi-line assignments has 31 SLOC lines but only 5 listed
    executable lines, and dividing by 31 read fully covered code as
    0.16. So coverage = covered / listed lines in the span; lines
    the report does not list are not counted either way. A span
    with no listed line in a report that contains its file is not
    checked (`not_checked`, reason 'coverage report lists no
    executable line in the span'), never 1.0 or 0.0 silently; a
    file absent from the report still counts 0.0. Mutation sites follow
    the same rule: a site's covered state is that of the greatest listed
    line at or before it inside the function (its statement's first
    line); a site with no listed line before it in the function reads
    uncovered.

### Suppression comments are checked against the base

In commit mode, a suppression comment (`# pi-slop-check ignore[...]`, `boundary`)
that the measured commit *adds* is not honored: the code it covers is
scored normally and the report lists it under "Directives added in this
change (not honored)". Comments present in the base revision (the commit's
first parent) are honored. Identity is position-free and
whitespace-insensitive (rule + targeted code line; boundary + enclosing
function) with multiset matching: re-indenting or moving a comment with its
code is not new; copying it onto a duplicate line, moving it onto other code,
or editing the targeted line is. Path and file modes have no base; there,
comments are honored and the report says their origin could not be checked.
Proof: `tests/dirtest.mjs` (scratch git repo from
`tests/fixtures/make_directive_repo.sh`).

### UX

Execution is fully async. Progress renders above the input box
(`setWidget("slop", …)`) through 5 stages and is replaced by the verdict;
Esc cancels a `measure_slop` tool run (Pi passes the tool an
`AbortSignal`) and kills its subprocesses; for a `/slop` command run,
cancellation applies when the host provides `ctx.signal`. The status line
names its scope
(`SLOP WATCH [1b6c9b14] — …`) and colors each metric by its band: green
good, orange (`255;140;0`) watch, red bad. `/slop` notifies at `info` or
`warning`, never `error` (reserved for measurement failures). In print
mode the verdict and details go to stdout.

Written reports are self-contained: what is measured, a glossary (SLOC, CC,
cog, mass, flagged, clone, wrapper, band, CRAP, coverage, reference line,
near-duplicate, mutant terms), how each score is computed, per-
file reasons and fixes (from the rule messages), the top eroded functions,
the reference lines with their candidates, and how to read the numbers
responsibly. Reference counts reuse green (within) and orange (above),
dim for na; they never go red.

### How we work

- **Upstream is the spec.** Every counting rule is ported table-for-table
  from scb-check (`tree_walking/languages/*.py`, `generic.py`,
  `analysis/clones.py`, `reporting/score.py`). When upstream moves: pull a
  fresh clone, diff its language tables and walker against ours, port the
  changes, recompute the fixture expectations by hand, run the suite.
- **Deviations are deliberate, measured, and listed.** We only depart from
  upstream where the upstream choice is worse, we measure that first, and
  we record the reason under [Deviations from upstream](#deviations-from-upstream).
  No silent differences.
- **Scores are a reference; rule changes rebuild the reference.** There are no
  compatibility modes or versioned rule sets. When a rule changes, numbers
  from an older rule set are not comparable: re-measure the scopes you track
  and compare deltas from there on. The paper's signal is change across
  iterations, not one absolute number.
- **Verified before claimed.** Fixture expectations (CC, cog, SLOC, names)
  are computed by hand from the rules before the analyzer runs; tests assert
  invariants rather than snapshots of live data. `tests/run-all.sh` must be
  green before a change lands.
- **Scope decisions stay with the owner.** The tool description, new
  languages and changes to the directive policy are decided by the package
  owner, not by an agent.

### Development

```
npm install              # dev deps: web-tree-sitter, typebox, esbuild
scripts/build.sh         # rebuild extensions/pi-slop-check/analyze_generic.bundle.mjs
tests/run-all.sh         # every suite
tests/run-all.sh muttest # only the suites named
SLOP_OFFLINE=1 tests/run-all.sh   # no npm: index.ts directly (node >= 22.18)
```

`run-all.sh` builds the test bundle into a `mktemp -d` dir under
`$TMPDIR` (removed on exit) and passes it to the suites as `SLOP_BUNDLE`.
With `SLOP_BUNDLE=<file>` already set it skips both builds (offline runs;
the committed analyzer bundle is used). `SLOP_OFFLINE=1` needs no npm at all:
the suites load `extensions/pi-slop-check/index.ts` directly (node strips its types)
and `tests/offline/` stands in for the two pi host packages it imports (an
esbuild run with npm stays the full check). Each suite runs with an empty
`TMPDIR` of its own; `tests/_env.mjs` keeps every temp file under it and
removes it at exit, and `run-all.sh` fails a suite that leaves anything
behind. Suites run on macOS and Linux; compare paths after `realpath`
(macOS `/tmp` and `$TMPDIR` are symlinks into `/private`).

The argument handling is tested against an independent model of what each
command means: `baretest` checks the bare `/slop` usage and picker, and
`standalonetest` checks the standalone flows (files, directory, commit,
LCOV, mutation) with only node, git, python3, npx, sh/bash and coreutils
on PATH.

Rebuild the bundle after editing `analyze_generic.mjs`,
or after changing a pinned dependency. Tests write reports to a scratch
`$HOME`, never to your `~/slop-reports`. Fixtures are generated by
`tests/fixtures/make.sh`.

Python formatting: `analyze.py` and the Python fixtures are kept clean
under Black. The fixture pins in the tests assume that formatting: exact
line and column numbers, SLOC and counts follow the formatted bytes. After
editing a Python file, run Black and re-check the pins against the
formatted file before committing.

#### Layout

- `package.json`: pi manifest (`./extensions/pi-slop-check/index.ts`); peer deps are
  pi core packages; dev deps are only needed to build and test.
- `extensions/pi-slop-check/index.ts`: `measure_slop` tool and `/slop` command; scope
  resolution, ast-grep runner, directive policy, trivial-wrapper, scoring,
  reports, reference lines (CRAP, near-duplicates, mutation orchestration
  with the symlink-overlay runner).
- `extensions/pi-slop-check/analyze.py`: Python analysis (stdlib `ast` + `tokenize`):
  CC/cog/SLOC/clones plus LCOV coverage + CRAP, near-duplicate units,
  and mutation sites (`--mut-sites`, only with `--mutate`).
- `extensions/pi-slop-check/analyze_generic.mjs`: TS / JS / C / C++ / Rust
  analysis (port of upstream's generic walker); same JSON schema as
  `analyze.py`. `analyze_generic.bundle.mjs` is its self-contained build
  (with `web-tree-sitter`), which is what runs.
- `extensions/pi-slop-check/resources/slop_rules/`: slop rules vendored from
  scb-check HEAD (8 yamls, Python-only upstream).
- `extensions/pi-slop-check/resources/grammars/`: vendored WASM grammars and the
  `web-tree-sitter` runtime, with versions in `VERSIONS`.
- `scripts/build.sh`: builds the analyzer bundle.
- `tests/`: `run-all.sh` and the suites (`crapptest`, `covcmdtest`, `duptest`
  and `muttest` cover the reference lines); `_env.mjs` holds shared paths, the
  scratch `TMPDIR` and the bundle import.
- `THIRD_PARTY_LICENSES.md`: licenses of vendored and bundled code.

## Credits

### SlopCodeBench paper

The metrics, the good/watch/bad bands, and the analysis of how code changes
over long-horizon iterative tasks come from:

Gabriel Orlanski, Devjeet Roy, Alexander Yun, Changho Shin, Alex Gu, Albert
Ge, Dyah Adila, Nicholas Roberts, Frederic Sala, Aws Albarghouthi.
"SlopCodeBench: Benchmarking How Coding Agents Degrade Over Long-Horizon
Iterative Tasks." arXiv:2603.24755 (cs.SE), 2026.
<https://arxiv.org/abs/2603.24755>

Universities: University of Wisconsin-Madison, MIT, Washington State
University.

The paper's introduction describes the pattern this tool measures:
low-quality, high-volume code ("slop") that accumulates under iterative
edits. It tracks two trajectory-level signals: **verbosity** (the share of
lines that are AST-Grep flagged or structural duplicates, divided by LOC)
and **structural erosion** (the share of cyclomatic-complexity mass
concentrated in high-complexity functions). This tool is an independent
implementation of those signals; it does not copy paper prose.

If you use these metrics in writing, cite the paper:

```bibtex
@misc{orlanski2026slopcodebench,
  title         = {SlopCodeBench: Benchmarking How Coding Agents Degrade Over Long-Horizon Iterative Tasks},
  author        = {Gabriel Orlanski and Devjeet Roy and Alexander Yun and Changho Shin and Alex Gu and Albert Ge and Dyah Adila and Nicholas Roberts and Frederic Sala and Aws Albarghouthi},
  year          = {2026},
  eprint        = {2603.24755},
  archivePrefix = {arXiv},
  primaryClass  = {cs.SE},
  url           = {https://arxiv.org/abs/2603.24755}
}
```

### scb-check and the benchmark

- **Reference checker**: scb-check by Gabriel Orlanski,
  <https://github.com/gabeorlanski/scb-check>, commit `a861822`,
  Apache-2.0. The counting rules, per-language node tables, clone
  normalization, scoring and tree-walking are ported from it. The slop-rule
  YAML files vendored in `extensions/pi-slop-check/resources/slop_rules/` are copied
  from it. Its Apache-2.0 license text is reproduced in
  `THIRD_PARTY_LICENSES.md`.
- **Benchmark repository**: SlopCodeBench,
  <https://github.com/SprocketLab/slop-code-bench>.
- **Parsers**: tree-sitter and its C, C++, Rust, TypeScript/TSX and
  JavaScript grammars; ast-grep runs the Python slop rules.
- **The reference lines** (CRAP, near-duplicate functions, mutation
  testing) reimplement the public behavior of Robert C. Martin's (Uncle
  Bob) reference tools crapper (<https://github.com/unclebob/crapper>),
  dryer (<https://github.com/unclebob/dryer>) and mutator
  (<https://github.com/unclebob/mutator>) (all 0BSD) without copying
  code; pinned commits are listed in `THIRD_PARTY_LICENSES.md`.
- **Licenses** of all vendored and bundled code: `THIRD_PARTY_LICENSES.md`.

This package is an independent port. It is not affiliated with or endorsed
by the paper's authors or scb-check; where it differs from scb-check, the
difference is listed under [Deviations from upstream](#deviations-from-upstream).

## License

Apache-2.0. See [LICENSE](LICENSE) for the full license text. Third-party
components and their licenses are listed in
[THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
