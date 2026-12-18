def alpha(xs):
    def inner(ys):
        return filter_rows(ys, is_ready)  # noqa: F821

    return inner(xs)
