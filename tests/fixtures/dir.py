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
