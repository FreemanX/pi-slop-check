# Design & deviations from upstream

Back to [README](../README.md) · See also [Reference lines, coverage & reports](reference-lines.md) · [Development](development.md)

![Architecture](architecture.svg)

## Scope resolution & hygiene

- **Explicit targets only**: `/slop` never falls back to the working copy or current directory. Bare `/slop` shows usage (and in the TUI opens a target picker); a `measure_slop` tool call without a target is an error. Unknown flags or mixed target kinds fail fast.
- **Commit review**: Changed files are staged into a temp directory using `git diff-tree` (against the first parent) and `git show` for post-image content. Your working tree is never touched.
- **Directory scans**: Skip `.git`, `node_modules`, `site-packages`, virtualenvs, `__pycache__`, `dist`, `build`, `target/`, `.next`, `.nuxt`, `.cache`, and tool caches by default. Scans cap at 5,000 files (`scope too broad`) and stay within the scan root (escaping symlinks are skipped; cycles are safe).
- **Tests & generated files**: Skipped by default across scopes (including CamelCase test files like `BufferTest.cpp`, files whose first 4 KB contain `@` + `generated` except `@partially-generated`, and paths under `__generated__/`). Explicitly named files are always measured; an all-generated scope is an error.
- **Temp cleanup**: Staged dirs live under `$TMPDIR/pi-slop-*-<pid>-…` (resolved by realpath); each run sweeps entries belonging to dead PIDs and never touches live sessions.

## Counting & scoring rules

Python uses stdlib `ast` + `tokenize` (`analyze.py`), plus 197 vendored `ast-grep` rules and trivial-wrapper detection. TypeScript/TSX, JavaScript/JSX, C/C++, and Rust share one iterative tree-sitter walker (`analyze_generic.mjs`, bundled with `web-tree-sitter` and prebuilt WASM grammars in `extensions/pi-slop-check/resources/grammars/`) ported from `scb-check`'s `generic.py` and per-language tables:

- **CC**: `1 + branches (if, switch/match, ternary, catch) + loops + each &&/||`. `case`/`match` arms and `??` add `0`.
- **Cognitive**: Each branch/loop costs `1 + nesting depth`; each `&&`/`||` and `break`/`continue` costs `1`.
- **SLOC**: Non-comment lines that are not punctuation-only (`}`, `});`, `)` lines are excluded).
- **Functions**: Lambdas/closures are not separate functions (their complexity counts toward the enclosing function). In JS/TS, an unnamed function inherits its nearest enclosing declaration's name (`const pick = xs.filter((v) => …)` reports `pick`). Nested functions are reported individually *and* included in their enclosing function's subtree (matching upstream; big React components with inline handlers score higher for this reason).
- **Clones**: Normalized blocks of ≥ 2 statements (identifiers renamed, literal kinds distinct) appearing ≥ 2 times.
- **Scores**:
  - `verbosity = |clone SLOC ∪ slop-rule SLOC ∪ wrapper SLOC| / total_loc`
  - `erosion = Σ(CC · √SLOC for CC > 10) / Σ(CC · √SLOC for all)`
  - `cog_erosion` uses the same mass formula with cognitive complexity > 10.
  - Verdict (`SLOP GOOD / WATCH / BAD`) is the worst band across the three metrics (thresholds from the SlopCodeBench paper and `scb-check`).

## Suppression comments (commit base check)

In commit mode, a suppression comment (`# slop ignore[...]` or `# slop boundary`) **added by the measured commit** is not honored—the covered code is scored normally and the directive is listed under *Directives added in this change (not honored)*. Directives already present in the base revision (first parent) are honored.

Directive identity is position-free and whitespace-insensitive (`rule + targeted code line`, or `boundary + enclosing function`) using multiset matching: re-indenting or moving a comment together with its code is preserved, while copying it onto another line or editing the targeted line treats it as new. Path and file scopes have no base revision, so directives are honored and the report notes their origin could not be checked (verified by `tests/dirtest.mjs`).

## TUI & execution UX

- Fully async execution renders 5 progress stages above the input box (`setWidget("slop", …)`), then replaces them with the verdict.
- `Esc` cancels `measure_slop` tool runs (`AbortSignal`) and kills child subprocesses; `/slop` honors `ctx.signal` when provided by the host.
- Status lines name the scope (`SLOP WATCH [1b6c9b14] — …`) and color each metric green (`good`), orange (`watch`), or red (`bad`). `/slop` notifies at `info` or `warning` (reserving `error` for measurement failures). Print mode writes verdict and details to stdout.

