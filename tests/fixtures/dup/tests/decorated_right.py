@timed  # noqa: F821
def beta(items):
    chosen = select_open(items, is_posted)  # noqa: F821
    values = fetch_amounts(chosen)  # noqa: F821
    return sum_amounts(values)  # noqa: F821
