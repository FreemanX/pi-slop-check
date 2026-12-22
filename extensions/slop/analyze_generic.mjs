// Generic syntax-tree analyzer for TypeScript (+TSX), JavaScript (+JSX), C,
// C++ and Rust. Emits the same JSON schema as analyze.py. Rules are ported from
// scb-check's generic walker and its cpp.py / rust.py / typescript.py /
// javascript.py tables (C reuses C++).
// Front end: web-tree-sitter WASM grammars.
//   CC   = 1 + branches + loops + && / ||   (case / match arms add nothing)
//   cog  = branches/loops cost 1 + nesting depth; && / || and jumps cost 1
//   SLOC = lines with non-comment text that is not punctuation-only ({}[]();,:)
// Lambdas/closures are not separate functions; an unnamed JS/TS function is
// named after its nearest enclosing declaration or else not reported (its
// complexity still counts toward the enclosing function).
// Deliberate deviation: upstream skips any file with a syntax error; we skip
// only files the parser mostly cannot read (> MAX_UNREADABLE) and measure the
// rest, because tree-sitter cannot see through C/C++ macros.
// Usage: node analyze_generic.mjs <files...>
import { Parser, Language } from "web-tree-sitter";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const GRAMMARS = join(dirname(fileURLToPath(import.meta.url)), "resources", "grammars");

// Upstream generic default identifier set.
const IDENTIFIERS = ["identifier", "field_identifier", "property_identifier", "type_identifier", "variable"];

// Upstream cpp.py. C has no upstream adapter; it uses the same table (the C
// grammar simply never produces the C++-only node types).
const CPP = {
  wasm: "tree-sitter-cpp.wasm",
  functions: ["function_definition"],
  branches: ["catch_clause", "conditional_expression", "if_statement", "switch_statement"],
  loops: ["do_statement", "for_range_loop", "for_statement", "while_statement"],
  booleans: ["binary_expression"],
  jumps: ["break_statement", "continue_statement"],
  comments: ["comment"],
  bodies: ["compound_statement"],
  identifiers: IDENTIFIERS,
  literals: ["char_literal", "false", "float_literal", "null", "number_literal", "raw_string_literal",
    "string_content", "string_literal", "true"],
  classes: ["class_specifier", "struct_specifier"],
  owners: [],
  scopes: ["namespace_definition"], // display-only qualifier (upstream uses module.Class.fn)
  anonymous: [],
  sep: "::",
};

// Upstream typescript.py; javascript.py uses identical tables.
const TYPESCRIPT = {
  wasm: "tree-sitter-typescript.wasm",
  functions: ["arrow_function", "function", "function_declaration", "generator_function",
    "generator_function_declaration", "method_definition"],
  anonymous: ["arrow_function", "function", "generator_function"],
  branches: ["catch_clause", "if_statement", "switch_statement", "ternary_expression"],
  loops: ["do_statement", "for_in_statement", "for_statement", "while_statement"],
  booleans: ["binary_expression"],
  jumps: ["break_statement", "continue_statement"],
  comments: ["comment"],
  bodies: ["statement_block"],
  identifiers: IDENTIFIERS,
  literals: ["false", "null", "number", "regex", "string", "string_fragment", "template_string", "true", "undefined"],
  classes: ["class_declaration"],
  owners: [],
  scopes: [],
  sep: ".",
};

const SPECS = {
  typescript: TYPESCRIPT,
  // .tsx / .jsx are beyond upstream's suffix table; same tables (JSX adds no
  // branches of its own; its `{...}` expressions are ordinary expressions).
  tsx: { ...TYPESCRIPT, wasm: "tree-sitter-tsx.wasm" },
  javascript: { ...TYPESCRIPT, wasm: "tree-sitter-javascript.wasm" }, // grammar includes JSX
  c: { ...CPP, wasm: "tree-sitter-c.wasm" },
  cpp: CPP,
  // Upstream rust.py.
  rust: {
    wasm: "tree-sitter-rust.wasm",
    functions: ["function_item"],
    branches: ["if_expression", "match_expression"],
    loops: ["for_expression", "loop_expression", "while_expression"],
    booleans: ["binary_expression"],
    jumps: ["break_expression", "continue_expression"],
    comments: ["block_comment", "line_comment"],
    bodies: ["block"],
    identifiers: IDENTIFIERS,
    literals: ["boolean_literal", "char_literal", "float_literal", "integer_literal", "raw_string_literal", "string_literal"],
    classes: ["enum_item", "struct_item", "trait_item"],
    owners: ["impl_item"],
    scopes: ["mod_item"],
    anonymous: [],
    sep: "::",
  },
};

