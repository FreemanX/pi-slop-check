"""Self-contained Python analyzer for the pi-slop-check extension.

Rebuilds scb-check behavior using only the standard library so it runs
under python3 3.9+ without extra installs:
  - SLOC lines via tokenize (ignores comments/blanks, discards docstring-only
    string-statement lines) -- mirrors scb-check python.py _sloc_line_numbers.
  - CC: 1 + If/elif/For/While/Except/Assert/comprehensions/BoolOp/IfExp/
    comprehension-ifs -- mirrors _CYC_COMPLEXITY_NODE_TYPES.
  - Cognitive: flow breaks 1+nesting, jumps 1, boolean ops 1.
  - Directives: slop ignore[...] / slop boundary via tokenize.
  - Clones: ast-normalized block hashes, >=2 executable body statements.

Usage: python3 analyze.py <file.py> [...]  (emits JSON to stdout)
Needs Python 3.9 or newer: files using syntax newer than the running
Python (match: 3.10, except*: 3.11) are reported as per-file syntax errors.
"""

from __future__ import annotations

import ast
import collections
import functools
import hashlib
import json
import math
import os
import re
import sys
import tokenize
import warnings
from pathlib import Path

warnings.filterwarnings("ignore")

# Floor is 3.9: older Pythons fail at load with one clear message, exit 2.
# Files using syntax newer than the running Python are still per-file
# syntax errors there, because the parser itself cannot read them.
if sys.version_info < (3, 9):
    print(
        "analyze.py: needs Python 3.9 or newer "
        f"(running {sys.version.split()[0]}); use a newer python3",
        file=sys.stderr,
    )
    sys.exit(2)

# TryStar (3.11) and Match (3.10) do not exist on older Pythons: guard them
# so the analyzer loads on 3.9. Files using that syntax are still per-file
# syntax errors there, because the parser itself cannot read them.
CLONE_BLOCK_TYPES = tuple(
    t
    for t in (
        ast.FunctionDef,
        ast.AsyncFunctionDef,
        ast.If,
        ast.For,
        ast.AsyncFor,
        ast.While,
        ast.With,
        ast.AsyncWith,
        ast.Try,
        getattr(ast, "TryStar", None),
        getattr(ast, "Match", None),
    )
    if t is not None
)


def sloc_lines(source: str) -> set[int]:
    lines: set[int] = set()
    try:
        toks = tokenize.generate_tokens(iter(source.splitlines(keepends=True)).__next__)
        for tok in toks:
            if tok.type not in (
                tokenize.COMMENT,
                tokenize.DEDENT,
                tokenize.ENDMARKER,
                tokenize.INDENT,
                tokenize.NEWLINE,
                tokenize.NL,
            ):
                lines.add(tok.start[0])
    except (tokenize.TokenError, SyntaxError):  # IndentationError is a SyntaxError
        pass
    discard_docstring_lines(source, lines)
    return lines


def _is_own_line_string(node: ast.AST, text_lines: list[str]) -> tuple[int, int] | None:
    if not (
        isinstance(node, ast.Expr)
        and isinstance(node.value, ast.Constant)
        and isinstance(node.value.value, str)
    ):
        return None
    srow, scol = node.lineno, node.col_offset
    erow, ecol = node.end_lineno or srow, node.end_col_offset or 0
    first = text_lines[srow - 1] if srow - 1 < len(text_lines) else ""
    last = text_lines[erow - 1] if erow - 1 < len(text_lines) else ""
    if first[:scol].strip() or last[ecol:].strip():
        return None
    return (srow, erow)


def discard_docstring_lines(source: str, lines: set[int]) -> None:
    """Discard docstring-only string statement lines (own their lines)."""
    try:
        tree = ast.parse(source)
    except (SyntaxError, SyntaxWarning, ValueError):
        return
    text_lines = source.splitlines()
    for node in ast.walk(tree):
        span = _is_own_line_string(node, text_lines)
        if span:
            for ln in range(span[0], span[1] + 1):
                lines.discard(ln)


def complexity(node: ast.AST) -> tuple[int, int]:
    """Return (cc, cog) for a function body node."""
    cc = 1
    for child in ast.walk(node):
        if isinstance(
            child,
            (
                ast.If,
                ast.For,
                ast.AsyncFor,
                ast.While,
                ast.Assert,
                ast.IfExp,
                ast.ListComp,
                ast.SetComp,
                ast.DictComp,
                ast.GeneratorExp,
            ),
        ):
            cc += 1
        elif isinstance(child, ast.ExceptHandler):
            cc += 1
        elif isinstance(child, ast.BoolOp):
            cc += max(0, len(child.values) - 1) or 1
        elif isinstance(child, ast.comprehension):
            cc += len(child.ifs)
    cog = _cog_block(list(getattr(node, "body", [])), 0)
    return cc, cog


def _cog_block(stmts: list[ast.stmt], nesting: int) -> int:
    total = 0
    for st in stmts:
        total += _cog_node(st, nesting)
    return total


def _cog_boolop(node: ast.BoolOp, nesting: int) -> int:
    extra = max(1, len(node.values) - 1)
    return extra + sum(_cog_node(v, nesting) for v in node.values)


def _cog_jump(node: ast.AST, nesting: int) -> int:
    return 1


def _cog_orelse(ors: list[ast.stmt], nesting: int) -> int:
    if not ors:
        return 0
    if len(ors) == 1 and isinstance(ors[0], ast.If):
        return _cog_node(ors[0], nesting)  # elif: no extra else
    return 1 + nesting + _cog_block(ors, nesting + 1)  # else clause


def _cog_if(node: ast.If, nesting: int) -> int:
    return (
        1
        + nesting
        + _cog_block(node.body, nesting + 1)
        + _cog_orelse(node.orelse, nesting)
    )


