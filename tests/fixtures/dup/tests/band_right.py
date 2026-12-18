def receipt_total(rows):
    picked = select_open(rows, is_ready)  # noqa: F821
    amounts = fetch_amounts(picked)  # noqa: F821
    gross = sum_amounts(amounts)  # noqa: F821
    checked = audit_gross(gross)  # noqa: F821, F841
    logged = note_amount(gross)  # noqa: F821, F841
    capped = cap_total(gross)  # noqa: F821
    rounded = round_gross(capped)  # noqa: F821
    stamped = stamp_batch(rounded)  # noqa: F821
    extra = extra_for(stamped)  # noqa: F821, F841
    packed = pack_lines(stamped)  # noqa: F821
    tax = tax_for(packed)  # noqa: F821
    return grand_total(packed, tax)  # noqa: F821
