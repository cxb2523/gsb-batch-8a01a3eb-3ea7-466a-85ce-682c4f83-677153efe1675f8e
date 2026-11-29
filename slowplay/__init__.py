"""SlowPlay package.

Submodules are imported lazily (PEP 562) so lightweight pieces such as
``slowplay.tempo_change`` can be used on machines without the GUI / GStreamer
dependencies installed.  ``import slowplay; slowplay.slowplay.main()`` keeps
working exactly as before.
"""

import importlib

_SUBMODULES = (
    "appsettings",
    "sp_constants",
    "slowplay",
    "player",
    "tempo_change",
    "utils",
    "filedialogs",
    "recentdialog",
    "aboutdialog",
    "ytmanage",
)


def __getattr__(name):
    if name in _SUBMODULES:
        module = importlib.import_module("." + name, __name__)
        globals()[name] = module
        return module
    raise AttributeError("module {!r} has no attribute {!r}".format(__name__, name))


def __dir__():
    return sorted(list(globals()) + list(_SUBMODULES))