def _cog_loop(node: ast.AST, nesting: int) -> int:
    return (
        1
        + nesting
        + _cog_block(node.body, nesting + 1)
        + _cog_block(node.orelse, nesting + 1)
    )


def _cog_try(node: ast.AST, nesting: int) -> int:
    score = _cog_block(node.body, nesting)
    for h in node.handlers:
        score += 1 + nesting + _cog_block(h.body, nesting + 1)
    return (
        score + _cog_block(node.orelse, nesting) + _cog_block(node.finalbody, nesting)
    )


def _cog_ifexp(node: ast.IfExp, nesting: int) -> int:
    return (
        1
        + nesting
        + _cog_node(node.body, nesting + 1)
        + _cog_node(node.orelse, nesting + 1)
    )


def _cog_default(node: ast.AST, nesting: int) -> int:
    return sum(_cog_node(child, nesting) for child in ast.iter_child_nodes(node))


_COG_HANDLERS = {
    "BoolOp": _cog_boolop,
    "Break": _cog_jump,
    "Continue": _cog_jump,
    "If": _cog_if,
    "For": _cog_loop,
    "AsyncFor": _cog_loop,
    "While": _cog_loop,
    "Try": _cog_try,
    "TryStar": _cog_try,
    "IfExp": _cog_ifexp,
}


def _cog_node(node: ast.AST, nesting: int) -> int:
    handler = _COG_HANDLERS.get(type(node).__name__)
    return handler(node, nesting) if handler else _cog_default(node, nesting)


def extract_functions(path: Path, source: str, sloc: set[int]):
    """Returns (function records, dup units, error). Units are depth-0 function
    definitions (methods kept; a class boundary resets depth), each with its
    AST node for duplicate normalization."""
    try:
        tree = ast.parse(source)
    except (SyntaxError, SyntaxWarning, ValueError) as e:
        return None, [], f"syntax error: {e}"
    funcs = []

    class Visitor(ast.NodeVisitor):
        def __init__(self):
            self.stack: list[str] = []
            self.class_stack: list[str] = []
            self.fdepth = 0
            self.units = []

        def visit_ClassDef(self, node: ast.ClassDef):
            self.class_stack.append(node.name)
            self.stack.append(node.name)
            saved, self.fdepth = self.fdepth, 0
            self.generic_visit(node)
            self.fdepth = saved
            self.stack.pop()
            self.class_stack.pop()

        def visit_FunctionDef(self, node):
            self._func(node)

        visit_AsyncFunctionDef = visit_FunctionDef

        def _func(self, node):
            qual = ".".join([*self.stack, node.name])
            kind = "method" if self.class_stack else "function"
            end = node.end_lineno or node.lineno
            span_sloc = sum(1 for ln in range(node.lineno, end + 1) if ln in sloc)
            cc, cog = complexity(node)
            funcs.append(
                {
                    "file": str(path),
                    "name": node.name,
                    "qualified": qual,
                    "kind": kind,
                    "start": node.lineno,
                    "end": end,
                    "sloc": span_sloc,
                    "cc": cc,
                    "cog": cog,
                    "decorators": len(node.decorator_list),
                    "dunder": node.name.startswith("__") and node.name.endswith("__"),
                }
            )
            if self.fdepth == 0:
                self.units.append(
                    {
                        "file": str(path),
                        "name": qual,
                        "kind": kind,
                        "start": node.lineno,
                        "end": end,
                        "node": node,
                    }
                )
            self.stack.append(node.name)
            self.fdepth += 1
            self.generic_visit(node)
            self.fdepth -= 1
            self.stack.pop()

    visitor = Visitor()
    try:
        visitor.visit(tree)
    except RecursionError:
        return None, [], "expression too deeply nested"
    return funcs, visitor.units, None


_NON_CODE_TOKENS = (
    tokenize.DEDENT,
    tokenize.ENDMARKER,
    tokenize.INDENT,
    tokenize.NEWLINE,
    tokenize.NL,
)


def _norm_code(text: str) -> str:
    """Whitespace-insensitive code text, so a re-indent keeps its identity."""
    return " ".join(text.split())


def _classify_comment(tok, ignores, boundaries, comment_col) -> None:
    comment_col[tok.start[0]] = tok.start[1]
    text = tok.string.lstrip("#").strip()
    if text.startswith("slop ignore[") and "]" in text:
        ignores.append(
            {
                "line": tok.start[0],
                "raw": text[len("slop ignore[") : text.index("]")],
                "same_line": tok.line[: tok.start[1]].strip() != "",
                "text": "# " + text,
                "_prefix": tok.line[: tok.start[1]],
            }
        )
    elif text == "slop boundary" or text.startswith(
        ("slop boundary:", "slop boundary ")
    ):
        boundaries.append({"line": tok.start[0], "text": "# " + text})


def _attach_targets(ignores, code_lines, comment_col, lines) -> None:
    """Record the code each ignore applies to: its own line, or the next code line."""
    for ig in ignores:
        prefix = ig.pop("_prefix")
        if ig["same_line"]:
            ig["target_text"] = _norm_code(prefix)
            continue
        nxt = min((ln for ln in code_lines if ln > ig["line"]), default=None)
        ig["target_text"] = (
            "" if nxt is None else _norm_code(lines[nxt - 1][: comment_col.get(nxt)])
        )


def parse_directives(source: str):
    ignores, boundaries = [], []
    code_lines: set[int] = set()
    comment_col: dict[int, int] = {}
    try:
        toks = tokenize.generate_tokens(iter(source.splitlines(keepends=True)).__next__)
        for tok in toks:
            if tok.type == tokenize.COMMENT:
                _classify_comment(tok, ignores, boundaries, comment_col)
            elif tok.type not in _NON_CODE_TOKENS:
                code_lines.add(tok.start[0])
    except (tokenize.TokenError, IndentationError):
        pass
    _attach_targets(ignores, code_lines, comment_col, source.splitlines())
    return ignores, boundaries, code_lines


