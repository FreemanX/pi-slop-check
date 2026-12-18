#!/usr/bin/env python3
def classify(n):
    if n > 0:
        return 1
    return 0


assert classify(5) == 1
assert classify(-3) == 0
assert classify(0) == 0
print("prog ok")
