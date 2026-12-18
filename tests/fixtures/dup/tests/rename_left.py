class Ledger:
    def post(self, entries):
        picked = select_open(entries, is_ready)  # noqa: F821
        amounts = fetch_amounts(picked)  # noqa: F821
        total = sum_amounts(amounts)  # noqa: F821
        outcome = record_batch(total)  # noqa: F821
        return outcome
