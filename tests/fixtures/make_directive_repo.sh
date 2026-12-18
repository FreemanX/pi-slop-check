#!/bin/bash
# Build a scratch git repo exercising the suppression-comment policy.
# Prints KEY=hash lines. Usage: make_directive_repo.sh <dir>
set -e
[ $# -eq 1 ] || { echo "usage: $0 <dir>" >&2; exit 2; }
R="$1"; rm -rf "$R" && mkdir -p "$R" && cd "$R" && git init -q
git symbolic-ref HEAD refs/heads/main   # not `init -b`: that needs git 2.28+
git config user.email t@example.com; git config user.name t; git config commit.gpgsign false
commit() { git add -A >/dev/null 2>&1; git commit -qm "$1"; git rev-parse HEAD; }
cat > a.py <<'EOF'
def fetch(rows):
    out = []
    for r in rows:
        out.append(r)
    return out
EOF
cat > b.py <<'EOF'
def legacy(xs):
    out = []
    for i in range(len(xs)):  # slop ignore[for-range-len]
        out.append(xs[i])
    return out

def other(v):
    return v + 1
EOF
cat > c.py <<'EOF'
def keep(xs):
    out = []
    for i in range(len(xs)):  # slop ignore[for-range-len]
        out.append(xs[i])
    return out
EOF
C0=$(commit c0)
cat > a.py <<'EOF'
def fetch(rows):
    out = []
    for i in range(len(rows)):  # slop ignore[for-range-len]
        out.append(rows[i])
    return out

def dispatch(kind, a, b, c, d, cfg):
    # slop boundary: added in this change
    x = cfg.get("k", None)
    if len(a) == 0:
        return x
    if kind == "a":
        x = 1
    elif kind == "b":
        x = 2
    elif kind == "c":
        x = 3
    elif kind == "d":
        x = 4
    elif kind == "e":
        x = 6
    elif kind == "f":
        x = 7
    else:
        x = 5
    for i in range(b):
        if i > c:
            x += i
        while x < d:
            x += 1
    return x
EOF
X=$(commit X)
git checkout -q "$C0" >/dev/null 2>&1
git show "$X:a.py" | sed -e 's/  # slop ignore\[for-range-len\]//' -e '/# slop boundary/d' > a.py.new && mv a.py.new a.py
Y=$(commit Y)
git checkout -q "$C0" >/dev/null 2>&1
cat > b.py <<'EOF'
def legacy(xs):
    out = []
    count = 0
    for i in range(len(xs)):  # slop ignore[for-range-len]
        out.append(xs[i])
        count += 1
    return out

def other(v):
    return v + 2
EOF
Z=$(commit Z)
git checkout -q "$C0" >/dev/null 2>&1
cat > c.py <<'EOF'
def helper(n):
    return n * 2


def keep(xs):
    out = []
    if xs:
        for i in range(len(xs)):  # slop ignore[for-range-len]
            out.append(xs[i])
    return out
EOF
W=$(commit W)
git checkout -q "$C0" >/dev/null 2>&1
printf '\ndef copy(xs):\n    out = []\n    for i in range(len(xs)):  # slop ignore[for-range-len]\n        out.append(xs[i])\n    return out\n' >> c.py
L=$(commit L)
git checkout -q "$C0" >/dev/null 2>&1
sed 's/for i in range(len(xs)):/for k in range(len(xs)):/; s/xs\[i\]/xs[k]/' c.py > c.py.new && mv c.py.new c.py
E=$(commit E)
git checkout -q "$C0" >/dev/null 2>&1
cat > s.py <<'EOF'
def items(xs):
    out = []
    for i in range(len(xs)):  # slop ignore[for-range-len]
        out.append(xs[i])
    return out


def unrelated(v):
    return v
EOF
S2=$(commit S2)
git checkout -q "$C0" >/dev/null 2>&1
printf 'C0=%s\nX=%s\nY=%s\nZ=%s\nW=%s\nL=%s\nE=%s\nS2=%s\n' "$C0" "$X" "$Y" "$Z" "$W" "$L" "$E" "$S2"
