// Offline test mode (tests/run-all.sh with SLOP_OFFLINE=1): the suites load
// extensions/pi-slop-check/index.ts directly (node >= 22.18 strips the types), so no esbuild
// build and no npm. index.ts imports two pi host packages at runtime; this hook maps
// them, and the type-only pi-coding-agent import, to the small stand-ins here.
// The stand-ins cover what the suites use; an esbuild run with npm stays the full check.
import * as nodeModule from "node:module";
import { STUBS } from "./hooks.mjs";

// registerHooks (node >= 22.15) takes synchronous hooks and is not deprecated;
// module.register is the fallback and warns (DEP0205) on newer node.
if (typeof nodeModule.registerHooks === "function") {
  nodeModule.registerHooks({
    resolve(specifier, context, nextResolve) {
      if (Object.hasOwn(STUBS, specifier)) return { url: new URL(STUBS[specifier], import.meta.url).href, shortCircuit: true };
      return nextResolve(specifier, context);
    },
  });
} else {
  nodeModule.register("./hooks.mjs", import.meta.url);
}
