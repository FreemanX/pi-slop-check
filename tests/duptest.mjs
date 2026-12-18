// Near-duplicate function reference line.
//
// Normalization
// keeps callee/operator spelling and drops names/literals/field names to markers;
// similarity is Jaccard over normalized subtree-print sets; line 0.8, minima
// 4 lines / 20 nodes, all inclusive; pairs capped at 2000 + truncated.
//
// Hand derivations (from the normalizer rules, BEFORE running the analyzer).
// Node = every tuple + every atom in the normalized tree (tags count).
//   three_a (span 1-5): s1 2-arg assign = 10 nodes, s2/s3 1-arg = 9 each,
//     return-name = 3; block = 1+1+10+9+9+3 = 33; total = 1+1+3+33 = 38.
//   nested outer (span 1-5): inner (params 3 + return 9 + block 11 + tag 2 = 16...
//     counted fully: 16) + outer return 8 + block 26 + outer shell 5 = 31.
//     The blank line 4 between the inner return (line 3) and the outer
//     return (line 5) adds a line but no AST nodes, so nodes stay 31.
//   thin (4 lines): 2 tiny assigns (4 each) + return (3) + block (13) + shell (5) = 18.
//   rename methods (span 2-7): 10+9+9+9+3 + block 42 + params 4 + shell 2 = 48.
//   band pair: left 107 nodes / right 116 (11 vs 12 same-shaped statements),
//     one extra statement -> score in [0.85, 1.0), above the 0.8 line.
//   callee pair: 14 prints each (8 atoms incl. the "symbol" tag + 6 subtrees),
//     8 shared (7 atoms + the params print) -> 8/20 = 0.4.
//   fstring (14 prints: 8 atoms incl. "-1" conversion + 6 subtrees) vs plain
//     string (10: 6 atoms + 4 subtrees): 6 shared (5 atoms + params) -> 6/18 = 1/3.
//   decorated (37 nodes, 25 prints) vs bare twin (34 nodes, 23 prints): 22 shared
//     (11 atoms + 11 subtrees; only the decorator and whole prints differ)
//     -> 22/26 = 11/13, above the line.
//   literal/member/paren/fstring-rename pairs: normalized trees exactly equal -> 1.0.
import { EXT, FIX, NOREPO } from "./_env.mjs";
import { mod } from "./_env.mjs";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
let pass = 0, fail = 0;
const ok = (n, c, x = "") => { c ? pass++ : fail++; console.log(c ? "PASS" : "FAIL", n, c ? "" : x); };
const DUP = join(FIX, "dup/tests");
const ANALYZE = join(EXT, "analyze.py");
const F = (n) => join(DUP, n);
const py = (args, cwd) => JSON.parse(execFileSync("python3", ["-W", "ignore", ANALYZE, ...args],
  { encoding: "utf8", ...(cwd ? { cwd } : {}) }));

// Direct normalizer probe: score + print counts + tree equality for one pair.
const NORM_CODE = [
  "import ast, json, sys",
  "sys.path.insert(0, sys.argv[1])",
  "from analyze import dup_normalize, dup_prints, dup_jaccard",
  "def unit(path):",
  "    fh = open(path, encoding='utf-8')",
  "    node = ast.parse(fh.read()).body[0]",
  "    fh.close()",
  "    tree = dup_normalize(node)",
  "    return (tree, dup_prints(tree))",
  "ta, pa = unit(sys.argv[2])",
  "tb, pb = unit(sys.argv[3])",
  "print(json.dumps({'na': len(pa), 'nb': len(pb),",
  "  'score': dup_jaccard(pa, pb), 'equal': ta == tb}))",
].join("\n");
const normPair = (fa, fb) => {
  try {
    return { ok: true, ...JSON.parse(execFileSync("python3", ["-c", NORM_CODE, EXT, fa, fb], { encoding: "utf8" })) };
  } catch (e) { return { ok: false, error: String((e && e.message) || e).slice(0, 120) }; }
};
const close = (a, b) => Math.abs(a - b) < 1e-12;

