class Journal:
    def apply(self, rows):
        chosen = select_open(rows, is_posted)  # noqa: F821
        values = fetch_amounts(chosen)  # noqa: F821
        gross = sum_amounts(values)  # noqa: F821
        result = record_batch(gross)  # noqa: F821
        return result
