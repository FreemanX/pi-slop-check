#!/bin/bash
# Build the analyzer bundle and a test bundle of the extension, then run the
# suites: all of them, or the ones named (tests/run-all.sh muttest dirtest).
# npx fetches esbuild and ast-grep: export https_proxy from the environment
# first if the network needs it.
# SLOP_BUNDLE=<file> skips both builds: the suites load that bundle and the
# committed analyzer bundle (for offline runs; any ESM file exporting the
# extension's API works).
# SLOP_OFFLINE=1 also skips both builds, with no npm at all: the suites load
# extensions/pi-slop-check/index.ts directly (node >= 22.18 strips its types) and
# tests/offline/ stands in for the two pi host packages it imports.
# Portable: bash 3.2+ and POSIX mktemp/ls only (macOS and Linux).
set -u
cd "$(dirname "$0")/.." || exit 1
PKG="$(pwd)"
TMP_ROOT="${TMPDIR:-/tmp}"
"$PKG/tests/fixtures/make.sh" >/dev/null || { echo "tests/fixtures/make.sh failed" >&2; exit 1; }
BUILD=""
SCRATCH_TMP=""
# The suites run analyze.py; no __pycache__ may land in the package.
export PYTHONDONTWRITEBYTECODE=1
if [ -n "${SLOP_OFFLINE:-}" ] && [ -z "${SLOP_BUNDLE:-}" ]; then
  node -e 'process.exit(process.features.typescript ? 0 : 1)' 2>/dev/null ||
    { echo "SLOP_OFFLINE=1 needs node >= 22.18 (it runs index.ts directly)" >&2; exit 1; }
  SLOP_BUNDLE="$PKG/extensions/pi-slop-check/index.ts"
  # Quoted for paths with spaces; only the type-stripping notice is silenced.
  NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--import=\"$PKG/tests/offline/register.mjs\" --disable-warning=ExperimentalWarning"
  export NODE_OPTIONS
fi
trap 'rm -rf ${BUILD:+"$BUILD"} ${SCRATCH_TMP:+"$SCRATCH_TMP"}' EXIT
trap 'exit 130' INT TERM HUP
if [ -z "${SLOP_BUNDLE:-}" ]; then
  "$PKG/scripts/build.sh" || exit 1
  BUILD=$(mktemp -d "$TMP_ROOT/slop-build-XXXXXX") || exit 1
  printf '%s\n' 'export class Text { constructor(text) { this.text = text; } }' > "$BUILD/stub-text.mjs"
  npm_config_loglevel=error npx -y -p esbuild@0.25.12 esbuild extensions/pi-slop-check/index.ts --bundle --log-level=warning \
    --external:@earendil-works/pi-coding-agent \
    --alias:@earendil-works/pi-tui="$BUILD/stub-text.mjs" \
    --format=esm --platform=node --outfile="$BUILD/slop-bundle.mjs" || exit 1
  SLOP_BUNDLE="$BUILD/slop-bundle.mjs"
fi
export SLOP_BUNDLE SLOP_ANALYZER_DIR="$PKG/extensions/pi-slop-check" NODE_PATH="$PKG/node_modules"
if [ $# -gt 0 ]; then suites="$*"; else
  suites="clitest dirtest nativetest gentest baretest inttest edgetest covcmdtest crapptest duptest muttest jsonfiletest standalonetest fnverify regress"
fi
fails=0
for t in $suites; do
  # Each suite gets an empty TMPDIR (tests/_env.mjs works inside it) and must
  # leave it empty: a leftover is a FAIL.
  SCRATCH_TMP=$(mktemp -d "$TMP_ROOT/slop-runall-XXXXXX") || exit 1
  printf '%-14s ' "$t"
  if ! out=$(TMPDIR="$SCRATCH_TMP" node "$PKG/tests/$t.mjs" 2>&1); then
    echo "FAIL"; echo "$out" | grep -E '^FAIL' | head -n 20; echo "$out" | tail -n 5; fails=$((fails+1))
  else
    echo "$out" | grep -E '^---|^done|^SELF' | tail -n 1
  fi
  left=$(ls -A "$SCRATCH_TMP")
  if [ -n "$left" ]; then
    echo "FAIL $t left temp files: $(echo $left)"; fails=$((fails+1))
  fi
  rm -rf "$SCRATCH_TMP"; SCRATCH_TMP=""
done
exit $fails
