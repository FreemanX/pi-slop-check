#!/bin/bash
# Regenerate test fixtures. Kept in-repo (not /tmp) so the suite is
# self-contained.
set -eu
D="$(cd "$(dirname "$0")" && pwd)"

cat > "$D/clones.py" <<'EOF'
def handle_a(items):
    out = []
    for it in items:
        if it is None:
            continue
        out.append(str(it))
    return out

def handle_b(elems):
    res = []
    for el in elems:
        if el is None:
            continue
        res.append(str(el))
    return res
EOF

cat > "$D/god.py" <<'EOF'
def process(kind, a, b, c, d, e):
    if kind == "a":
        x = 1
    elif kind == "b":
        x = 2
    elif kind == "c":
        x = 3
    elif kind == "d":
        x = 4
    elif kind == "e":
        x = 5
    else:
        x = 6
    for i in range(a):
        if i > b:
            x += i
        while x < c:
            x += 1
            if x > d:
                break
    try:
        y = x / e
    except ZeroDivisionError:
        y = 0
    assert y >= 0
    return x + y
EOF

cat > "$D/wrap.py" <<'EOF'
def real_work(x, y):
    return x + y

def wrapper(x, y):
    return real_work(x, y)

def uses_it():
    return wrapper(1, 2)
EOF

cat > "$D/dir.py" <<'EOF'
def f(xs):
    out = []
    for i in range(len(xs)):  # slop ignore[for-range-len]
        out.append(xs[i])
    return out

def g(cfg):
    # slop boundary: legacy validation
    if cfg is None:
        raise ValueError("bad")
    if not isinstance(cfg, dict):
        raise ValueError("bad")
    return cfg.get("k", {})
EOF

cat > "$D/ui.js" <<'EOF'
function renderList(items, opts) {
  const out = [];
  for (const it of items) {
    if (!it) continue;
    out.push(opts.prefix + it.name);
  }
  return out;
}
const fmt = (x) => x == null ? "n/a" : String(x);
module.exports = { renderList, fmt };
EOF

cat > "$D/sample.ts" <<'EOF'
function findMatches(text: string, rules: any[]): string[] {
  const out: string[] = [];
  for (const r of rules) {
    if (r.kind === "exact") out.push(text);
    else if (r.kind === "regex") out.push(text);
    else out.push(text);
  }
  return out;
}
class Searcher {
  run(q: string): string[] {
    return q ? [q] : [];
  }
}
EOF

cat > "$D/single.py" <<'EOF'
def wrap(a):
    return a

def one(x): return wrap(x)

def two(x):
    return wrap(x)
EOF

cat > "$D/block.ts" <<'EOF'
/* license header
   multi-line */
import { x } from "./y";
export class Searcher {
  run(q: string): string[] {
    return q ? [q] : [];
  }
}
const id = (v) => v;
const wrap2 = (a, b) => real(a, b);
EOF

printf 'def broken(:\n' > "$D/syntax.py"
: > "$D/empty.py"
python3 -c "open('$D/latin1.py','wb').write(b'x = \"caf\xe9\"\nprint(x)\n')"
cat > "$D/tc.py" <<'EOF'
import typing
if typing.TYPE_CHECKING:
    import os

def f(x):
    return g(x)
EOF
mkdir -p "$D/sub"
mkdir -p "$D/native"
cp /dev/null "$D/native/.keep"
cat > "$D/native/god.c" <<'EOF'
#include <stdio.h>

/* block comment
   spanning lines */
int classify(int kind, int a, int b) {
    int x = 0;
    if (kind == 1) {
        x = 1;
    } else if (kind == 2) {
        x = 2;
    }
    switch (a) {
        case 1: x += 1; break;
        case 2: x += 2; break;
        default: x = 0;
    }
    for (int i = 0; i < b && i < 10; i++) {
        x += i;
    }
    while (x > 100) x--;
    return x > 0 ? x : -x;
}
EOF
cat > "$D/native/sample.cpp" <<'EOF'
namespace ns {
class Widget {
 public:
  int area(int w, int h) const {
    if (w <= 0 || h <= 0) {
      return 0;
    }
    return w * h;
  }
};
}  // namespace ns

int apply(int v) {
  auto f = [](int x) { return x ? x : 1; };
  try {
    return f(v);
  } catch (...) {
    return -1;
  }
}
EOF
cat > "$D/native/lib.rs" <<'EOF'
// line comment
pub struct Counter { n: i32 }

