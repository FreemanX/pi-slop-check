def alpha(shape):
    match shape:
        case Point(x=0, y=0):  # noqa: F821
            return origin()  # noqa: F821
        case Point(x=0, y=tall):  # noqa: F821
            return on_axis(tall)  # noqa: F821
        case _:
            return unknown_shape(shape)  # noqa: F821