def _enclosing(funcs, line: int) -> str:
    inside = [f for f in funcs if f["start"] < line <= f["end"]]
    return (
        min(inside, key=lambda f: f["end"] - f["start"])["qualified"] if inside else ""
    )


def _file_directives(f: str, src: str, funcs):
    ignores, boundaries, _ = parse_directives(src)
    return (
        [{"file": f, **ig} for ig in ignores],
        [{"file": f, **b, "func": _enclosing(funcs, b["line"])} for b in boundaries],
    )


def _intern_name(vmap: dict[str, str], name: str) -> str:
    if name not in vmap:
        vmap[name] = f"$VAR{len(vmap) + 1}"
    return vmap[name]


def _norm_constant(v: object) -> str:
    if isinstance(v, str):
        return "$STR"
    if isinstance(v, bool):
        return "$BOOL"
    if v is None:
        return "$NONE"
    if isinstance(v, int):
        return "$INT"
    return "$FLOAT" if isinstance(v, float) else "$LIT"


def _norm_children(node: ast.AST, vmap: dict[str, str]) -> str:
    parts = [type(node).__name__]
    for child in ast.iter_child_nodes(node):
        parts.append(_norm(child, vmap))
    return "(" + ",".join(parts) + ")"


def _norm(node: ast.AST, vmap: dict[str, str]) -> str:
    tname = type(node).__name__
    if tname == "Name":
        return _intern_name(vmap, node.id)
    if tname == "Constant":
        return _norm_constant(node.value)
    if tname == "arg":
        return f"arg({_intern_name(vmap, node.arg)})"
    return _norm_children(node, vmap)


def _is_type_checking_if(node: ast.AST) -> bool:
    if not isinstance(node, ast.If):
        return False
    try:
        cond = ast.unparse(node.test).strip() if hasattr(ast, "unparse") else ""
    except Exception:
        return False
    return cond in ("TYPE_CHECKING", "typing.TYPE_CHECKING")


def _is_docstring_stmt(st: ast.AST) -> bool:
    return (
        isinstance(st, ast.Expr)
        and isinstance(st.value, ast.Constant)
        and isinstance(st.value.value, str)
    )


def _stmt_has_sloc(st: ast.stmt, sloc: set[int]) -> bool:
    erow = st.end_lineno or st.lineno
    return any(st.lineno <= ln <= erow for ln in sloc)


def _exec_body_count(node: ast.AST, sloc: set[int]) -> int:
    return sum(
        1
        for st in getattr(node, "body", [])
        if not _is_docstring_stmt(st) and _stmt_has_sloc(st, sloc)
    )


def _candidate_from_node(path: Path, node: ast.AST) -> dict:
    h = hashlib.sha256(_norm(node, {}).encode()).hexdigest()[:12]
    return {
        "file": str(path),
        "start": node.lineno,
        "end": node.end_lineno or node.lineno,
        "hash": h,
    }


def clone_candidates(path: Path, source: str, sloc: set[int]):
    try:
        tree = ast.parse(source)
    except (SyntaxError, SyntaxWarning, ValueError):
        return []
    try:
        return [
            _candidate_from_node(path, node)
            for node in ast.walk(tree)
            if isinstance(node, CLONE_BLOCK_TYPES)
            and not _is_type_checking_if(node)
            and _exec_body_count(node, sloc) >= 2
        ]
    except RecursionError:
        return []


def crap_of(cc: int, cov: float) -> float:
    """CRAP = CC^2 * (1-COV)^3 + CC, COV clamped to [0,1], rounded to 4dp."""
    c = min(1.0, max(0.0, cov))
    return round(cc * cc * (1.0 - c) ** 3 + cc, 4)


def _lcov_da(cur: dict, raw: str) -> None:
    """Fold one DA: record into the current SF section (malformed lines skipped)."""
    parts = raw[3:].split(",")
    try:
        line, hits = int(parts[0]), int(parts[1])
    except (ValueError, IndexError):
        return
    cur["da"][line] = max(hits, cur["da"].get(line, 0))


def _lcov_brda(cur: dict, raw: str) -> None:
    """Fold one BRDA: record into the current SF section (malformed lines skipped)."""
    parts = raw[5:].split(",")
    try:
        key = (int(parts[0]), int(parts[1]), int(parts[2]))
    except (ValueError, IndexError):
        return
    taken = parts[3] if len(parts) > 3 else "-"
    try:
        n = 0 if taken == "-" else int(taken)
    except ValueError:
        n = 0
    cur["brda"][key] = max(n, cur["brda"].get(key, 0))


def _lcov_line(out: dict[str, dict], cur: dict | None, raw: str) -> dict | None:
    """Fold one LCOV line into the bundle; returns the current SF section."""
    if raw.startswith("SF:"):
        return out.setdefault(raw[3:].strip(), {"da": {}, "brda": {}})
    if cur is None:
        return None
    if raw.startswith("DA:"):
        _lcov_da(cur, raw)
    elif raw.startswith("BRDA:"):
        _lcov_brda(cur, raw)
    return cur


def _lcov_file(out: dict[str, dict], path: str) -> None:
    try:
        text = Path(path).read_text(encoding="utf-8")
    except (OSError, UnicodeError) as e:
        print(f"analyze.py: cannot read coverage file {path}: {e}", file=sys.stderr)
        sys.exit(2)
    cur = None
    for raw in text.splitlines():
        cur = _lcov_line(out, cur, raw)