// Pruning equivalence: seeded corpora plus float-boundary edge sets. Prints JSON.
const EQUIV_CODE = [
  "import json, random, sys",
  "sys.path.insert(0, sys.argv[1])",
  "from analyze import dup_pairs",
  "rng = random.Random(20240601)",
  "def entries(print_sets):",
  "    out = []",
  "    for i, ps in enumerate(print_sets):",
  "        out.append({'file': 'm%d.py' % (i % 4), 'name': 'u_%d' % i,",
  "          'start': i * 10 + 1, 'end': i * 10 + 5, 'prints': set(ps)})",
  "    return out",
  "def brute(es):",
  "    scores = {}",
  "    for x in range(len(es)):",
  "        for y in range(x + 1, len(es)):",
  "            a, b = es[x]['prints'], es[y]['prints']",
  "            u = a | b",
  "            s = len(a & b) / len(u) if u else 0.0",
  "            scores[frozenset((es[x]['name'], es[y]['name']))] = s",
  "    return scores",
  "def check(es, t):",
  "    want = {k: s for k, s in brute(es).items() if s >= t}",
  "    got = {}",
  "    for s, a, b in dup_pairs(es, t):",
  "        k = frozenset((a['name'], b['name']))",
  "        assert k not in got, ('dup', k)",
  "        got[k] = s",
  "    assert set(got) == set(want), (sorted(set(got) ^ set(want))[:3], t)",
  "    for k in want:",
  "        assert abs(got[k] - want[k]) < 1e-12, (k, got[k], want[k])",
  "    return want",
  "def uniform(n):",
  "    v = ['u%d' % i for i in range(40)]",
  "    return [set(rng.sample(v, 1 + rng.randrange(30))) for _ in range(n)]",
  "def skewed(n):",
  "    hot = ['hot%d' % i for i in range(4)]",
  "    rare = ['rare%d' % i for i in range(200)]",
  "    out = []",
  "    for _ in range(n):",
  "        ps = set(h for h in hot if rng.random() < 0.9)",
  "        ps.update(rng.sample(rare, 1 + rng.randrange(15)))",
  "        out.append(ps)",
  "    return out",
  "def clustered(n):",
  "    v = ['c%d' % i for i in range(25)]",
  "    return [set(rng.sample(v, 18 + rng.randrange(5))) for _ in range(n)]",
  "def families(n):",
  "    v = ['f%d' % i for i in range(60)]",
  "    out = []",
  "    while len(out) < n:",
  "        base = set(rng.sample(v, 20))",
  "        for _ in range(1 + rng.randrange(6)):",
  "            m = set(base)",
  "            for _ in range(rng.randrange(4)): m.add(rng.choice(v))",
  "            for _ in range(rng.randrange(4)): m.discard(rng.choice(v))",
  "            out.append(m)",
  "            if len(out) >= n: break",
  "    return out",
  "def duplicates(n):",
  "    v = ['d%d' % i for i in range(30)]",
  "    seeds = [set(rng.sample(v, 5 + rng.randrange(15))) for _ in range(8)]",
  "    out = [set(rng.choice(seeds)) for _ in range(n - 13)]",
  "    out += [set() for _ in range(5)]",
  "    solo = ['s%d' % i for i in range(4)]",
  "    out += [set([rng.choice(solo)]) for _ in range(8)]",
  "    return out",
  "kinds = [uniform, skewed, clustered, families, duplicates]",
  "mid = exact = 0",
  "for corpus in range(20):",
  "    es = entries(kinds[corpus % 5](30 + rng.randrange(51)))",
  "    scores = brute(es)",
  "    for t in (0.0, 0.5, 0.8, 1.0):",
  "        for s in check(es, t).values():",
  "            if 0.3 <= s < 1.0: mid += 1",
  "            elif s == 1.0: exact += 1",
  "def tiny(name, ps):",
  "    return {'file': 'e.py', 'name': name, 'start': 1, 'end': 2, 'prints': set(ps)}",
  "assert len(dup_pairs([tiny('a', range(10)), tiny('b', range(7))], 0.7)) == 1",
  "assert len(dup_pairs([tiny('a', range(10)), tiny('b', range(7))], 0.7000001)) == 0",
  "assert len(dup_pairs([tiny('a', range(20)), tiny('b', range(4, 20))], 0.8)) == 1",
  "ps = ['k%d' % i for i in range(12)]",
  "assert dup_pairs([tiny('l', ps), tiny('r', ps)], 1.0)[0][0] == 1.0",
  "es = [tiny('e1', []), tiny('e2', []), tiny('f', [1, 2, 3])]",
  "assert dup_pairs(es, 0.5) == [] and dup_pairs(es, 1.0) == []",
  "assert len(dup_pairs(es, 0.0)) == 3",
  "print(json.dumps({'failed': 0, 'mid': mid, 'exact': exact}))",
].join("\n");

// 1. fixtures present (25 files)
{
  const names = readdirSync(DUP).sort();
  ok("25 dup fixtures", names.length === 25, JSON.stringify(names.length));
  for (const f of ["rename_left.py", "band_right.py", "three_c.py", "tiny.py", "nested_left.py", "match_right.py"])
    ok(`fixture ${f} present`, names.includes(f));
}

// 2. rename pair: 1.0, qualified names, spans, node counts
{
  const j = py([F("rename_left.py"), F("rename_right.py")]);
  const pairs = j.dup_pairs || [];
  ok("rename units kept", j.dup_units === 2, JSON.stringify(j.dup_units));
  ok("rename one pair at 1.0", pairs.length === 1 && pairs[0].score === 1.0, JSON.stringify(pairs.map((p) => p.score)));
  const p = pairs[0] || {};
  ok("rename endpoints qualified", (p.a || {}).name === "Ledger.post" && (p.b || {}).name === "Journal.apply",
    JSON.stringify([p.a, p.b]));
  ok("rename spans 2-7", (p.a || {}).start === 2 && (p.a || {}).end === 7 && (p.b || {}).start === 2 && (p.b || {}).end === 7);
  ok("rename nodes 48/48", p.nodes_a === 48 && p.nodes_b === 48, JSON.stringify([p.nodes_a, p.nodes_b]));
}

// 3. literal-only difference: identical trees, 1.0
{
  const r = normPair(F("literal_num.py"), F("literal_str.py"));
  ok("literal swap 1.0", r.ok && r.equal === true && r.score === 1.0, r.error || JSON.stringify(r));
}

// 4. callee change: 14 prints each, 8 shared -> 8/20 = 0.4
{
  const r = normPair(F("callee_left.py"), F("callee_right.py"));
  ok("callee counts 14/14", r.ok && r.na === 14 && r.nb === 14, r.error || JSON.stringify(r));
  ok("callee score 0.4", r.ok && close(r.score, 0.4), r.error || JSON.stringify(r.score));
}

// 5. member names drop: identical trees, 1.0
{
  const r = normPair(F("member_left.py"), F("member_right.py"));
  ok("member drop 1.0", r.ok && r.equal === true && r.score === 1.0, r.error || JSON.stringify(r));
}

// 6. parenthesized callee matches the bare call: 1.0 (parens are not AST nodes)
{
  const r = normPair(F("paren_left.py"), F("paren_right.py"));
  ok("paren 1.0", r.ok && r.equal === true && r.score === 1.0, r.error || JSON.stringify(r));
}

// 7. f-string shape: rename 1.0; f-string vs plain string is 6/18 = 1/3
{
  const r = normPair(F("fstring_left.py"), F("fstring_right.py"));
  ok("fstring rename 1.0", r.ok && r.equal === true && r.score === 1.0, r.error || JSON.stringify(r));
  const s = normPair(F("literal_str.py"), F("fstring_left.py"));
  ok("fstring counts 10/14", s.ok && s.na === 10 && s.nb === 14, s.error || JSON.stringify(s));
  ok("fstring vs plain 1/3", s.ok && close(s.score, 1 / 3), s.error || JSON.stringify(s.score));
}