// .h is parsed as C++: the C++ grammar also accepts most C headers.
export const EXT_LANG = {
  ".c": "c", ".h": "cpp", ".cc": "cpp", ".cpp": "cpp", ".cxx": "cpp", ".c++": "cpp",
  ".hh": "cpp", ".hpp": "cpp", ".hxx": "cpp", ".rs": "rust",
  ".ts": "typescript", ".tsx": "tsx", ".js": "javascript", ".jsx": "javascript", ".mjs": "javascript", ".cjs": "javascript",
};

const PARSE_BATCH = 8;

const MAX_UNREADABLE = 0.2; // tree-sitter: share of bytes in ERROR/MISSING nodes
const ASSIGNMENT_PARENTS = new Set(["assignment_expression", "init_declarator", "lexical_declaration",
  "variable_declaration", "variable_declarator"]);

const BOOL_OPS = new Set(["&&", "||"]);          // upstream default tokens
const PUNCTUATION_ONLY = new Set("{}[]();,:");   // upstream: such lines are not SLOC
const BODY_CLAUSES = new Set(["catch_clause", "elif_clause", "else_clause", "except_clause",
  "except_group_clause", "finally_clause"]);

function compile(spec) {
  const set = (k) => new Set(spec[k]);
  return {
    ...spec,
    fn: set("functions"), branch: set("branches"), loop: set("loops"), jump: set("jumps"),
    comment: set("comments"), body: set("bodies"), ident: set("identifiers"), literal: set("literals"),
    cls: set("classes"), owner: set("owners"), scope: set("scopes"), anon: set("anonymous"),
    bool: set("booleans"),
  };
}

/** Upstream: a boolean-expression node with an && / || operator child. */
const isBoolOp = (n, L) => L.bool.has(n.type) && n.children.some((c) => BOOL_OPS.has(c.type));

function ccDelta(n, L) {
  return L.branch.has(n.type) || L.loop.has(n.type) || isBoolOp(n, L) ? 1 : 0;
}

function eachDescendant(root, fn) {
  const stack = [...root.children];
  while (stack.length) {
    const n = stack.pop();
    fn(n);
    for (const c of n.children) stack.push(c);
  }
}

function cyclomatic(node, L) {
  let cc = 1;
  eachDescendant(node, (n) => { cc += ccDelta(n, L); });
  return cc;
}

/** One DFS step for cogOf: a jump scores 1 without descending, otherwise
 *  descend into the next child, else finish the node. */
function cogStep(stack, L) {
  const f = stack[stack.length - 1];
  if (f.i === 0 && L.jump.has(f.node.type)) return cogJump(stack);
  if (f.i < f.node.children.length) return cogDescend(stack, L);
  return cogFinish(stack, L);
}

/** A jump scores 1 and its children are never visited; nothing left -> value. */
function cogJump(stack) {
  stack.pop();
  if (!stack.length) return 1;
  stack[stack.length - 1].sum += 1;
  return null;
}

/** Push the next child, carrying the nesting depth a flow break adds. */
function cogDescend(stack, L) {
  const f = stack[stack.length - 1];
  const flowBreak = L.branch.has(f.node.type) || L.loop.has(f.node.type);
  const child = f.node.children[f.i++];
  stack.push({ node: child, depth: flowBreak ? f.depth + 1 : f.depth, i: 0, sum: 0 });
  return null;
}

/** Finish the top node from its children's sum; nothing left -> value. */
function cogFinish(stack, L) {
  const f = stack.pop();
  const flowBreak = L.branch.has(f.node.type) || L.loop.has(f.node.type);
  const value = flowBreak
    ? 1 + f.depth + f.sum
    : isBoolOp(f.node, L) ? 1 + f.sum : f.sum;
  if (!stack.length) return value;
  stack[stack.length - 1].sum += value;
  return null;
}

/** Upstream _cognitive_for_node: jumps score 1 without descending. Iterative:
 *  a 5,000-term expression must not overflow the JS call stack. */
function cogOf(root, rootDepth, L) {
  const stack = [{ node: root, depth: rootDepth, i: 0, sum: 0 }];
  let done = null;
  while (done === null && stack.length) done = cogStep(stack, L);
  return done === null ? 0 : done;
}

function cognitive(node, L) {
  let total = 0;
  for (const c of node.children) total += cogOf(c, 0, L);
  return total;
}