def lcov_parse(paths: list[str]) -> dict[str, dict]:
    """Parse LCOV coverage files into {key: {"da": {line: hits}, "brda": {(line,block,branch): taken}}}.
    Only SF:/DA:/BRDA:/end_of_record matter, malformed lines skipped. Repeated
    records merge by OR (a line counts hit if any record says so)."""
    out: dict[str, dict] = {}
    for path in paths:
        _lcov_file(out, path)
    return out


def _suffix_match(path: str, keys) -> str | None:
    """Longest report key matching path; a tie between distinct keys means no
    match. The path must end with '/' + the whole key: a basename-only match
    would confuse files like pkg/sub/__init__.py and other/__init__.py."""
    cands = [
        k
        for k in keys
        if path == k
        or (path.endswith("/" + k) and not k.startswith("/"))
        or (k.endswith("/" + path) and not path.startswith("/"))
    ]
    if not cands:
        return None
    best = max(len(k) for k in cands)
    winners = sorted({k for k in cands if len(k) == best})
    return winners[0] if len(winners) == 1 else None


def _brda_in_span(sec: dict | None, start: int, end: int) -> list:
    if not sec:
        return []
    return [(k, v) for k, v in sec["brda"].items() if start <= k[0] <= end]


def _brda_fraction(brda: list) -> tuple[float, dict]:
    taken = sum(1 for _, v in brda if v > 0)
    return round(taken / len(brda), 4), {
        "kind": "brda",
        "hit": taken,
        "total": len(brda),
    }


def _line_fraction(da: dict, start: int, end: int) -> tuple[float | None, dict]:
    """Covered / listed executable lines in [start,end]. Listed = lines with a
    DA record (LCOV). Coverage tools list a
    multi-line statement once, on its first line, so SLOC lines are the wrong
    denominator: continuation lines would read as uncovered. No listed line
    in the span -> (None, detail with no_listed): the function is left out
    of the CRAP checked count, never read 1.0 or 0.0 silently."""
    listed = [ln for ln in range(start, end + 1) if ln in da]
    if not listed:
        return None, {"kind": "lines", "hit": 0, "total": 0, "no_listed": True}
    hit = sum(1 for ln in listed if da[ln] > 0)
    return round(hit / len(listed), 4), {
        "kind": "lines",
        "hit": hit,
        "total": len(listed),
    }


def function_coverage(
    start: int, end: int, sec: dict | None
) -> tuple[float | None, dict]:
    """Coverage of one function: the BRDA-taken fraction when any BRDA record
    lies in the span, else covered / listed executable lines. A file absent
    from the report reads 0.0 (counted as uncovered); a span with no listed
    line in a report that contains its file reads None (not checked). Returns
    (coverage, detail) where detail is {kind, hit, total} with kind
    "lines" or "brda", plus "absent": True when the file is absent from
    the report and "no_listed": True when the span holds no listed line."""
    if sec is None:
        return 0.0, {"kind": "lines", "hit": 0, "total": 0, "absent": True}
    brda = _brda_in_span(sec, start, end)
    if brda:
        return _brda_fraction(brda)
    return _line_fraction(sec["da"], start, end)


def _read_files_json(path: str) -> list[str]:
    """Read a UTF-8 JSON array of file paths for --files-json."""
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, UnicodeError) as e:
        print(f"analyze.py: cannot read --files-json {path}: {e}", file=sys.stderr)
        sys.exit(2)
    except ValueError as e:
        print(
            f"analyze.py: --files-json {path} is not valid JSON: {e}", file=sys.stderr
        )
        sys.exit(2)
    if not isinstance(data, list) or not all(isinstance(f, str) for f in data):
        print(
            f"analyze.py: --files-json {path} must hold a JSON array of strings",
            file=sys.stderr,
        )
        sys.exit(2)
    return data


def _split_argv(argv: list[str]) -> tuple[list[str], list[str], bool, str | None]:
    """Split argv into (coverage paths, files, directives_only, base dir)."""
    directives_only = "--directives-only" in argv
    cov_paths: list[str] = []
    files: list[str] = []
    base: str | None = None
    rest = [a for a in argv if a != "--directives-only"]
    i = 0
    while i < len(rest):
        if rest[i] in ("--coverage", "--base"):
            flag = rest[i]
            i += 1
            if i >= len(rest):
                print(f"analyze.py: {flag} needs a value", file=sys.stderr)
                sys.exit(2)
            if flag == "--base":
                base = rest[i]
            else:
                cov_paths.append(rest[i])
        elif rest[i] == "--files-json":
            i += 1
            if i >= len(rest):
                print("analyze.py: --files-json needs a value", file=sys.stderr)
                sys.exit(2)
            files.extend(_read_files_json(rest[i]))
        else:
            files.append(rest[i])
        i += 1
    return cov_paths, files, directives_only, base


def _real_match(path: str, keys) -> str | None:
    """The one absolute report key that names the same file as path after
    realpath: /tmp and $TMPDIR on macOS (/private/...) or a symlinked checkout
    spell one file two ways. None when no key, or more than one, resolves there."""
    real = os.path.realpath(path)
    hits = sorted(
        {k for k in keys if k.startswith("/") and _realpath_cached(k) == real}
    )
    return hits[0] if len(hits) == 1 else None


@functools.lru_cache(maxsize=None)
def _realpath_cached(p: str) -> str:
    return os.path.realpath(p)


def _match_coverage(path: str, keys, base: str | None) -> str | None:
    """Match the file as given (or the same file by realpath), else its path
    relative to base (the display path). The last form lets absolute SF keys
    from a different directory match files that were staged into a temp dir."""
    hit = _suffix_match(path, keys) or _real_match(path, keys)
    if hit or not base:
        return hit
    rel = os.path.relpath(os.path.realpath(path), os.path.realpath(base))
    return None if rel.startswith("..") else _suffix_match(rel, keys)


