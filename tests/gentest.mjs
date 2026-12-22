// Generated files (marker in the header, or under __generated__/) are skipped
// by default in every scope except explicitly named files, and listed.
// Visitor.py carries the generated tag; Mixed.py is only partially generated
// (the tag is not the generated marker), so it is measured alongside hand.py.
import { FIX, mod } from "./_env.mjs";
let pass = 0, fail = 0;
const ok = (n, c, x = "") => { c ? pass++ : fail++; console.log(c ? "PASS" : "FAIL", n, c ? "" : x); };
const G = `${FIX}/gen/`;
const names = (r) => r.report.top_eroded.map((f) => f.name).sort();

const dir = await mod.measure({ cwd: G, mode: "path", path: G, topN: 20 });
ok("header-marked and __generated__ files skipped; handwritten + partial measured",
   JSON.stringify(names(dir)) === '["handwritten","mixed"]', JSON.stringify(names(dir)));
const md = mod.markdownReport(dir.report, G);
const warn = md.split("\n").filter((l) => /Warnings/.test(l)).join(" | ");
ok("report lists both skipped generated files",
   /2 file\(s\) skipped: .*Visitor\.py \(generated\).*__generated__\/schema\.ts \(generated\)/.test(warn), warn);
ok("report says generated files are excluded", /Generated files .*excluded/.test(md));

const explicit = await mod.measure({ cwd: G, mode: "files", files: [G + "__generated__/schema.ts"], topN: 5 });
ok("explicitly named generated file is measured", explicit.report.files_scanned === 1, JSON.stringify(explicit.report.files_scanned));

{
  const O = `${FIX}/gen_only/`;
  try {
    await mod.measure({ cwd: O, mode: "path", path: O });
    ok("all-generated scope errors clearly", false, "no throw");
  } catch (e) { ok("all-generated scope errors clearly", /generated/.test(e.message) && /name .*explicitly/.test(e.message), e.message.slice(0, 120)); }
}

console.log(`\n--- ${pass} pass, ${fail} fail ---`);
if (fail) process.exit(1);
