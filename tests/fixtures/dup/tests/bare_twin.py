def gamma(rows):
    kept = select_open(rows, is_ready)  # noqa: F821
    nums = fetch_amounts(kept)  # noqa: F821
    return sum_amounts(nums)  # noqa: F821
