# Reference lines, coverage, and reports

Back to [README](../README.md) · See also [Design & deviations](design.md) · [Development](development.md)

## Reference lines

Verdict scores measure a scope as a whole. Reference lines sit beside them to evaluate individual Python functions and function pairs against fixed thresholds:

| Evaluator | Reference line | Activation | What it checks |
|---|---|---|---|
| `crap` | CRAP < 10 | `--coverage FILE` or `--coverage-command CMD` | `CC² × (1 − coverage)³ + CC` per function using `pi-slop-check`'s CC and covered/listed executable lines (`≥ 10.0` reads above) |
| `dup` | Jaccard < 0.8 | Always on (Python) | Every pair of depth-0 functions/methods (≥ 4 lines, ≥ 20 nodes) whose normalized subtree-print sets score Jaccard ≥ 0.8 (capped at 2,000 pairs; `truncated` flags overflow) |
| `mut` | 0 surviving / uncovered | Opt-in: `--mutate --test-command CMD` (files/dir only) | One-token mutants run in a temp symlink overlay copy of the project; real tree is never modified |

Reference lines are strictly advisory—they never change the `SLOP GOOD / WATCH / BAD` verdict and are not pass/fail gates. A candidate above a line is a prompt to inspect, not a defect: duplication can be deliberate, glue code may stay simple on purpose, surviving mutants can be equivalent, and uncovered code can be intentional. When leaving a candidate unchanged, note why.

### Mutation testing details

- **Overlay isolation**: Each mutant runs in a temporary symlink overlay with a private copy of the mutated file. The baseline runs once inside the overlay first; a failing baseline yields a visible `na` rather than a silent skip.
- **Outcomes**: *killed* (command failed or timed out), *survived* (command passed), *uncovered* (the listed line starting the site's statement was not hit in the provided coverage report; continuation lines inherit their statement's first line).
- **Controls**:
  - `--mutate-timeout-factor N` (tool: `timeoutFactor`): per-mutant timeout is `max(2s, baseline × N)` (default `10`).
  - `--mutate-max-workers N` (tool: `maxWorkers`): parallel mutant chains, each in its own overlay (default `1`).
  - `--mutate-lines n,n` (tool: `lines`): restrict mutation sites to specific 1-based line numbers.
- **Python import path in overlays**: `pi-slop-check` sets `PYTHONSAFEPATH=1` and `PYTHONPATH=<overlay>` so scripts reached through symlinks import the mutated copy. Running a script directly (`python3 check.py`) relies on `PYTHONSAFEPATH=1` (Python 3.11+); on Python 3.9–3.10 use `python3 -c "import check"`, `python3 -m pytest`, or `python3 -m unittest` so the overlay takes precedence on `sys.path`.
- **Restrictions**: `--mutate` requires `--test-command` and is rejected for commit scopes (no runnable working tree). Invalid positive-integer options fail with a usage error.

### The `reference` JSON block

`report.reference` (in tool `details` and the saved JSON file, never truncated) always has five keys:

- `lines[]`: one summary per evaluator — `{id, name, reference, status, checked, above, na_reason?, not_checked_files?, not_checked?, not_checked_reason?, truncated?}` where `status` is `within`, `above`, or `na`.
- `candidates[]`: items above a reference line in deterministic UTF-16 code-unit order (`file`, `start`, `metric`) — `{id, line, file, function, start, end, metric, value, reference, computed, suggestion, scope_note}`, plus kind-specific fields (`other_*` for `dup`; `kind: "survived", col, original, mutant` or `kind: "uncovered"` for `mut`). IDs are stable (`CRAP-<file>-<func>-<start>`, `DUP-<fileA>-<startA>-<fileB>-<startB>`, `MUT-<file>-<line>-<op>` with `-<col>-` on same-line collisions, or `MUT-<file>-<start>-uncovered`).
- `remeasure`: `{tool: "measure_slop", params, command}` to repeat the run once.
- `mut_forms[]`: per-function mutation roll-up `{file, function, line, killed, survived, uncovered, sites, score}` (`killed / (killed + survived)`, or `null` when nothing ran).
- `survivors[]`: surviving mutation sites `{file, line, col, op, original, mutant, function}`.