def _apply_coverage(
    funcs: list[dict], cov: dict | None, path: str, base: str | None
) -> bool:
    """Attach coverage/crap/detail to each function record. Returns file matched."""
    matched = _match_coverage(path, cov.keys(), base) if cov is not None else None
    sec = cov[matched] if matched else None
    for fn in funcs:
        if cov is None:
            fn["coverage"], fn["crap"], fn["coverage_detail"] = None, None, None
        else:
            c, detail = function_coverage(fn["start"], fn["end"], sec)
            fn["coverage"], fn["crap"], fn["coverage_detail"] = (
                c,
                (crap_of(fn["cc"], c) if c is not None else None),
                detail,
            )
    return matched is not None


DUP_THRESHOLD = 0.8
DUP_MIN_LINES = 4
DUP_MIN_NODES = 20
DUP_PAIR_CAP = 2000

_DUP_VALUE = "v"
_DUP_CALLEE = "c"
_DUP_SYM = ":symbol"
_DUP_LIT = ":literal"
_DUP_BLOCK_FIELDS = {"body", "orelse", "finalbody"}
_DUP_OPERATORS = (ast.operator, ast.unaryop, ast.boolop, ast.cmpop)

_DupSub = collections.namedtuple("_DupSub", "node mode")
_DupBlock = collections.namedtuple("_DupBlock", "stmts")


def _dup_name(node, mode):
    return ("symbol", node.id) if mode == _DUP_CALLEE else _DUP_SYM


def _dup_attribute(node, mode):
    attr = ("symbol", node.attr) if mode == _DUP_CALLEE else _DUP_SYM
    return ["attr", _DupSub(node.value, _DUP_VALUE), attr]


def _dup_call(node, mode):
    parts = ["call", _DupSub(node.func, _DUP_CALLEE)]
    parts += [_DupSub(a, _DUP_VALUE) for a in node.args + node.keywords]
    return parts


def _dup_arguments(node, mode):
    # Count only: names, defaults and annotations are not structure.
    args = node.posonlyargs + node.args + node.kwonlyargs
    count = len(args) + (node.vararg is not None) + (node.kwarg is not None)
    return ("params",) + (_DUP_SYM,) * count


def _dup_decorators(node):
    # A decorator changes what the function does, so it is structure.
    return [_DupSub(d, _DUP_CALLEE) for d in node.decorator_list]


def _dup_function(node, mode):
    tag = type(node).__name__.lower()
    return (
        [tag, _DupSub(node.args, _DUP_VALUE)]
        + _dup_decorators(node)
        + [_DupBlock(node.body)]
    )


def _dup_class(node, mode):
    heads = [_DupSub(c, _DUP_VALUE) for c in node.bases + node.keywords]
    return ["class"] + _dup_decorators(node) + heads + [_DupBlock(node.body)]


def _dup_ann_assign(node, mode):
    # The annotation drops; the statement shape stays.
    kids = [_DupSub(c, _DUP_VALUE) for c in (node.target, node.value) if c is not None]
    return ["annassign"] + kids


def _dup_constant(node, mode):
    return _DUP_LIT


_DUP_OVERRIDES = {
    ast.Name: _dup_name,
    ast.Constant: _dup_constant,
    ast.Attribute: _dup_attribute,
    ast.Call: _dup_call,
    ast.arguments: _dup_arguments,
    ast.FunctionDef: _dup_function,
    ast.AsyncFunctionDef: _dup_function,
    ast.ClassDef: _dup_class,
    ast.AnnAssign: _dup_ann_assign,
}


def _dup_cmp_ops(items):
    return ("ops",) + tuple(type(op).__name__ for op in items)


def _dup_field_list(field, items):
    if field in _DUP_BLOCK_FIELDS:
        return [_DupBlock(items)]
    if items and isinstance(items[0], ast.cmpop):
        return [_dup_cmp_ops(items)]
    return [_DupSub(v, _DUP_VALUE) for v in items if isinstance(v, ast.AST)]


def _dup_field_parts(field, value):
    if isinstance(value, ast.expr_context):
        return []
    if isinstance(value, _DUP_OPERATORS):
        return [type(value).__name__]
    if isinstance(value, ast.AST):
        return [_DupSub(value, _DUP_VALUE)]
    if isinstance(value, list):
        return _dup_field_list(field, value)
    if isinstance(value, int) and not isinstance(value, bool):
        return [value]
    return []


def _dup_generic(node):
    parts = [type(node).__name__.lower()]
    for field, value in ast.iter_fields(node):
        parts += _dup_field_parts(field, value)
    return parts


def _dup_shape(node, mode):
    override = _DUP_OVERRIDES.get(type(node))
    return override(node, mode) if override else _dup_generic(node)


def _dup_children(shape):
    if not isinstance(shape, list):
        return []
    kids = []
    for part in shape:
        if isinstance(part, _DupSub):
            kids.append(part)
        elif isinstance(part, _DupBlock):
            kids.extend(_DupSub(s, _DUP_VALUE) for s in part.stmts)
    return kids


def _dup_block_norm(stmts, cache):
    # A leading docstring reads as a comment: dropped.
    if stmts and _is_docstring_stmt(stmts[0]):
        stmts = stmts[1:]
    return ("block",) + tuple(cache[(id(s), _DUP_VALUE)] for s in stmts)


def _dup_assemble(shape, cache):
    if not isinstance(shape, list):
        return shape
    norm = []
    for part in shape:
        if isinstance(part, _DupSub):
            norm.append(cache[(id(part.node), part.mode)])
        elif isinstance(part, _DupBlock):
            norm.append(_dup_block_norm(part.stmts, cache))
        else:
            norm.append(part)
    return tuple(norm)