/** Per-line [start, end) column intervals covered by comment nodes. */
function commentIntervals(tree, L) {
  const byLine = new Map();
  eachDescendant(tree.rootNode, (n) => {
    if (!L.comment.has(n.type)) return;
    for (let r = n.startPosition.row; r <= n.endPosition.row; r++) {
      const start = r === n.startPosition.row ? n.startPosition.column : 0;
      const end = r === n.endPosition.row ? n.endPosition.column : Infinity;
      byLine.set(r + 1, [...(byLine.get(r + 1) ?? []), [start, end]]);
    }
  });
  return byLine;
}

function withoutIntervals(line, intervals) {
  let out = "", cursor = 0;
  for (const [s, e] of [...intervals].sort((a, b) => a[0] - b[0])) {
    out += line.slice(cursor, Math.max(cursor, s));
    cursor = Math.max(cursor, Math.min(e, line.length));
  }
  return out + line.slice(cursor);
}

/** Upstream _sloc_line_numbers: non-comment text that is not punctuation-only. */
function slocLines(tree, L, lines) {
  const comments = commentIntervals(tree, L);
  const out = new Set();
  lines.forEach((line, i) => {
    const text = withoutIntervals(line, comments.get(i + 1) ?? []).trim();
    if (text && ![...text].every((ch) => PUNCTUATION_ONLY.has(ch))) out.add(i + 1);
  });
  return out;
}

/** Push one search node's work in priority order (name field, declarator
 *  field, self, direct identifier child, named children) so the stack pops
 *  the most preferred candidate first. */
function pushSearchChildren(stack, n, L) {
  const named = n.namedChildren;
  for (let i = named.length - 1; i >= 0; i--) stack.push({ kind: "search", node: named[i] });
  stack.push({ kind: "directIdent", node: n });
  stack.push({ kind: "selfIdent", node: n });
  const declarator = n.childForFieldName("declarator");
  if (declarator) stack.push({ kind: "search", node: declarator });
  const name = n.childForFieldName("name");
  if (name) stack.push({ kind: "search", node: name });
}

/** The first identifier child of n, or null. */
function declDirect(n, L) {
  const direct = n.children.find((c) => L.ident.has(c.type));
  return direct ? direct.text : null;
}

/** One first-match DFS step; null means keep searching. */
function declStep(stack, L) {
  const it = stack.pop();
  const n = it.node;
  if (it.kind === "selfIdent") return L.ident.has(n.type) ? n.text : null;
  if (it.kind === "directIdent") return declDirect(n, L);
  pushSearchChildren(stack, n, L);
  return null;
}

/** Upstream _declaration_name: the name / declarator fields first, then an
 *  identifier child, then the first named child that yields a name. Iterative
 *  first-match DFS: name field, declarator field, self, direct identifier
 *  child, then named children in order. */
function declarationName(root, L) {
  const stack = [{ kind: "search", node: root }];
  while (stack.length) {
    const name = declStep(stack, L);
    if (name !== null) return name;
  }
  return null;
}

/** Upstream _assigned_name: first identifier of the nearest assignment-like ancestor. */
function assignedName(n, L) {
  for (let p = n.parent; p; p = p.parent) {
    if (!ASSIGNMENT_PARENTS.has(p.type)) continue;
    const id = p.children.find((c) => L.ident.has(c.type));
    if (id) return id.text;
  }
  return null;
}

/** Function name, or null when upstream would not report the function. */
function functionName(n, L) {
  if (L.anon.has(n.type)) return assignedName(n, L);
  return declarationName(n, L);
}

function ownerName(n) {
  const named = n.childForFieldName("name") ?? n.childForFieldName("type");
  return named?.text ?? "(anonymous)";
}

function spanSloc(sloc, start, end) {
  let k = 0;
  for (let l = start; l <= end; l++) if (sloc.has(l)) k++;
  return k;
}

/** Upstream _literal_token: keep literal kinds distinct in clone hashes. */
function literalToken(nodeType) {
  const type = nodeType.toLowerCase(); // ESTree spells kinds in PascalCase
  if (type.includes("string") || type.includes("char") || type.includes("template")) return "$STR";
  if (type.includes("float")) return "$FLOAT";
  if (type.includes("bool") || type === "true" || type === "false") return "$BOOL";
  if (type.includes("null")) return "$NONE";
  return "$LIT";
}

/** Non-comment children of a node; computed lazily because ident/literal
 *  leaves return before they are ever needed. */
function normKids(n, L) {
  return n.children.filter((c) => !L.comment.has(c.type));
}

/** Pop the top frame, handing its value to the parent; nothing left -> value. */
function finishNorm(stack, value) {
  stack.pop();
  if (!stack.length) return value;
  stack[stack.length - 1].parts.push(value);
  return null;
}