// 8. decorated pair 1.0; decorated vs bare is 22/26 = 11/13, above the line
{
  const j = py([F("decorated_left.py"), F("decorated_right.py")]);
  ok("same decorator 1.0", (j.dup_pairs || []).length === 1 && (j.dup_pairs[0] || {}).score === 1.0,
    JSON.stringify((j.dup_pairs || []).map((p) => p.score)));
  const r = normPair(F("decorated_left.py"), F("bare_twin.py"));
  ok("decorated counts 25/23", r.ok && r.na === 25 && r.nb === 23, r.error || JSON.stringify(r));
  ok("decorated vs bare 11/13", r.ok && close(r.score, 11 / 13), r.error || JSON.stringify(r.score));
  const k = py([F("decorated_left.py"), F("bare_twin.py")]);
  ok("decorated vs bare above line",
    (k.dup_pairs || []).length === 1 && k.dup_pairs[0].score >= 0.8 && k.dup_pairs[0].score < 1.0,
    JSON.stringify((k.dup_pairs || []).map((p) => p.score)));
}

// 9. match statements compare structurally: 1.0, spans 1-8.
// match needs Python 3.10+: on older Pythons the files are per-file syntax
// errors and produce no pairs.
{
  const ver = execFileSync("python3", ["-c", "import sys;print(sys.version_info[0]*100+sys.version_info[1])"], { encoding: "utf8" }).trim();
  const j = py([F("match_left.py"), F("match_right.py")]);
  if (Number(ver) >= 310) {
    const p = (j.dup_pairs || [])[0] || {};
    ok("match 1.0", (j.dup_pairs || []).length === 1 && p.score === 1.0, JSON.stringify(j.dup_pairs));
    ok("match spans 1-8", p.a && p.b && p.a.start === 1 && p.a.end === 8 && p.b && p.b.start === 1 && p.b.end === 8);
  } else {
    ok("match on older Python: syntax errors, no pairs", (j.dup_pairs || []).length === 0 && j.errors.length === 2, JSON.stringify(j.errors));
  }
}

// 10. band pair in [0.85, 1.0), nodes 107/116
{
  const j = py([F("band_left.py"), F("band_right.py")]);
  const p = (j.dup_pairs || [])[0] || {};
  ok("band one pair", (j.dup_pairs || []).length === 1, JSON.stringify((j.dup_pairs || []).length));
  ok("band score in [0.85, 1.0)", p.score >= 0.85 && p.score < 1.0, JSON.stringify(p.score));
  ok("band nodes 107/116", p.nodes_a === 107 && p.nodes_b === 116, JSON.stringify([p.nodes_a, p.nodes_b]));
}