def dup_normalize(node):
    """Normalized tree for one FunctionDef/AsyncFunctionDef. Iterative."""
    cache = {}
    shapes = {}
    stack = [(node, _DUP_VALUE)]
    while stack:
        current, mode = stack[-1]
        key = (id(current), mode)
        if key not in shapes:
            shapes[key] = _dup_shape(current, mode)
            kids = _dup_children(shapes[key])
            if kids:
                stack.extend(reversed(kids))
                continue
        stack.pop()
        cache[key] = _dup_assemble(shapes.pop(key), cache)
    return cache[(id(node), _DUP_VALUE)]


def _dup_atom(atom):
    if isinstance(atom, str):
        return '"' + atom.replace("\\", "\\\\").replace('"', '\\"') + '"'
    return str(atom)


def _dup_child_text(child, whole):
    return whole[id(child)] if isinstance(child, tuple) else _dup_atom(child)


def _dup_push(stack, node, whole, out):
    stack.append((node, True))
    for child in reversed(node):
        if isinstance(child, tuple):
            if id(child) not in whole:
                stack.append((child, False))
        else:
            out.add(_dup_atom(child))


def dup_prints(root):
    """Frozenset of every subtree print plus every atom print. Iterative."""
    whole = {}
    out = set()
    stack = [(root, False)]
    while stack:
        node, expanded = stack.pop()
        if not isinstance(node, tuple):
            out.add(_dup_atom(node))
            continue
        if expanded:
            whole[id(node)] = (
                "(" + " ".join(_dup_child_text(c, whole) for c in node) + ")"
            )
            out.add(whole[id(node)])
            continue
        _dup_push(stack, node, whole, out)
    return frozenset(out)


def _dup_nodes(root):
    """Every tuple and every atom counts one. Iterative."""
    total = 0
    stack = [root]
    while stack:
        node = stack.pop()
        total += 1
        if isinstance(node, tuple):
            stack.extend(node)
    return total


def dup_jaccard(left, right):
    shared = len(left & right)
    total = len(left) + len(right) - shared
    return shared / total if total else 0.0


def _dup_rank(entries):
    """Each entry's prints as sorted ints, the rarest print first."""
    count = collections.Counter(p for e in entries for p in e["prints"])
    rank = {p: r for r, p in enumerate(sorted(count, key=count.get))}
    return [sorted(rank[p] for p in e["prints"]) for e in entries]


def _dup_prefix_len(size, threshold):
    return min(size, size - math.ceil(threshold * size - 1e-9) + 1)


def _dup_probe(i, ranked, index, threshold):
    """Earlier entries sharing a rare prefix print; records i in the index."""
    probe = ranked[i][: _dup_prefix_len(len(ranked[i]), threshold)]
    cands = {j for rank in probe for j in index.get(rank, ())}
    for rank in probe:
        index.setdefault(rank, []).append(i)
    return cands


def _dup_endpoint_key(entry):
    return (entry["file"], entry["name"], entry["start"], entry["end"])


def dup_pairs(entries, threshold=DUP_THRESHOLD):
    """Every unordered pair at or above threshold. Pruned but exact: entries are
    visited smallest-first; a pair is scored only if the sizes allow the
    threshold ratio and the rarest prints overlap (prefix filter)."""
    ranked = _dup_rank(entries)
    sets = [frozenset(r) for r in ranked]
    index = {}
    seen = []
    pairs = []
    order = sorted(range(len(entries)), key=lambda k: len(ranked[k]))
    for i in order:
        size = len(ranked[i])
        cands = _dup_probe(i, ranked, index, threshold) if threshold > 0 else seen
        for j in cands:
            if threshold > 0 and len(ranked[j]) / size < threshold:
                continue
            score = dup_jaccard(sets[i], sets[j])
            if score >= threshold:
                first, second = sorted((entries[i], entries[j]), key=_dup_endpoint_key)
                pairs.append((score, first, second))
        seen.append(i)
    pairs.sort(key=lambda p: (-p[0], _dup_endpoint_key(p[1]), _dup_endpoint_key(p[2])))
    return pairs


def _dup_collect(units):
    """Normalize one file's units, drop below the minima, attach prints and node
    counts, and release the AST. Ceiling: prints stay as strings for the whole run
    (about nodes x depth chars per unit); a per-print digest would shrink that."""
    kept = []
    for u in units:
        tree = dup_normalize(u["node"])
        nodes = _dup_nodes(tree)
        if u["end"] - u["start"] + 1 >= DUP_MIN_LINES and nodes >= DUP_MIN_NODES:
            kept.append(
                {
                    "file": u["file"],
                    "name": u["name"],
                    "start": u["start"],
                    "end": u["end"],
                    "nodes": nodes,
                    "prints": dup_prints(tree),
                }
            )
    return kept


def _dup_endpoint(entry):
    return {k: entry[k] for k in ("file", "name", "start", "end")}


def _dup_emit(pair):
    score, first, second = pair
    return {
        "a": _dup_endpoint(first),
        "b": _dup_endpoint(second),
        "score": round(score, 4),
        "nodes_a": first["nodes"],
        "nodes_b": second["nodes"],
    }


