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