impl Counter {
    pub fn step(&mut self, k: i32) -> i32 {
        match k {
            0 => 0,
            1 | 2 => 1,
            _ => {
                if k > 10 && self.n > 0 { 2 } else { 3 }
            }
        }
    }
}

fn total(xs: &[i32]) -> i32 {
    let mut s = 0;
    for x in xs {
        if *x < 0 { continue; }
        s += x;
    }
    s
}
EOF
cat > "$D/native/dup.c" <<'EOF'
int sum_pos(int *v, int n) {
    int s = 0;
    for (int i = 0; i < n; i++) {
        if (v[i] > 0) s += v[i];
    }
    return s;
}

int sum_big(int *w, int m) {
    int t = 0;
    for (int j = 0; j < m; j++) {
        if (w[j] > 0) t += w[j];
    }
    return t;
}
EOF
cat > "$D/native/BufferTest.cpp" <<'EOF'
int test_only() { return 1; }
EOF

cat > "$D/native/cb.ts" <<'EOF'
export function total(items: number[]): number {
  return items
    .map((x) => (x > 0 ? x : 0))
    .reduce((a, b) => a + b, 0);
}
const pick = [1, 2].filter((v) => v > 1 && v < 5);
EOF
cat > "$D/native/macro.cpp" <<'EOF'
int ok_fn(int a) {
    if (a > 0) return a;
    return 0;
}
int other(int b) {
    return b + 1;
}
int third(int c) {
    return c * 2;
}
int fourth(int d) {
    return d - 1;
}
UNKNOWN_MACRO(@@)
EOF
cat > "$D/native/garbage.cpp" <<'EOF'
@@ ## $$ int ((( ]]] @@ ## $$ ((( ]]] @@ ## $$ ((( ]]]
@@ ## $$ ((( ]]] @@ ## $$ ((( ]]] @@ ## $$ ((( ]]] @@
int f(int a) { if (a) return 1; return 0; }
EOF

mkdir -p "$D/gen/__generated__" "$D/gen_only"
cat > "$D/gen/hand.py" <<'EOF'
def handwritten(a):
    if a:
        return 1
    return 0
EOF
cat > "$D/gen/Visitor.php" <<'EOF'
<?php
/**
 * This file is generated. Do not modify it manually!
 *
 * @GENTAG
 */
function visit(int $a): int {
  if ($a === 1) { return 1; } else if ($a === 2) { return 2; } else if ($a === 3) { return 3; }
  return 0;
}
EOF
cat > "$D/gen/__generated__/schema.ts" <<'EOF'
export function schema(a: number): number {
  return a > 0 ? a : 0;
}
EOF
cat > "$D/gen/Mixed.php" <<'EOF'
<?php
/**
 * @partially-generated
 */
function mixed(int $a): int {
  return $a;
}
EOF
cat > "$D/gen_only/Gen.php" <<'EOF'
<?php
// @GENTAG
function g(): int { return 1; }
EOF

mkdir -p "$D/jsx"
cat > "$D/jsx/comp.tsx" <<'EOF'
import React from "react";

type Props = { items: string[]; loading: boolean };

export function List({ items, loading }: Props): JSX.Element {
  if (loading) {
    return <Spinner />;
  }
  return (
    <ul>
      {items.length > 0 && items.map((it) => (
        <li key={it}>{it.startsWith("x") ? <b>{it}</b> : it}</li>
      ))}
    </ul>
  );
}
EOF
cat > "$D/jsx/btn.jsx" <<'EOF'
export default function Button({ label, onClick, disabled }) {
  const cls = disabled ? "btn off" : "btn";
  return (
    <button className={cls} onClick={disabled ? undefined : onClick}>
      {label || "OK"}
    </button>
  );
}
const Wrapped = (props) => <Button {...props} />;
EOF
cat > "$D/jsx/List.test.tsx" <<'EOF'
export function testOnly(): number { return 1; }
EOF

# The generated tag is substituted here, not written literally, so this script
# itself is not flagged as generated by slop.
# (sed to a temp file and mv: BSD and GNU sed disagree on -i.)
for f in "$D/gen/Visitor.php" "$D/gen_only/Gen.php"; do
  sed "s/@GENTAG/@""generated/" "$f" > "$f.tmp" && mv "$f.tmp" "$f" || exit 1
done
echo "fixtures regenerated in $D"
