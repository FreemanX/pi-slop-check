def totals(entries):
    picked = select_open(entries, is_ready)  # noqa: F821
    amounts = fetch_amounts(picked)  # noqa: F821
    gross = sum_amounts(amounts)  # noqa: F821
    return gross