Text output shows one `reference:` counts line per evaluator plus up to `--top-n` candidates (each with `why:` and `consider:`). In the TUI, counts use green (`within`), orange (`above`), and dim (`na`)—never red.

---

## Coverage

CRAP coverage is `covered / listed executable lines` inside each function's span (or the `BRDA`-taken share when branch records exist in that span), so multi-line statements listed once on their first line do not inflate uncovered counts. Functions with no listed lines in a report that includes their file are reported as `not_checked`; a file absent from a provided report counts as `0.0`.

### LCOV files (`--coverage FILE`)

- Accepts standard LCOV (`SF:`/`DA:`/`BRDA:`), repeatable and merged.
- An `SF:` key matches a measured file when the measured absolute path ends with `/` + the key (or matches by exact, realpath, or display-relative path). Longest match wins; a tie between distinct keys matches nothing.
- Directory-prefixed keys (`pkg/a/__init__.py`) keep same-basename files distinct; bare basenames (`__init__.py`) match every measured file with that basename.

### Custom coverage command (`--coverage-command CMD`)

- Runs `sh -c CMD` with `SLOP_COVERAGE_OUT=<OUT>` pointing to `$TMPDIR/pi-slop-<uid>/cov-<scope>-<UTC>-<pid>.lcov` (stdout+stderr logged to `<OUT>.log`). Can be combined with `--coverage FILE`.
- Default timeout is `1800` seconds (`--coverage-timeout SECONDS`, positive integer).
- **Confirmation**: `/slop` displays the exact command and asks via `ui.confirm` (declining leaves CRAP as `na` with `coverage run declined`). Print mode and the `measure_slop` tool run without prompting (the tool text shows the command that ran).
- **Timeout & cancellation**: Timeout and abort (`Esc` / `AbortSignal`) terminate the entire process group (`SIGTERM`, then `SIGKILL` after 3 s) and wait until no group member remains.
- **Failures vs. abort**: Spawn errors, non-zero exits, signals, timeouts, missing/unreadable `OUT`, or zero matched files record `coverage_failure` in JSON (`{reason, mode, command, out, log, seconds, exit, signal, last_lines}`), surface the log path and last 5 lines as a CRAP `na` reason, and still complete the measurement. Successful runs record `coverage_run` (`{mode, command, out, log, seconds, exit}`). User abort cancels the entire measurement (`slop cancelled`).
- When CRAP is `na`, the hint notes how many functions have `CC ≥ 3` (the only functions that can reach CRAP ≥ 10 at any coverage; CC 1 maxes at 2, CC 2 at 6).

---

## Full JSON & Markdown reports

Every run writes the complete, untruncated measurement to a JSON file and prints its path on the `json:` line (and `json_path` in tool details), keeping agent context compact.

- **Location & naming**: `$TMPDIR/pi-slop-<uid>/slop-<scope>-<YYYY-MM-DD_HH-MM-SS>-<pid>.json` (UTC timestamp; filenames restricted to `[A-Za-z0-9._-]`).
- **Permissions & safety**: Directory is created `0700`, files `0600`, written atomically via temp file + rename. Existing directories are refused if not a real directory owned by the current user with no group/other bits (`json: not written (<reason>)`, and the measurement still completes).
- **Retention**: Each run sweeps `slop-*.json`, `cov-*.lcov`, and `cov-*.lcov.log` older than 7 days in that directory only.
- **Contents**: Full `report` object plus untruncated `files[]`, `functions[]`, and `reference` (deterministic bytes for identical inputs; timestamp and pid live only in the filename).
- **Example queries** (for path `P`):

```bash
jq -r '.reference.candidates[].id' "$P"
jq '.functions[] | select(.cc > 10) | .qualified' "$P"
python3 -c "import json,sys; print([c['id'] for c in json.load(open(sys.argv[1]))['reference']['candidates']])" "$P"
```

### Markdown reports (`--to-file [report.md]`)

- Separate from the JSON file; defaults to `$HOME/slop-reports/slop-<scope>-<timestamp>.md`.
- The next CLI argument is treated as the output path only if it ends in `.md`, so `--to-file 1b6c9b14` measures commit `1b6c9b14`.
- Self-contained: includes scope summary, glossary, formulas, top-N files with reasons and fixes, top eroded functions, reference lines, and interpretation guidance.
