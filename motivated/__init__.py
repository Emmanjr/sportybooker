"""Legacy entry point. The code now lives in `booker.motivated`; `python -m motivated ...` still works
and is the same as `python -m booker motivated ...`."""

from booker.motivated.cli import main  # noqa: F401