## Deviations from upstream

Differences from `scb-check` (commit `a861822`) and the reference-line tools (`crapper`, `dryer`, `mutator`) are deliberate and documented below.

### Parser & language differences vs. `scb-check`

- **Partially unreadable files (C/C++)**: Upstream drops any file with a syntax error; because tree-sitter cannot expand C/C++ macros, `pi-slop-check` measures files that are ≤ 20% unreadable (noting them under Warnings) and skips files above 20%.
- **Python stdlib `ast`**: Uses `ast` + `tokenize` instead of tree-sitter so no native parser is needed. Chained `a and b and c` adds `n − 1`; `elif` counts as nested `if` (same total); clone normalization is AST-based with the same grouping and SLOC projection.
- **Simplified `trivial-wrapper`**: Matches a single `return` forwarding a parameter to a scanned project function (or returning a parameter), skipping dunders, decorated functions, literals, and external callees. No full `ProjectIR` role analysis; multi-line `def` signatures can be missed.
- **Qualified names**: Analyzer output uses `ns::Class::fn` (C/C++/Rust) and `Class.method` (TS/JS) instead of `module.Class.fn`. Reports display bare names; no score impact.
- **C and `.tsx`/`.jsx`**: C reuses the C++ table; `.tsx` uses `tree-sitter-tsx` (0.23.2) with the TypeScript table and `.jsx` uses the JavaScript grammar. JSX elements add no branches of their own (`&&` and ternaries inside JSX count normally; closing-tag lines count as SLOC).
- **Deeply nested expressions**: Tree-sitter walkers in `analyze_generic.mjs` are iterative. In Python (`analyze.py`), extreme nesting (~500+ nested operators) that exceeds Python's recursion limit is recorded as a per-file error (`expression too deeply nested`) and its clones are dropped rather than crashing the run.

### Scope, filtering & reporting policy

- **Generated files skipped**: Upstream measures generated files; `pi-slop-check` skips `@` + `generated` files (still measuring `@partially-generated`) and `__generated__/` directories by default so generated code does not swamp erosion scores.
- **Base-checked suppression comments**: Upstream honors all directives; commit mode rejects directives introduced by the commit under review.
- **Per-file errors surfaced as warnings**: Syntax, encoding, and deep-nesting errors appear in `report.warnings` (up to 10 shown, rest counted) while dropping the broken file or its clones so scores are not silently distorted.
- **Compact tool output + full JSON file**: Large scopes previously produced ~122 KB (~30K tokens) of inline JSON; tool text now returns a concise summary plus the path to the full JSON file.
- **Deterministic candidate ordering**: Candidates sort in UTF-16 code-unit order (`file`, `start`, `metric`), not locale order, for byte-identical output across machines.

### Reference-line differences vs. `crapper` / `dryer` / `mutator`

- **Single CC definition**: CRAP consumes `pi-slop-check`'s own CC (Python `match` and its `case` arms count `0`; non-Python `switch`/`match` adds `+1` and arms `0`; `??` adds `0`), whereas `crapper` counts each arm.
- **CRAP threshold & denominator**: `CRAP ≥ 10.0` reads above (inclusive vs. strictly greater in `crapper`). Coverage divides by *listed executable lines* in `[start, end]` rather than SLOC so multi-line statements are not penalized; `BRDA` records replace line share when present in the span. Spans with no listed line read `not_checked`. Note that any function with `CC ≥ 3` and `0%` coverage scores `≥ 12` (inherent to the formula).
- **Missing files vs. missing coverage flag**: With no coverage provided, CRAP is `na`. Once `--coverage` or `--coverage-command` is given, measured files unmatched by any LCOV `SF:` record count as `0.0`.
- **Near-duplicates (`dup`)**: Separate normalizer from exact clones (identifier renaming + literal kinds, leaving verbosity untouched). Depth-0 functions/methods only (nested functions fold into their outer function); fixed minima (`0.8` Jaccard, 4 lines, 20 nodes); capped at 2,000 pairs with a `truncated` flag.
- **Opt-in overlay mutation (`mut`)**: Baseline runs in the symlink overlay (never the real tree), requires `--test-command`, keeps no state between runs, and rejects commit scopes. Mutant coverage follows the statement-start rule (greatest listed line at or before the site inside the function). String-formatting `%` mutants (`BinOp` `Mod` on strings) always fail with `TypeError`, which can inflate kill rates.
