def beta(items):
    def inner(kept):
        return filter_rows(kept, is_posted)  # noqa: F821

    return inner(items)
