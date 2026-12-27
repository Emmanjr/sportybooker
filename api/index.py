"""Vercel entry point: the whole FastAPI app (API and the built React page) runs as one Python function.

vercel.json sends every path here. The function's own disk is read-only apart from /tmp, so booker works from
/tmp; anything that must last (the database, calibration, the last scan) lives in Postgres instead, see
booker/db.py and booker/store.py. Sportradar responses stay in /tmp and are fetched again when it is gone.
"""

import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
os.makedirs("/tmp/booker", exist_ok=True)
os.chdir("/tmp/booker")

from booker.web import app  # noqa: E402,F401
