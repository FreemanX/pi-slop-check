# pi-slop-check

A self-contained Pi extension that measures how redundant (**verbosity**) and how complexity-concentrated (**erosion**) code is across a commit, files, or a directory. Built on [SlopCodeBench](https://arxiv.org/abs/2603.24755) metrics and a port of `scb-check`, with optional advisory reference lines (CRAP, near-duplicates, mutation testing). Supports Python, TypeScript/TSX, JavaScript/JSX, C/C++, and Rust.

Humans run `/slop`; agents call the `measure_slop` tool.

## Install

```bash
pi install git:github.com/FreemanX/pi-slop-check
```

No `npm install` is needed: the tree-sitter analyzer and WASM grammars ship self-contained.

## Usage

![Real Pi TUI capture: measure_slop on demo.py shows the slop tool header, SLOP BAD verdict, verbosity 0.222, erosion 0.000 and cog 0.000, the flagged pass-through wrapper, top eroded functions and the full JSON report path](docs/screenshot.png)

### `/slop` command

```
/slop                   # shows usage and (in TUI) asks what to measure
/slop 1b6c9b14          # files changed by a commit (working copy untouched)
/slop path/to/dir       # recursive directory scan
/slop a.py b.ts         # specific files (quote paths with spaces)
```

Targets are auto-classified (commit / directory / files). Test and `@generated` files are skipped by default; explicitly named files are always measured.

| Flag | Meaning |
|---|---|
| `--include-tests` | Measure test/spec files too |
| `--top-n N` | Top files/functions/candidates shown in text & Markdown (default `5`) |
| `--to-file [report.md]` | Write a self-contained Markdown report (default `$HOME/slop-reports/slop-<scope>-<ts>.md`) |
| `--coverage FILE` | LCOV file for CRAP (repeatable, merged; Python only) |
| `--coverage-command CMD` | Run `sh -c CMD` with `SLOP_COVERAGE_OUT` set to write an LCOV file |
| `--coverage-timeout SECONDS` | Timeout for `--coverage-command` (default `1800`) |
| `--mutate` | Opt-in mutation testing in a temp overlay (needs `--test-command`; files/dir only) |
| `--test-command CMD` | Test command run per mutant, e.g. `python3 check.py` |
| `--mutate-timeout-factor N` | Per-mutant timeout = `max(2s, baseline × N)` (default `10`) |
| `--mutate-max-workers N` | Parallel mutant overlay workers (default `1`) |
| `--mutate-lines n,n` | Restrict mutation sites to specific 1-based line numbers |

### `measure_slop` tool

Takes `target` (or exactly one of `path`, `files`, `commit`) plus camelCase equivalents of every flag: `includeTests`, `topN`, `toFile`, `coverage`, `coverageCommand`, `coverageTimeout`, `mutate`, `testCommand`, `timeoutFactor`, `maxWorkers`, `lines`.

### Sample output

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
reference: crap na (no coverage file: pass --coverage FILE (LCOV), or --coverage-command CMD ...)
reference: dup 1 above of 3
reference: mut na (mutation not requested: pass --mutate --test-command CMD ...)
  · clones.py handle_a:1-7 <> clones.py handle_b:9-15 similarity 1 (ref 0.8)
      why: jaccard = |A n B| / |A u B| = 1 over the subtree-print sets of the two functions ...
      consider: the shared shape of `handle_a` and `handle_b` could live in one helper; deliberate duplication for clarity may be fine.
json: /tmp/pi-slop-501/slop-god-py-1-more-2026-01-02_03-04-05-12345.json
```

Every run writes the complete, untruncated report to `$TMPDIR/pi-slop-<uid>/` (`0700`/`0600`) and prints its `json:` path so only the summary enters agent context. See [Reference lines, coverage & reports](docs/reference-lines.md).

## Scores & language support

- **Verbosity** = `|clone SLOC ∪ slop-rule SLOC ∪ wrapper SLOC| / total_loc`
- **Erosion** = share of complexity mass (`CC · √SLOC`) in functions with `CC > 10` (`cog_erosion` uses cognitive complexity)
- **Verdict** (`SLOP GOOD / WATCH / BAD`) = worst band across the three metrics. Advisory reference lines (`crap`, `dup`, `mut`) never alter the verdict.

| Score | Good | Watch | Bad |
|---|---|---|---|
| `verbosity` | `< 0.05` | `0.05–0.15` | `≥ 0.15` |
| `erosion` | `< 0.30` | `0.30–0.60` | `≥ 0.60` |
| `cog_erosion` | `< 0.30` | `0.30–0.60` | `≥ 0.60` |

| Language | Extensions | Complexity + clones | Slop rules, wrappers & reference lines |
|---|---|---|---|
| Python | `.py`, `.pyw` | ✅ (`analyze.py`) | ✅ (197 `ast-grep` rules, wrappers, CRAP/dup/mut) |
| TypeScript | `.ts`, `.tsx` | ✅ (tree-sitter) | — |
| JavaScript | `.js`, `.jsx`, `.mjs`, `.cjs` | ✅ (tree-sitter) | — |
| C / C++ | `.c`, `.h`, `.cc`, `.cpp`, `.cxx`, `.c++`, `.hh`, `.hpp`, `.hxx` | ✅ (tree-sitter) | — |
| Rust | `.rs` | ✅ (tree-sitter) | — |

![Architecture](docs/architecture.svg)

## Limitations

- **Mechanical metrics are a signal, not a judgment on software design.** `pi-slop-check` parses syntax trees and applies static rules mechanically with no understanding of business requirements, domain complexity, or architectural trade-offs. Sloppy, bloated, or tangled code usually produces a high slop score—making spikes a useful signal to look closer—but a high score does **not** automatically mean bad code, and a low (`GOOD`) score does **not** guarantee clean design or correctness. Well-structured dispatchers, state machines, performance-critical code, or deliberate duplication for clarity can legitimately score high. Always apply developer judgment rather than optimizing mechanically for the number.
- **Python-only rules and reference lines.** The 197 `ast-grep` slop rules, trivial-wrapper detection, and all three advisory reference lines (CRAP, near-duplicates, mutation testing) apply only to Python. TypeScript/TSX, JavaScript/JSX, C/C++, and Rust measure complexity, erosion, and exact structural clones only; other languages are not supported.
- **Static analysis blind spots.** Tree-sitter cannot expand C/C++ macros (files > 20% unreadable are skipped); Python analysis requires a `python3` binary new enough for the syntax being parsed (`match`: 3.10+, `except*`: 3.11+); trivial-wrapper detection is a lightweight AST check without whole-program call-graph resolution; and Python slop rules are skipped with a warning when `ast-grep`/`npx` is unavailable.
- **Advisory heuristics have false positives.** Reference-line candidates (high CRAP, near-duplicate pairs, surviving mutants) are deterministic prompts rather than defects—surviving mutants may be equivalent, glue or test-support code may be intentionally simple or uncovered, and mutation testing is limited to files/directories with an explicit `--test-command`.
- **Environment & scope bounds.** POSIX only (macOS / Linux; native Windows is not supported). Directory scans cap at 5,000 files.

## Requirements

- **Node.js**: 22.19+ for Pi (`@earendil-works/pi-coding-agent`); 16+ for the standalone tree-sitter bundle; 22.18+ for `SLOP_OFFLINE=1` tests.
- **OS**: macOS or Linux (POSIX `sh -c`, process-group signaling, `0700`/`0600` permissions).
- **Python**: `python3` 3.9+ on `PATH` (only required when measuring Python files).
- **git**: Required for commit-hash targets.
- **ast-grep** *(optional)*: Installed binary (`brew install ast-grep` / `npm i -g @ast-grep/cli`) or `npx @ast-grep/cli`. Without it, Python slop rules are skipped with a warning and everything else still runs.

There is no settings file; all options come from `/slop` flags or `measure_slop` tool parameters (`SLOP_COVERAGE_OUT` is exported to `--coverage-command`).

## Documentation

- [Reference lines, coverage & reports](docs/reference-lines.md) — CRAP, near-duplicates, mutation overlays, LCOV & `--coverage-command`, JSON report schema & `jq` queries, Markdown reports.
- [Design & deviations from upstream](docs/design.md) — scope resolution, counting & scoring rules, base-checked `# slop ignore[...]` / `# slop boundary` policy, TUI behavior, and documented deviations from `scb-check` / `crapper` / `dryer` / `mutator`.
- [Development & testing](docs/development.md) — building the analyzer bundle, running the 15 test suites (bundled & offline), engineering principles, and repository layout.

## Credits

Metrics and good/watch/bad bands come from:

> Gabriel Orlanski, Devjeet Roy, Alexander Yun, Changho Shin, Alex Gu, Albert Ge, Dyah Adila, Nicholas Roberts, Frederic Sala, Aws Albarghouthi. *"SlopCodeBench: Benchmarking How Coding Agents Degrade Over Long-Horizon Iterative Tasks."* arXiv:2603.24755 (cs.SE), 2026. <https://arxiv.org/abs/2603.24755>

<details>
<summary>BibTeX citation</summary>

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

</details>

- **Reference checker**: [scb-check](https://github.com/gabeorlanski/scb-check) by Gabriel Orlanski (commit `a861822`, Apache-2.0) — counting rules, language tables, clone normalization, scoring, and vendored `slop_rules/*.yaml`. Benchmark repo: [SlopCodeBench](https://github.com/SprocketLab/slop-code-bench).
- **Parsers**: tree-sitter WASM grammars and `ast-grep`.
- **Reference-line semantics**: Independent reimplementation of Robert C. Martin's (Uncle Bob) [crapper](https://github.com/unclebob/crapper), [dryer](https://github.com/unclebob/dryer), and [mutator](https://github.com/unclebob/mutator) (all 0BSD) without copying code.

Independent port; not affiliated with or endorsed by the paper's authors or `scb-check`.

## License

Apache-2.0. See [LICENSE](LICENSE) and [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