/** Push the next child frame (its kids resolve on first descent). */
function normDescend(stack) {
  const f = stack[stack.length - 1];
  const child = f.kids[f.i++];
  stack.push({ node: child, kids: null, i: 0, parts: [] });
  return null;
}

/** One post-order step; null means keep walking. Identifiers still take their
 *  $VAR number in left-to-right order (only leaves assign). */
function normStep(stack, L, vars) {
  const f = stack[stack.length - 1];
  const n = f.node;
  if (L.ident.has(n.type)) {
    if (!vars.has(n.text)) vars.set(n.text, `$VAR${vars.size + 1}`);
    return finishNorm(stack, vars.get(n.text));
  }
  if (L.literal.has(n.type)) return finishNorm(stack, literalToken(n.type));
  if (f.kids === null) f.kids = normKids(n, L);
  if (f.i < f.kids.length) return normDescend(stack);
  return finishNorm(stack, f.kids.length ? `${n.type}(${f.parts.join(",")})` : n.type);
}

function normalize(root, L, vars) {
  const stack = [{ node: root, kids: null, i: 0, parts: [] }];
  let done = null;
  while (done === null && stack.length) done = normStep(stack, L, vars);
  return done === null ? "" : done;
}

/** Upstream _body_containers: body-typed children, the `body` field, and the
 *  bodies of else/catch/... clauses. Iterative, same order. */
function bodyContainers(root, L) {
  const out = [];
  const stack = [root];
  while (stack.length) {
    const n = stack.pop();
    const containers = n.children.filter((c) => L.body.has(c.type));
    const body = n.childForFieldName("body");
    if (body && !containers.some((c) => c.id === body.id)) containers.unshift(body);
    out.push(...containers);
    const clauses = n.children.filter((c) => BODY_CLAUSES.has(c.type));
    for (let i = clauses.length - 1; i >= 0; i--) stack.push(clauses[i]);
  }
  return out;
}

/** Upstream _is_body_statement: not a comment and overlapping a SLOC line. */
function bodyStatementCount(container, ctx) {
  return container.namedChildren.filter((s) => {
    if (ctx.L.comment.has(s.type)) return false;
    for (let l = s.startPosition.row + 1; l <= s.endPosition.row + 1; l++) if (ctx.sloc.has(l)) return true;
    return false;
  }).length;
}

function isCloneCandidate(n, ctx) {
  const L = ctx.L;
  if (!(L.fn.has(n.type) || L.branch.has(n.type) || L.loop.has(n.type))) return false;
  return Math.max(0, ...bodyContainers(n, L).map((c) => bodyStatementCount(c, ctx))) >= 2;
}

function pushClone(ctx, n) {
  const start = n.startPosition.row + 1, end = n.endPosition.row + 1;
  ctx.clones.push({ file: ctx.file, start, end,
    hash: createHash("sha256").update(normalize(n, ctx.L, new Map())).digest("hex").slice(0, 12) });
}

function emitFunction(ctx, n, name, owner) {
  const start = n.startPosition.row + 1, end = n.endPosition.row + 1;
  const qualified = [...owner.path, name].join(ctx.L.sep);
  ctx.functions.push({ file: ctx.file, name, qualified,
    kind: owner.inClass ? "method" : "function", start, end, sloc: spanSloc(ctx.sloc, start, end),
    cc: cyclomatic(n, ctx.L), cog: cognitive(n, ctx.L), decorators: 0, dunder: false });
}

function childOwner(n, owner, L) {
  if (L.cls.has(n.type) || L.owner.has(n.type)) return { path: [...owner.path, ownerName(n)], inClass: true };
  if (L.scope.has(n.type)) return { path: [...owner.path, ownerName(n)], inClass: owner.inClass };
  return owner;
}

function visit(ctx, root) {
  const stack = [[root, { path: [], inClass: false }]];
  while (stack.length) {
    const [n, owner] = stack.pop();
    if (isCloneCandidate(n, ctx)) pushClone(ctx, n);
    let next = childOwner(n, owner, ctx.L);
    const name = ctx.L.fn.has(n.type) ? functionName(n, ctx.L) : null;
    if (name !== null) {
      emitFunction(ctx, n, name, owner);
      next = { path: [...owner.path, name], inClass: false };
    }
    for (const c of n.namedChildren) stack.push([c, next]);
  }
}

