#!/bin/bash
# Bundle the generic analyzer with its npm dep (web-tree-sitter)
# into one self-contained file: installs copy the package without running
# npm install. Rerun after editing analyze_generic.mjs,
# or after changing the pinned dependency versions.
set -euo pipefail
cd "$(dirname "$0")/.."
TAG="@""generated"   # assembled so this script is not itself flagged as generated
# Prefer the locally installed esbuild (devDependencies); fall back to npx so a
# fresh checkout without npm install still builds.
if [ -x ./node_modules/.bin/esbuild ]; then
  ESBUILD=(./node_modules/.bin/esbuild)
else
  ESBUILD=(npx -y -p esbuild@0.25.12 esbuild)
fi
npm_config_loglevel=error "${ESBUILD[@]}" extensions/pi-slop-check/analyze_generic.mjs \
  --bundle --platform=node --format=esm --target=node16 --log-level=warning \
  --banner:js="// ${TAG} by scripts/build.sh from analyze_generic.mjs; do not edit.
import { createRequire as __slopCreateRequire } from 'node:module';
import { fileURLToPath as __slopFileURLToPath } from 'node:url';
import { dirname as __slopDirname } from 'node:path';
const require = __slopCreateRequire(import.meta.url);
const __filename = __slopFileURLToPath(import.meta.url);
const __dirname = __slopDirname(__filename);" \
  --outfile=extensions/pi-slop-check/analyze_generic.bundle.mjs
