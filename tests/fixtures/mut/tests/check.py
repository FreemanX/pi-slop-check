import calc

assert calc.classify(5) == 1
assert calc.classify(-3) == 0
assert calc.classify(0) == 0
assert calc.combine(True, True) is True
assert calc.combine(True, False) is False
assert calc.total([1, 2, 3]) == 6
assert calc.clamp(5) == 5
assert calc.clamp(200) == 100
assert calc.ident(7) == 7
assert calc.countdown(3) == 0
print("check ok")