_MUT_BOOL = {"and": ("or", "and-or"), "or": ("and", "or-and")}
_MUT_BIN = {
    "+": ("-", "add-sub"),
    "-": ("+", "sub-add"),
    "*": ("/", "mul-div"),
    "/": ("*", "div-mul"),
    "//": ("/", "floordiv-div"),
    "%": ("/", "mod-div"),
}
_MUT_CMP = {
    "<": ("<=", "lt-le"),
    "<=": ("<", "le-lt"),
    ">": (">=", "gt-ge"),
    ">=": (">", "ge-gt"),
    "==": ("!=", "eq-ne"),
    "!=": ("==", "ne-eq"),
    "is": ("is not", "is-isnot"),
    "is not": ("is", "isnot-is"),
    "in": ("not in", "in-notin"),
    "not in": ("in", "notin-in"),
}
_MUT_CMP_OPS = {
    ast.Lt: "<",
    ast.LtE: "<=",
    ast.Gt: ">",
    ast.GtE: ">=",
    ast.Eq: "==",
    ast.NotEq: "!=",
    ast.Is: "is",
    ast.IsNot: "is not",
    ast.In: "in",
    ast.NotIn: "not in",
}
_MUT_BIN_OPS = {
    ast.Add: "+",
    ast.Sub: "-",
    ast.Mult: "*",
    ast.Div: "/",
    ast.FloorDiv: "//",
    ast.Mod: "%",
}


def _mut_pattern(text):
    """Regex for one operator surface: word ops need boundaries, symbols not."""
    return (
        r"\b" + r"\s+".join(map(re.escape, text.split(" "))) + r"\b"
        if text[0].isalpha()
        else re.escape(text)
    )


def _mut_find(lines, span, surface):
    """Locate surface in a source span; (line, col, end_line, end_col, text) or None.
    lines are bytes and columns are UTF-8 byte offsets, as ast reports them and
    as the splice applies them. Comments are blanked (offsets kept) so a `#`
    note can never match. Only same-line matches: cross-line word ops are
    vanishingly rare, skip them."""
    (sline, scol), (eline, ecol) = span
    chunks = []
    if sline == eline:
        chunks = [(sline, lines[sline - 1][scol:ecol], scol)]
    else:
        chunks = [(sline, lines[sline - 1][scol:], scol)]
        chunks += [(ln, lines[ln - 1], 0) for ln in range(sline + 1, eline)]
        chunks.append((eline, lines[eline - 1][:ecol], 0))
    for ln, text, base in chunks:
        masked = re.sub(rb"#.*", lambda m: b" " * len(m.group(0)), text)
        m = re.search(_mut_pattern(surface).encode(), masked)
        if m:
            return (
                ln,
                base + m.start(),
                ln,
                base + m.end(),
                text[m.start() : m.end()].decode(),
            )
    return None


def _mut_gap(node_a, node_b):
    return (
        (node_a.end_lineno or node_a.lineno, node_a.end_col_offset),
        (node_b.lineno, node_b.col_offset),
    )


def _mut_boolop(node, lines):
    kw = "and" if isinstance(node.op, ast.And) else "or"
    out = []
    for i in range(len(node.values) - 1):
        hit = _mut_find(lines, _mut_gap(node.values[i], node.values[i + 1]), kw)
        if hit:
            out.append((hit, _MUT_BOOL[kw][0], _MUT_BOOL[kw][1]))
    return out


def _mut_compare(node, lines):
    operands = [node.left] + list(node.comparators)
    out = []
    for i, op in enumerate(node.ops):
        surface = _MUT_CMP_OPS[type(op)]
        hit = _mut_find(lines, _mut_gap(operands[i], operands[i + 1]), surface)
        if hit:
            out.append((hit, _MUT_CMP[surface][0], _MUT_CMP[surface][1]))
    return out


def _mut_binop(node, lines):
    surface = _MUT_BIN_OPS.get(type(node.op))
    if surface is None:
        return []
    hit = _mut_find(lines, _mut_gap(node.left, node.right), surface)
    if not hit:
        return []
    return [(hit, _MUT_BIN[surface][0], _MUT_BIN[surface][1])]


def _mut_unaryop(node, lines):
    if isinstance(node.op, ast.Not):
        span = (
            (node.lineno, node.col_offset),
            (node.operand.lineno, node.operand.col_offset),
        )
        hit = _mut_find(lines, span, "not")
        return [(hit, "", "not-del")] if hit else []
    if isinstance(node.op, ast.USub):
        span = (
            (node.lineno, node.col_offset),
            (node.operand.lineno, node.operand.col_offset),
        )
        hit = _mut_find(lines, span, "-")
        return [(hit, "+", "neg-pos")] if hit else []
    return []


def _mut_constant(node, lines):
    v = node.value
    if isinstance(v, bool):
        rep, tag = ("False", "true-false") if v else ("True", "false-true")
    elif isinstance(v, int) and v in (0, 1):
        rep, tag = ("1", "zero-one") if v == 0 else ("0", "one-zero")
    else:
        return []
    text = lines[node.lineno - 1][node.col_offset : node.end_col_offset].decode()
    return [
        (
            (
                node.lineno,
                node.col_offset,
                node.end_lineno or node.lineno,
                node.end_col_offset,
                text,
            ),
            rep,
            tag,
        )
    ]


def _mut_node_sites(node, lines):
    if isinstance(node, ast.BoolOp):
        return _mut_boolop(node, lines)
    if isinstance(node, ast.Compare):
        return _mut_compare(node, lines)
    if isinstance(node, ast.BinOp):
        return _mut_binop(node, lines)
    if isinstance(node, ast.UnaryOp):
        return _mut_unaryop(node, lines)
    if isinstance(node, ast.Constant):
        return _mut_constant(node, lines)
    return []


def _mut_enclosing(funcs, line):
    inside = [f for f in funcs if f["start"] <= line <= f["end"]]
    if not inside:
        return None
    return min(inside, key=lambda f: f["end"] - f["start"])


def _site_covered(da, f, line):
    """Hit state of the listed executable line that starts the statement
    holding a site: the greatest DA line in [function start, site line].
    Coverage tools list a multi-line statement only once (first line), so a
    site on a continuation line takes its statement's state. No listed line
    before the site in the function -> False (never ran)."""
    start = max((ln for ln in da if f["start"] <= ln <= line), default=None)
    return start is not None and da[start] > 0


