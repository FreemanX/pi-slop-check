def classify(n):
    if n > 0:
        return 1
    return 0


def combine(a, b):
    return a and b


def total(xs):
    s = 0
    for x in xs:
        s = s + x
    return s


def clamp(n):
    if n > 100:
        return 100
    return n


def ident(a):
    return a + 0


def countdown(n):
    while n > 0:
        n = n - 1
    return n
