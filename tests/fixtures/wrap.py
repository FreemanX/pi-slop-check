def real_work(x, y):
    return x + y

def wrapper(x, y):
    return real_work(x, y)

def uses_it():
    return wrapper(1, 2)