def _mut_bind(raw, path, funcs, da):
    bound = []
    for line, col, eline, ecol, op, original, replacement in raw:
        f = _mut_enclosing(funcs, line)
        if f is None:
            continue
        bound.append(
            {
                "file": path,
                "function": f["qualified"],
                "line": line,
                "col": col,
                "end_line": eline,
                "end_col": ecol,
                "op": op,
                "original": original,
                "replacement": replacement,
                "covered": None if da is None else _site_covered(da, f, line),
            }
        )
    bound.sort(key=lambda s: (s["line"], s["col"]))
    return bound


_LINE_BREAK = re.compile(rb"\r\n|\r|\n")


def _line_starts(data):
    """Byte offset of each line start; breaks are \\n, \\r\\n and \\r only, as the
    tokenizer counts them (str.splitlines also splits on form feed and U+2028)."""
    return [0] + [m.end() for m in _LINE_BREAK.finditer(data)]


def mut_discover(source, path, funcs, da):
    """All mutation sites in source bound to functions. da None = no
    coverage file. Columns are UTF-8 byte offsets. Module-level sites are
    dropped (per-function reference); f-string contents are skipped."""
    tree = ast.parse(source)
    lines = _LINE_BREAK.split(source.encode())
    raw = []
    stack = [(tree, False)]
    while stack:
        node, in_f = stack.pop()
        if isinstance(node, (ast.JoinedStr, ast.FormattedValue)):
            in_f = True
        if not in_f:
            for hit, rep, tag in _mut_node_sites(node, lines):
                ln, col, eln, ecl, text = hit
                raw.append((ln, col, eln, ecl, tag, text, rep))
        for child in ast.iter_child_nodes(node):
            stack.append((child, in_f))
    return _mut_bind(raw, path, funcs, da)


def _mut_da(cov, path, base):
    """DA line -> hits for the file ({} when the report lacks it), or None
    without a coverage file."""
    if cov is None:
        return None
    matched = _match_coverage(path, cov.keys(), base)
    return cov[matched]["da"] if matched else {}


def _apply_offsets(data, spec):
    begins = _line_starts(data)
    s = begins[spec["start_line"] - 1] + spec["start_col"]
    e = begins[spec["end_line"] - 1] + spec["end_col"]
    return s, e


def _apply_main(argv):
    """Apply one JSON-described splice to a file, in place (byte-exact)."""
    try:
        i = argv.index("--apply-mutation")
        spec = json.loads(Path(argv[i + 1]).read_text(encoding="utf-8"))
        dest = argv[i + 2]
        raw = Path(dest).read_bytes()
    except (ValueError, IndexError, OSError) as e:
        print(
            f"analyze.py: --apply-mutation needs <site.json> <file>: {e}",
            file=sys.stderr,
        )
        sys.exit(2)
    try:
        bom = b""
        body = raw
        if raw.startswith(b"\xef\xbb\xbf"):
            bom, body = raw[:3], raw[3:]
        s, e = _apply_offsets(body, spec)
        want = spec["original"].encode()
        if body[s:e] != want:
            raise ValueError(
                f"original mismatch at {spec['start_line']}:{spec['start_col']}"
            )
        spliced = body[:s] + spec["replacement"].encode() + body[e:]
        Path(dest).write_bytes(bom + spliced)
    except (ValueError, IndexError, KeyError) as e:
        print(f"analyze.py: cannot apply mutation: {e}", file=sys.stderr)
        sys.exit(2)


def main(argv):
    # --directives-only: parse suppression comments without the full analysis
    # (used on base revisions to decide which comments pre-date a change).
    want_sites = "--mut-sites" in argv  # mutation discovery runs only when asked
    cov_paths, files, directives_only, base = _split_argv(
        [a for a in argv if a != "--mut-sites"]
    )
    cov = lcov_parse(cov_paths) if cov_paths else None
    out_files, out_funcs, out_clones, out_ign, out_bnd, errors = [], [], [], [], [], []
    kept = []
    out_sites = []
    for f in files:
        p = Path(f)
        try:
            src = p.read_text(encoding="utf-8-sig")
        except (OSError, UnicodeError) as e:
            errors.append({"file": f, "error": str(e)})
            continue
        sloc = sloc_lines(src)
        funcs, units, err = extract_functions(p, src, sloc)
        if err:
            errors.append({"file": f, "error": err})
            continue
        matched = _apply_coverage(funcs, cov, f, base)
        ign, bnd = _file_directives(f, src, funcs)
        out_ign.extend(ign)
        out_bnd.extend(bnd)
        if directives_only:
            continue
        out_files.append(
            {"file": f, "sloc_lines": sorted(sloc), "coverage_matched": matched}
        )
        out_funcs.extend(funcs)
        out_clones.extend(clone_candidates(p, src, sloc))
        kept.extend(_dup_collect(units))
        if want_sites:
            out_sites.extend(mut_discover(src, f, funcs, _mut_da(cov, f, base)))
    found = dup_pairs(kept)
    print(
        json.dumps(
            {
                "files": out_files,
                "functions": out_funcs,
                "clones": out_clones,
                "ignores": out_ign,
                "boundaries": out_bnd,
                "errors": errors,
                "mut_sites": out_sites,
                "dup_pairs": [_dup_emit(p) for p in found[:DUP_PAIR_CAP]],
                "dup_units": len(kept),
                "dup_truncated": len(found) > DUP_PAIR_CAP,
            }
        )
    )


if __name__ == "__main__":
    if "--apply-mutation" in sys.argv:
        _apply_main(sys.argv[1:])
    else:
        main(sys.argv[1:])
