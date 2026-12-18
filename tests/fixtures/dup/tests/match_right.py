def beta(figure):
    match figure:
        case Point(x=0, y=0):  # noqa: F821
            return origin()  # noqa: F821
        case Point(x=0, y=wide):  # noqa: F821
            return on_axis(wide)  # noqa: F821
        case _:
            return unknown_shape(figure)  # noqa: F821
