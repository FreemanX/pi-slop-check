def ops(a, b):
    x1 = a or b
    x2 = a == b
    x3 = a != b
    x4 = a <= b
    x5 = a >= b
    x6 = a - b
    x7 = a * b
    x8 = a / b
    x9 = a // b
    x10 = a % b
    x11 = not a
    x12 = -a
    x13 = a is b
    x14 = a is not b
    x15 = a in b
    x16 = a not in b
    x17 = True
    x18 = False
    return (
        x1,
        x2,
        x3,
        x4,
        x5,
        x6,
        x7,
        x8,
        x9,
        x10,
        x11,
        x12,
        x13,
        x14,
        x15,
        x16,
        x17,
        x18,
    )


def never(a, b):
    y1 = a**2
    y2 = a << 2
    y3 = ~a
    y4 = +a
    y5 = a @ b
    y6 = f"{a and b}"
    return (y1, y2, y3, y4, y5, y6)