/** Share of the source inside outermost ERROR / MISSING nodes. */
function unreadableShare(tree, size) {
  let bytes = 0;
  const stack = [tree.rootNode];
  while (stack.length) {
    const n = stack.pop();
    if (n.type === "ERROR" || n.isMissing) bytes += n.endIndex - n.startIndex;
    else stack.push(...n.children);
  }
  return bytes / Math.max(size, 1);
}

/** One tree-sitter parser shared by every WASM language, created on first use. */
let tsParser = null;

async function loadLanguages(langs) {
  const out = {};
  for (const lang of langs) {
    const L = compile(SPECS[lang]);
    if (L.wasm) {
      if (!tsParser) {
        // The runtime WASM is vendored next to the grammars so the bundle is self-contained.
        await Parser.init({ locateFile: (name) => join(GRAMMARS, name) });
        tsParser = new Parser();
      }
      L.language = await Language.load(join(GRAMMARS, L.wasm));
    }
    out[lang] = L;
  }
  return out;
}

function langOf(file) {
  const dot = file.lastIndexOf(".");
  return dot >= 0 ? EXT_LANG[file.slice(dot).toLowerCase()] : undefined;
}

/** Parse with tree-sitter: { tree, rootNode, unreadable } where `unreadable` is
 *  the share of the source the parser could not read. `tree` is kept so the
 *  caller can free the WASM heap with tree.delete() after analyzing the file. */
async function parseTree(file, src, L) {
  tsParser.setLanguage(L.language);
  const tree = tsParser.parse(src);
  return { tree, rootNode: tree.rootNode, unreadable: tree.rootNode.hasError ? unreadableShare(tree, src.length) : 0 };
}

/** Read and parse one file: { file, L, src, tree } or an error record. */
async function load(file, langs) {
  let src;
  try { src = readFileSync(file, "utf8"); }
  catch (e) { return { file, error: String(e) }; }
  const L = langs[langOf(file)];
  if (!L) return { file, error: "unsupported extension" };
  try { return { file, L, src, tree: await parseTree(file, src, L) }; }
  catch (e) {
    return { file, skipped: true, error: `skipped: parser failed (${String(e.message ?? e).slice(0, 200)})` };
  }
}

function analyze({ file, L, src, tree }, result) {
  if (tree.rootNode.hasError) {
    if (tree.unreadable > MAX_UNREADABLE) {
      result.errors.push({ file, skipped: true, error: `skipped: ${Math.round(100 * tree.unreadable)}% unreadable to the parser` });
      return;
    }
    result.errors.push({ file, error: "parsed with syntax errors (analyzed anyway)" });
  }
  const lines = src.split("\n");
  const sloc = slocLines(tree, L, lines);
  result.files.push({ file, sloc_lines: [...sloc].sort((a, b) => a - b) });
  visit({ file, L, sloc, functions: result.functions, clones: result.clones }, tree.rootNode);
}

/** Read a JSON array of file paths (UTF-8) for --files-json. */
function readFilesJson(path) {
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch (e) {
    console.error(`analyze_generic.mjs: cannot read --files-json ${path}: ${String(e.message ?? e)}`);
    process.exit(2);
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    console.error(`analyze_generic.mjs: --files-json ${path} is not valid JSON: ${String(e.message ?? e)}`);
    process.exit(2);
  }
  if (!Array.isArray(parsed) || !parsed.every((f) => typeof f === "string")) {
    console.error(`analyze_generic.mjs: --files-json ${path} must hold a JSON array of strings`);
    process.exit(2);
  }
  return parsed;
}

/** Split argv into the file list, expanding --files-json <path> in place. */
function collectFiles(argv) {
  const files = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--files-json") {
      if (i + 1 >= argv.length) {
        console.error("analyze_generic.mjs: --files-json needs a path");
        process.exit(2);
      }
      files.push(...readFilesJson(argv[++i]));
    } else {
      files.push(argv[i]);
    }
  }
  return files;
}

async function main(argv) {
  const files = collectFiles(argv);
  const result = { files: [], functions: [], clones: [], errors: [] };
  const wanted = new Set(files.map(langOf).filter(Boolean));
  const langs = await loadLanguages([...wanted]);
  for (let i = 0; i < files.length; i += PARSE_BATCH) {
    const loaded = await Promise.all(files.slice(i, i + PARSE_BATCH).map((f) => load(f, langs)));
    for (const item of loaded) {
      if (!item.tree) {
        result.errors.push(item);
        continue;
      }
      // Free the web-tree-sitter Tree so the Emscripten WASM heap does not grow
      // with every parsed file.
      try { analyze(item, result); } finally { item.tree.tree.delete(); }
    }
  }
  console.log(JSON.stringify(result));
}

await main(process.argv.slice(2));
