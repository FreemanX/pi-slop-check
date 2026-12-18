// Offline test mode (tests/run-all.sh with SLOP_OFFLINE=1): the suites load
// extensions/slop/index.ts directly (node >= 22.18 strips the types), so no esbuild
// build and no npm. index.ts imports two pi host packages at runtime; this hook maps
// them, and the type-only pi-coding-agent import, to the small stand-ins here.
// The stand-ins cover what the suites use; an esbuild run with npm stays the full check.
import { register } from "node:module";
register("./hooks.mjs", import.meta.url);
