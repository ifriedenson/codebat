value = 1


class Box:
    def __init__(self):
        self.value = 99

    def label(self):
        return "value"


def outer():
    value = 2

    def inner():
        value = 3
        return value

    return value + inner()


def tail(value):
    return value


print(outer(), value, Box().value)