// 11. three copies make three pairs, all 1.0, ordered by endpoints
{
  const tmp = mkdtempSync(join(tmpdir(), "slop-dup-"));
  try {
    cpSync(F("three_a.py"), join(tmp, "a.py"));
    cpSync(F("three_b.py"), join(tmp, "b.py"));
    cpSync(F("three_c.py"), join(tmp, "c.py"));
    const j = py([join(tmp, "a.py"), join(tmp, "b.py"), join(tmp, "c.py")]);
    ok("three units", j.dup_units === 3, JSON.stringify(j.dup_units));
    ok("three pairs all 1.0", (j.dup_pairs || []).length === 3 && j.dup_pairs.every((p) => p.score === 1.0),
      JSON.stringify((j.dup_pairs || []).map((p) => p.score)));
    const ends = (j.dup_pairs || []).map((p) => p.a.file.split("/").pop()[0] + p.b.file.split("/").pop()[0]).join(",");
    ok("three ordered ab,ac,bc", ends === "ab,ac,bc", ends);
    const t0 = (j.dup_pairs || [])[0] || {};
    ok("three nodes 38", t0.nodes_a === 38 && t0.nodes_b === 38, JSON.stringify(t0));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

// 12. minima in one run: nested (5 lines/31 nodes) kept; thin (4 lines/18 nodes),
//     3-line and tiny units dropped; nested folds (2 units, not 4)
{
  const tmp = mkdtempSync(join(tmpdir(), "slop-dup-"));
  try {
    cpSync(F("nested_left.py"), join(tmp, "nl.py"));
    cpSync(F("nested_right.py"), join(tmp, "nr.py"));
    writeFileSync(join(tmp, "thin.py"), "def thin(a):\n    x = a\n    y = x\n    return y\n");
    writeFileSync(join(tmp, "tri.py"), "def tri(a):\n    x = f(a)\n    return x\n");
    cpSync(F("tiny.py"), join(tmp, "tiny.py"));
    const j = py([join(tmp, "nl.py"), join(tmp, "nr.py"), join(tmp, "thin.py"), join(tmp, "tri.py"), join(tmp, "tiny.py")]);
    ok("minima keep 2 units", j.dup_units === 2, JSON.stringify(j.dup_units));
    const p = (j.dup_pairs || [])[0] || {};
    ok("nested folds: 1 pair at 1.0, outer spans 1-5",
      (j.dup_pairs || []).length === 1 && p.score === 1.0 && p.a && p.b &&
      p.a.start === 1 && p.a.end === 5 && p.b.start === 1 && p.b.end === 5, JSON.stringify(j.dup_pairs));
    ok("nested nodes 31/31", p.nodes_a === 31 && p.nodes_b === 31, JSON.stringify([p.nodes_a, p.nodes_b]));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

// 13. empty, tiny and single-unit files: no pairs; syntax errors reported, others scored
{
  const j = py([join(FIX, "empty.py"), F("tiny.py")]);
  ok("empty+tiny: 0 units, 0 pairs", j.dup_units === 0 && (j.dup_pairs || []).length === 0);
  const s = py([F("three_a.py")]);
  ok("single unit: 1 unit, 0 pairs", s.dup_units === 1 && (s.dup_pairs || []).length === 0);
  const tmp = mkdtempSync(join(tmpdir(), "slop-dup-"));
  try {
    writeFileSync(join(tmp, "broken.py"), "def broken(:\n");
    cpSync(F("three_a.py"), join(tmp, "a.py"));
    const b = py([join(tmp, "broken.py"), join(tmp, "a.py")]);
    ok("syntax error reported, other scored",
      b.errors.some((e) => e.file.endsWith("broken.py")) && b.dup_units === 1, JSON.stringify([b.errors, b.dup_units]));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

// 14. 1200-term expression: no crash; the file lands in errors, the run continues
try {
  const tmp = mkdtempSync(join(tmpdir(), "slop-dup-"));
  try {
    writeFileSync(join(tmp, "deep.py"), "def alpha():\n    return " + "1+".repeat(1200) + "1\n");
    cpSync(F("three_a.py"), join(tmp, "a.py"));
    const j = py([join(tmp, "deep.py"), join(tmp, "a.py")]);
    ok("deep expr safe", j.errors.length === 1 && /too deeply nested/.test(j.errors[0].error) &&
      j.dup_units === 1, JSON.stringify([j.errors, j.dup_units]));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
} catch (e) { ok("section 14 runs", false, "threw: " + String((e && e.message) || e).slice(0, 100)); }
// 14b. direct probe of the dup code on a 1200-term expression (ast.parse accepts it):
//      dup_normalize, dup_prints and _dup_nodes are iterative and must not raise.
//      Hand count (":literal" is one atom, ("binop", L, "Add", R) = tuple + tag + op + L + R):
//        B(0) = 1 literal; B(n) = 4 + B(n-1) -> B(1200) = 4801; return = 4803;
//        block = tuple + "block" + 4803 = 4805; params = 2; function = 1 + 1 + 2 + 4805 = 4809.
//      Distinct prints: 1200 binop subtrees + atoms ":literal","binop","Add","return","block",
//        "params","functiondef" (7) + tuples return, block, params, function (4) = 1211.
try {
  const code = [
    "import ast, json, sys",
    "sys.path.insert(0, sys.argv[1])",
    "from analyze import dup_normalize, dup_prints, _dup_nodes",
    "src = 'def alpha():\\n    return ' + '1+' * 1200 + '1\\n'",
    "node = ast.parse(src).body[0]",
    "tree = dup_normalize(node)",
    "print(json.dumps({'nodes': _dup_nodes(tree), 'prints': len(dup_prints(tree))}))",
  ].join("\n");
  const o = JSON.parse(execFileSync("python3", ["-c", code, EXT], { encoding: "utf8" }));
  ok("deep probe: 4809 nodes", o.nodes === 4809, JSON.stringify(o));
  ok("deep probe: 1211 prints", o.prints === 1211, JSON.stringify(o));
} catch (e) { ok("section 14b runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }
// 15. determinism: two measures with dup content are byte-identical
try {
  const opts = { cwd: FIX, mode: "files", files: [F("band_left.py"), F("band_right.py"), F("three_a.py")] };
  const a = JSON.stringify((await mod.measure(opts)).report);
  const b = JSON.stringify((await mod.measure(opts)).report);
  ok("two runs byte-identical", a === b);
} catch (e) { ok("section 15 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 16. pairs cap: 100 identical units -> 2000 reported + truncated (analyzer and report)
try {
  const tmp = mkdtempSync(join(tmpdir(), "slop-dup-"));
  try {
    const parts = [];
    for (let i = 0; i < 100; i++)
      parts.push(`def f${i}(a):\n    x = sel(a, ${i})\n    y = fat(x, ${i})\n    z = tot(y, ${i})\n    return z\n`);
    writeFileSync(join(tmp, "cap.py"), parts.join("\n"));
    const j = py([join(tmp, "cap.py")]);
    ok("cap: 100 units", j.dup_units === 100, JSON.stringify(j.dup_units));
    ok("cap: 2000 pairs + truncated",
      (j.dup_pairs || []).length === 2000 && j.dup_truncated === true,
      JSON.stringify([(j.dup_pairs || []).length, j.dup_truncated]));
    ok("cap: first pair 1.0", ((j.dup_pairs || [])[0] || {}).score === 1.0);
    const { report } = await mod.measure({ cwd: tmp, mode: "files", files: [join(tmp, "cap.py")] });
    const line = report.reference.lines.find((l) => l.id === "dup");
    ok("cap: line above=2000 truncated",
      line && line.status === "above" && line.checked === 100 && line.above === 2000 && line.truncated === true,
      JSON.stringify(line));
    ok("cap: 2000 candidates",
      report.reference.candidates.filter((c) => c.metric === "similarity").length === 2000);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
} catch (e) { ok("section 16 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 17. exact pruning equals brute force on seeded corpora + edge sets
try {
  const tmp = mkdtempSync(join(tmpdir(), "slop-dup-"));
  try {
    writeFileSync(join(tmp, "equiv.py"), EQUIV_CODE);
    const out = JSON.parse(execFileSync("python3", [join(tmp, "equiv.py"), EXT], { encoding: "utf8" }));
    ok("prune matches brute force", out.failed === 0, JSON.stringify(out).slice(0, 300));
    ok("enough mid-range and exact pairs", out.mid >= 250 && out.exact >= 10, JSON.stringify(out).slice(0, 120));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
} catch (e) { ok("section 17 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 18. report: dup line + DUP candidates merged with CRAP rows, text, markdown, tool text
try {
  const files = [join(FIX, "god.py"), join(FIX, "clones.py")];
  const { report } = await mod.measure({ cwd: FIX, mode: "files", files, coverage: [join(FIX, "coverage/small.lcov")] });
  const line = report.reference.lines.find((l) => l.id === "dup");
  ok("dup line counts", line && line.reference === "similarity 0.8" && line.status === "above" &&
    line.checked === 3 && line.above === 1, JSON.stringify(line));
  const ids = report.reference.candidates.map((c) => c.id);
  ok("merged order file/start/metric", JSON.stringify(ids) === JSON.stringify([
    "DUP-clones.py-1-clones.py-9", "CRAP-clones.py-handle_b-9", "CRAP-god.py-process-1"]), JSON.stringify(ids));
  const d = report.reference.candidates[0];
  ok("dup candidate evidence",
    d.line === 1 && d.file === "clones.py" && d.function === "handle_a" && d.start === 1 && d.end === 7 &&
    d.other_file === "clones.py" && d.other_function === "handle_b" && d.other_start === 9 && d.other_end === 15 &&
    d.metric === "similarity" && d.value === 1.0 && d.reference === "similarity 0.8" &&
    d.computed.startsWith("jaccard = |A n B| / |A u B| = 1 over the subtree-print sets of the two functions (normalized trees of ") && /nodes\); minima 4 lines\/20 nodes/.test(d.computed) &&
    d.suggestion === "the shared shape of `handle_a` and `handle_b` could live in one helper; deliberate duplication for clarity may be fine." &&
    /deliberate duplication/.test(d.suggestion) && !/consider/i.test(d.suggestion) &&
    d.scope_note === "named file list" && !("remeasure" in d) &&
    report.reference.remeasure.tool === "measure_slop" && !("expect" in report.reference.remeasure),
    JSON.stringify(d));
  const text = mod.verdictLine(report) + "\n" + mod.detailBlock(report, NOREPO) + "\n" + mod.referenceBlock(report);
  ok("text dup counts + row",
    /^reference: dup 1 above of 3$/m.test(text) && /clones\.py handle_a:1-7 <> clones\.py handle_b:9-15 similarity 1 /.test(text),
    text.split("\n").filter((l) => /^reference:|^  /.test(l)).join(" | "));
  const md = mod.markdownReport(report, FIX);
  ok("markdown dup row + heading",
    md.includes("| dup | similarity 0.8 | above | 3 | 1 |") &&
    md.includes("### `clones.py` handle_a:1-7 <> `clones.py` handle_b:9-15") && /top 3 of 3/.test(md) === false,
    md.split("\n").filter((l) => /^\| dup / || /^### /.test(l)).join(" | "));
  ok("glossary + caveat",
    md.includes("**near-duplicate**") && md.includes("**similarity**") && md.includes("**subtree print**") &&
    /may be intentional/.test(md));
  const calls = {};
  mod.default({ registerTool: (t) => { calls.tool = t; }, registerCommand: () => {} });
  ok("tool description names duplicates",
    /near-duplicate.*0\.8|similarity 0\.8/.test(calls.tool.description) &&
    calls.tool.description.includes("interpretation is the agent's judgment"));
} catch (e) { ok("section 18 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 19. schema keys exact; na variants; report keys unchanged apart from reference
try {
  const { report } = await mod.measure({ cwd: FIX, mode: "files",
    files: [join(FIX, "god.py"), join(FIX, "clones.py")], coverage: [join(FIX, "coverage/small.lcov")] });
  const line = report.reference.lines.find((l) => l.id === "dup");
  ok("dup line keys", JSON.stringify(Object.keys(line)) ===
    JSON.stringify(["id", "name", "reference", "status", "checked", "above"]));
  const d = report.reference.candidates.find((c) => c.metric === "similarity");
  ok("dup candidate keys", JSON.stringify(Object.keys(d)) === JSON.stringify(["id", "line", "file",
    "function", "start", "end", "other_file", "other_function", "other_start", "other_end",
    "metric", "value", "reference", "computed", "suggestion", "scope_note"]));
  const j = py([F("three_a.py"), F("three_b.py")]);
  ok("analyzer pair keys", JSON.stringify(Object.keys((j.dup_pairs || [])[0] || {})) ===
    JSON.stringify(["a", "b", "score", "nodes_a", "nodes_b"]));
  ok("analyzer endpoint keys", JSON.stringify(Object.keys((((j.dup_pairs || [])[0] || {}).a) || {})) ===
    JSON.stringify(["file", "name", "start", "end"]));
  const ts = (await mod.measure({ cwd: FIX, mode: "files", files: [join(FIX, "sample.ts")] })).report;
  const na = ts.reference.lines.find((l) => l.id === "dup");
  ok("non-Python scope: dup na + not checked",
    na && na.status === "na" && na.checked === 0 && na.above === 0 && na.not_checked_files === 1,
    JSON.stringify(na));
  const wrap = (await mod.measure({ cwd: FIX, mode: "files", files: [join(FIX, "wrap.py")] })).report;
  ok("report keys unchanged apart from reference", JSON.stringify(Object.keys(wrap)) === JSON.stringify([
    "engine", "scope", "verbosity", "erosion", "cog_erosion", "files_scanned", "total_loc",
    "verbosity_flagged_loc", "clone_loc", "ast_grep_flagged_loc", "structural_rule_loc",
    "structural_rule_findings", "total_functions", "high_cc_functions", "high_cog_functions",
    "total_mass", "high_cc_mass", "total_cog_mass", "high_cog_mass", "top_n", "top_files",
    "top_eroded", "reference", "files", "functions", "directives"]));
} catch (e) { ok("section 19 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 20. end-to-end boundaries: node 20, lines 4, similarity 0.8, raw vs rounded.
// Hand derivations (from analyze.py dup_normalize; node = tuple + atoms, tags count).
// 20a 20-node shape: s1 `x = y = a` is ("assign",sym,sym,sym) = 5 nodes,
//   s2 `p = q = x` = 5, `return q` is ("return",sym) = 3,
//   block = 1+1+5+5+3 = 15, shell = root 1 + "functiondef" 1 + params 3 = 5,
//   total = 5+15 = 20. Span 4 (def + 3 body). Renamed twin is identical.
//   19-node shape: s1 `x = a` = ("assign",sym,sym) = 4, s2 = 5, return = 3,
//   block = 1+1+4+5+3 = 14, total = 5+14 = 19. Span 4. Both dropped.
// 20b keep = same 20-node shape, span 4, kept. Squeeze = same 3 statements,
//   first two joined by ";" on one line, span 3 (def + combined + return),
//   same AST and same 20-node tree, dropped for lines. normPair equal proves same tree.
// 20c above (0.8): 9 shared distinct 1-arg calls (sh0..sh8) + 1 differing
//   (aleft vs aright) + tiny1 `x = a` (4 nodes) + tiny2 `p = q = x` (5 nodes)
//   + return. Each call-assign = 9 nodes (assign 1+1+1+6, call 1+1+3+1).
//   Nodes: 10*9+4+5+3 = 102, block = 104, total = 109 each. Lines 14 each.
//   Prints per function: subtrees root,params,block (3) + 9*3 shared (27)
//   + 3 differing + tiny1,tiny2 (2) + return (1) = 36; atoms base 8
//   (functiondef,params,:symbol,block,assign,return,call,symbol) + 9 shared
//   callees + 1 differing = 18; total = 54. Shared: subtrees params + 27 + 2
//   + return = 31; atoms 8 + 9 = 17; shared = 48. Union = 54+54-48 = 60.
//   J = 48/60 = 0.8 exactly. Callee spelling kept, names/literals dropped,
//   so renamed vars do not change prints; only aleft/aright differ.
//   Below (11/14): same but 8 shared calls (sh0..sh7) + 1 differing
//   (bleft vs bright) + same tinies + return. Nodes: 9*9+4+5+3 = 93,
//   block = 95, total = 100 each. Lines 13 each. Subtrees 33, atoms 17,
//   total 50 each. Shared 28 + 16 = 44. Union = 56. J = 44/56 = 11/14
//   = 0.785714..., below the line.
// 20d synthetic: A = 0..17997 (17998), B = 2000..19997 (17998),
//   inter = 2000..17997 (15998), union = 0..19997 (19998),
//   J = 15998/19998 = 0.799979998..., raw < 0.8, round 4dp = 0.8000,
//   excluded at 0.8, included at 0.7999. C = 0..3999 (4000),
//   D = 1..4999 (4999), inter 3999, union 5000, J = 0.7998, excluded.
//   E = 0..3 (4), F = 0..4 (5), J = 4/5 = 0.8, included; cross pairs
//   with A/B are tiny (4/17998), so at 0.8 only E-F reports.

// 20a. node minimum 20 inclusive: 20 kept, 19 dropped.
try {
  const tmp = mkdtempSync(join(tmpdir(), "slop-dup-"));
  try {
    writeFileSync(join(tmp, "a20.py"), "def fa(a):\n    x = y = a\n    p = q = x\n    return q\n");
    writeFileSync(join(tmp, "b20.py"), "def fb(b):\n    m = n = b\n    r = s = m\n    return s\n");
    const j = py([join(tmp, "a20.py"), join(tmp, "b20.py")]);
    ok("20a 20 nodes: 2 units", j.dup_units === 2, JSON.stringify(j.dup_units));
    ok("20a 20 nodes: one pair at 1.0", (j.dup_pairs || []).length === 1 && (j.dup_pairs[0] || {}).score === 1.0,
      JSON.stringify((j.dup_pairs || []).map((p) => p.score)));
    const p0 = (j.dup_pairs || [])[0] || {};
    ok("20a 20 nodes: nodes 20/20", p0.nodes_a === 20 && p0.nodes_b === 20,
      JSON.stringify([p0.nodes_a, p0.nodes_b]));
    writeFileSync(join(tmp, "a19.py"), "def fa(a):\n    x = a\n    p = q = x\n    return q\n");
    writeFileSync(join(tmp, "b19.py"), "def fb(b):\n    m = b\n    r = s = m\n    return s\n");
    const k = py([join(tmp, "a19.py"), join(tmp, "b19.py")]);
    ok("20a 19 nodes: 0 units, 0 pairs", k.dup_units === 0 && (k.dup_pairs || []).length === 0,
      JSON.stringify([k.dup_units, (k.dup_pairs || []).length]));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
} catch (e) { ok("section 20a runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 20b. line minimum 4 inclusive at nodes >= 20: span 4 kept, span 3 dropped.
try {
  const tmp = mkdtempSync(join(tmpdir(), "slop-dup-"));
  try {
    writeFileSync(join(tmp, "keep1.py"), "def keep1(a):\n    x = y = a\n    p = q = x\n    return q\n");
    writeFileSync(join(tmp, "keep2.py"), "def keep2(b):\n    m = n = b\n    r = s = m\n    return s\n");
    writeFileSync(join(tmp, "sq.py"), "def sq(a):\n    x = y = a; p = q = x\n    return q\n");
    const r = normPair(join(tmp, "keep1.py"), join(tmp, "sq.py"));
    ok("20b squeeze same tree 1.0", r.ok && r.equal === true && r.score === 1.0, r.error || JSON.stringify(r));
    const j = py([join(tmp, "keep1.py"), join(tmp, "keep2.py"), join(tmp, "sq.py")]);
    ok("20b 4-line kept, 3-line dropped: 2 units, 1 pair",
      j.dup_units === 2 && (j.dup_pairs || []).length === 1,
      JSON.stringify([j.dup_units, (j.dup_pairs || []).length]));
    const k = py([join(tmp, "sq.py")]);
    ok("20b squeeze alone: 0 units", k.dup_units === 0 && (k.dup_pairs || []).length === 0,
      JSON.stringify([k.dup_units, (k.dup_pairs || []).length]));
    writeFileSync(join(tmp, "sq2.py"), "def sq2(b):\n    m = n = b; r = s = m\n    return s\n");
    const l = py([join(tmp, "sq.py"), join(tmp, "sq2.py")]);
    ok("20b two squeezes: 0 units", l.dup_units === 0 && (l.dup_pairs || []).length === 0,
      JSON.stringify([l.dup_units, (l.dup_pairs || []).length]));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
} catch (e) { ok("section 20b runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 20c. threshold 0.8 inclusive end to end: 0.8 above, 11/14 within.
try {
  const tmp = mkdtempSync(join(tmpdir(), "slop-dup-"));
  try {
    const sh9 = ["sh0", "sh1", "sh2", "sh3", "sh4", "sh5", "sh6", "sh7", "sh8"];
    const mkAbove = (fname, func, param, vpre, diff) => {
      const lines = [`def ${func}(${param}):`];
      let prev = param;
      sh9.forEach((c, i) => { lines.push(`    ${vpre}${i} = ${c}(${prev})`); prev = `${vpre}${i}`; });
      lines.push(`    x${vpre} = ${param}`);
      lines.push(`    p${vpre} = q${vpre} = x${vpre}`);
      lines.push(`    y${vpre} = ${diff}(${prev})`);
      lines.push(`    return y${vpre}`);
      writeFileSync(join(tmp, fname), lines.join("\n") + "\n");
    };
    mkAbove("c80a.py", "fa", "a", "v", "aleft");
    mkAbove("c80b.py", "fb", "b", "w", "aright");
    const ra = join(tmp, "c80a.py"), rb = join(tmp, "c80b.py");
    const nr = normPair(ra, rb);
    ok("20c above raw 0.8", nr.ok && close(nr.score, 0.8), nr.error || JSON.stringify(nr.score));
    const j = py([ra, rb]);
    ok("20c above: 2 units", j.dup_units === 2, JSON.stringify(j.dup_units));
    ok("20c above: one pair at 0.8", (j.dup_pairs || []).length === 1 && (j.dup_pairs[0] || {}).score === 0.8,
      JSON.stringify((j.dup_pairs || []).map((p) => p.score)));
    const p0 = (j.dup_pairs || [])[0] || {};
    ok("20c above: spans 1-14", p0.a && p0.b && p0.a.start === 1 && p0.a.end === 14 && p0.b.start === 1 && p0.b.end === 14,
      JSON.stringify([p0.a, p0.b]));
    ok("20c above: nodes >= 20", (p0.nodes_a || 0) >= 20 && (p0.nodes_b || 0) >= 20,
      JSON.stringify([p0.nodes_a, p0.nodes_b]));
    const { report } = await mod.measure({ cwd: tmp, mode: "files", files: [ra, rb] });
    const line = report.reference.lines.find((l) => l.id === "dup");
    ok("20c above: line above 1", line && line.reference === "similarity 0.8" && line.status === "above" &&
      line.checked === 2 && line.above === 1, JSON.stringify(line));
    const cand = report.reference.candidates.find((c) => c.metric === "similarity");
    ok("20c above: DUP candidate 0.8", cand && cand.metric === "similarity" && cand.value === 0.8 &&
      cand.reference === "similarity 0.8", JSON.stringify(cand));
    const sh8 = sh9.slice(0, 8);
    const mkBelow = (fname, func, param, vpre, diff) => {
      const lines = [`def ${func}(${param}):`];
      let prev = param;
      sh8.forEach((c, i) => { lines.push(`    ${vpre}${i} = ${c}(${prev})`); prev = `${vpre}${i}`; });
      lines.push(`    x${vpre} = ${param}`);
      lines.push(`    p${vpre} = q${vpre} = x${vpre}`);
      lines.push(`    y${vpre} = ${diff}(${prev})`);
      lines.push(`    return y${vpre}`);
      writeFileSync(join(tmp, fname), lines.join("\n") + "\n");
    };
    mkBelow("c78a.py", "fc", "a", "v", "bleft");
    mkBelow("c78b.py", "fd", "b", "w", "bright");
    const sa = join(tmp, "c78a.py"), sb = join(tmp, "c78b.py");
    const nb = normPair(sa, sb);
    ok("20c below raw 11/14", nb.ok && close(nb.score, 11 / 14), nb.error || JSON.stringify(nb.score));
    const k = py([sa, sb]);
    ok("20c below: 2 units, 0 pairs", k.dup_units === 2 && (k.dup_pairs || []).length === 0,
      JSON.stringify([k.dup_units, (k.dup_pairs || []).length]));
    const { report: rep2 } = await mod.measure({ cwd: tmp, mode: "files", files: [sa, sb] });
    const line2 = rep2.reference.lines.find((l) => l.id === "dup");
    ok("20c below: line within 0", line2 && line2.status === "within" && line2.checked === 2 && line2.above === 0,
      JSON.stringify(line2));
    ok("20c below: no DUP candidate", rep2.reference.candidates.filter((c) => c.metric === "similarity").length === 0);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
} catch (e) { ok("section 20c runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 20d. rounding vs raw: 0.79998 rounds to 0.8000 but must be excluded at 0.8.
try {
  const tmp = mkdtempSync(join(tmpdir(), "slop-dup-"));
  try {
    const code = [
      "import json, sys",
      "sys.path.insert(0, sys.argv[1])",
      "from analyze import dup_pairs",
      "def tiny(name, ps):",
      "    return {'file': 's.py', 'name': name, 'start': 1, 'end': 2, 'prints': set(ps)}",
      "A = set(range(0, 17998))",
      "B = set(range(2000, 2000 + 17998))",
      "inter = len(A & B)",
      "union = len(A | B)",
      "raw = inter / union",
      "r08 = dup_pairs([tiny('a', A), tiny('b', B)], 0.8)",
      "rLow = dup_pairs([tiny('a', A), tiny('b', B)], 0.7999)",
      "C = set(range(0, 4000))",
      "D = set(range(1, 5000))",
      "raw2 = len(C & D) / len(C | D)",
      "r2 = dup_pairs([tiny('c', C), tiny('d', D)], 0.8)",
      "E = set(range(0, 4))",
      "F = set(range(0, 5))",
      "r3 = dup_pairs([tiny('e', E), tiny('f', F), tiny('a', A), tiny('b', B)], 0.8)",
      "bad = []",
      "for s, a, b in r3:",
      "    ra = len(a['prints'] & b['prints']) / len(a['prints'] | b['prints'])",
      "    if ra < 0.8:",
      "        bad.append([a['name'], b['name'], ra])",
      "print(json.dumps({'inter': inter, 'union': union, 'raw': raw,",
      "  'n08': len(r08), 'nLow': len(rLow), 'raw2': raw2, 'n2': len(r2),",
      "  'n3': len(r3), 'bad': bad, 'rounded': round(raw, 4)}))",
    ].join("\n");
    writeFileSync(join(tmp, "round.py"), code);
    const out = JSON.parse(execFileSync("python3", [join(tmp, "round.py"), EXT], { encoding: "utf8" }));
    ok("20d counts 15998/19998", out.inter === 15998 && out.union === 19998,
      JSON.stringify([out.inter, out.union]));
    ok("20d raw below 0.8 rounds to 0.8000", out.raw < 0.8 && out.rounded === 0.8,
      JSON.stringify([out.raw, out.rounded]));
    ok("20d excluded at 0.8", out.n08 === 0, JSON.stringify(out.n08));
    ok("20d included at 0.7999", out.nLow === 1, JSON.stringify(out.nLow));
    ok("20d 3999/5000 excluded", close(out.raw2, 0.7998) && out.n2 === 0,
      JSON.stringify([out.raw2, out.n2]));
    ok("20d no raw below 0.8 reported", out.bad.length === 0 && out.n3 === 1,
      JSON.stringify(out).slice(0, 200));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
} catch (e) { ok("section 20d runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 21. nested function that itself meets the minima still folds into its outer function.
//     inner = "def inner(b): m = n = b; r = s = m; return s" in 4 lines = the 20-node shape
//     (tuple + tag + params 3 + block 15 = 20). Outer adds `return inner(a)`: call = tuple + tag
//     + callee ("symbol","inner") 3 + arg 1 = 6, return = 8, block = 2 + 20 + 8 = 30,
//     outer = 1 + 1 + params 3 + 30 = 35. Outer spans 6 lines. Two renamed copies:
//     2 units (not 4), 1 pair at 1.0 with nodes 35/35, functions[] still has all 4 records.
try {
  const tmp = mkdtempSync(join(tmpdir(), "slop-dup-"));
  try {
    const mk = (outer, v) => `def ${outer}(a):\n    def inner(${v}):\n        m${v} = n${v} = ${v}\n` +
      `        r${v} = s${v} = m${v}\n        return s${v}\n    return inner(a)\n`;
    writeFileSync(join(tmp, "n1.py"), mk("outer1", "b"));
    writeFileSync(join(tmp, "n2.py"), mk("outer2", "c"));
    const j = py([join(tmp, "n1.py"), join(tmp, "n2.py")]);
    ok("21 folded: 2 units", j.dup_units === 2, JSON.stringify(j.dup_units));
    const p = (j.dup_pairs || [])[0] || {};
    ok("21 folded: 1 pair at 1.0, nodes 35/35, outer spans 1-6",
      (j.dup_pairs || []).length === 1 && p.score === 1.0 && p.nodes_a === 35 && p.nodes_b === 35 &&
      p.a && p.a.start === 1 && p.a.end === 6 && p.b && p.b.start === 1 && p.b.end === 6, JSON.stringify(j.dup_pairs));
    ok("21 functions[] unchanged: 4 records incl. inner",
      j.functions.length === 4 && j.functions.filter((f) => f.name === "inner").length === 2,
      JSON.stringify(j.functions.map((f) => f.qualified)));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
} catch (e) { ok("section 21 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

// 22. pairs cap boundary: groups of identical units, each group with its own callee names
//     (different groups share too little to reach 0.8). Pairs = sum k(k-1)/2:
//     [63,10,2,2] = 1953 + 45 + 1 + 1 = 2000 exactly -> all reported, truncated false;
//     [63,10,2,2,2] = 2001 -> 2000 reported, truncated true.
try {
  const tmp = mkdtempSync(join(tmpdir(), "slop-dup-"));
  try {
    const corpus = (name, sizes) => {
      const parts = [];
      sizes.forEach((k, g) => {
        for (let i = 0; i < k; i++)
          parts.push(`def g${g}_${i}(a):\n    x = sel${g}(a, ${i})\n    y = fat${g}(x, ${i})\n    z = tot${g}(y, ${i})\n    return z\n`);
      });
      writeFileSync(join(tmp, name), parts.join("\n"));
      return join(tmp, name);
    };
    const exact = corpus("exact.py", [63, 10, 2, 2]);
    const j = py([exact]);
    ok("22 exactly 2000: 77 units, 2000 pairs, not truncated",
      j.dup_units === 77 && j.dup_pairs.length === 2000 && j.dup_truncated === false,
      JSON.stringify([j.dup_units, j.dup_pairs.length, j.dup_truncated]));
    const { report } = await mod.measure({ cwd: tmp, mode: "files", files: [exact] });
    const line = report.reference.lines.find((l) => l.id === "dup");
    ok("22 exactly 2000: line above=2000, no truncated flag",
      line && line.above === 2000 && !line.truncated, JSON.stringify(line));
    const over = corpus("over.py", [63, 10, 2, 2, 2]);
    const k = py([over]);
    ok("22 2001 pairs: 2000 reported, truncated",
      k.dup_units === 79 && k.dup_pairs.length === 2000 && k.dup_truncated === true,
      JSON.stringify([k.dup_units, k.dup_pairs.length, k.dup_truncated]));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
} catch (e) { ok("section 22 runs", false, "threw: " + String((e && e.message) || e).slice(0, 140)); }

console.log(`\n--- ${pass} pass, ${fail} fail ---`);
if (fail) process.exit(1);
