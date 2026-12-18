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
