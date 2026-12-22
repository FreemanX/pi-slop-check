// Shared test setup. Nothing here is specific to one user or machine.
//
// Every suite imports this first. It
// - moves TMPDIR into a private scratch dir under the system temp dir, so the
//   extension's own temp files (pi-slop/, pi-slop-mut-*, ...) and the suites'
//   mkdtemp dirs land there, and removes that dir when the process exits;
// - loads the extension bundle named by SLOP_BUNDLE (tests/run-all.sh builds it
//   and sets the variable).
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Not realpath'd on purpose: on macOS $TMPDIR sits under /var -> /private/var
// (and /tmp is /private/tmp), so the suites exercise a symlinked temp path the
// way a user's session does. Compare paths with realpathSync (see same()).
export const SCRATCH = mkdtempSync(join(tmpdir(), "slop-test-"));
process.env.TMPDIR = SCRATCH; // os.tmpdir() reads TMPDIR on every call (POSIX)
const cleanup = () => { try { rmSync(SCRATCH, { recursive: true, force: true }); } catch {} };
process.on("exit", cleanup);
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => { cleanup(); process.exit(130); });

export const PKG = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");  // package root
export const EXT = `${PKG}/extensions/pi-slop-check`;                                          // runtime files
export const ANALYZER = `${EXT}/analyze_generic.bundle.mjs`;                          // what ships
export const FIX = fileURLToPath(new URL("./fixtures", import.meta.url));
export const NOREPO = mkdtempSync(join(SCRATCH, "slop-norepo-"));                     // outside any checkout
/** True when two paths name the same file (both are resolved first). */
export const same = (a, b) => { try { return realpathSync(a) === realpathSync(b); } catch { return false; } };
/** A fresh scratch dir (removed with SCRATCH at exit). */
export const scratchDir = (prefix = "t-") => mkdtempSync(join(SCRATCH, prefix));

if (!process.env.SLOP_BUNDLE) {
  console.error("FAIL SLOP_BUNDLE is not set: run tests/run-all.sh [suite...], which builds the extension bundle and sets it");
  process.exit(2);
}
/** The extension under test (namespace object: named exports plus default). */
export const mod = await import(pathToFileURL(process.env.SLOP_BUNDLE).href);

/** Point HOME at a scratch dir so report-writing tests never touch ~/slop-reports. */
export function isolateHome() {
  const home = mkdtempSync(join(SCRATCH, "slop-home-"));
  process.env.HOME = home;
  return home;
}
