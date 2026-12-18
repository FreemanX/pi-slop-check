@timed  # noqa: F821
def alpha(xs):
    picked = select_open(xs, is_ready)  # noqa: F821
    amounts = fetch_amounts(picked)  # noqa: F821
    return sum_amounts(amounts)  # noqa: F821
