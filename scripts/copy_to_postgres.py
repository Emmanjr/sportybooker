"""Copy your local booker data into the hosted Postgres database (Supabase).

    BOOKER_DATABASE_URL='postgres://…' python scripts/copy_to_postgres.py [--dry-run]

Copies every table of `.booker/history.db` (rows that already exist are left alone, so it is safe to run
twice) and the state files that matter: the calibration fit, the last scan and the daily API budgets. The
short-lived Sportradar/AI caches are not copied; the hosted scanner refills them.
"""

from __future__ import annotations

import argparse
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from booker import account, db, history, prices, store  # noqa: E402

FILES = [".booker_cache/calibration.json", ".booker_cache/ai/quota.json", ".booker_cache/oddsapi/budget.json",
         ".booker/scan.json"]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--sqlite", default=str(ROOT / ".booker" / "history.db"))
    ap.add_argument("--dry-run", action="store_true", help="Show what would be copied, write nothing")
    args = ap.parse_args()
    if not db.hosted():
        print("Set BOOKER_DATABASE_URL (or POSTGRES_URL) to the Postgres database first.")
        return 1

    src = sqlite3.connect(f"file:{args.sqlite}?mode=ro", uri=True)
    src.row_factory = sqlite3.Row
    tables = [r[0] for r in src.execute("SELECT name FROM sqlite_master WHERE type='table'"
                                        " AND name NOT LIKE 'sqlite_%' ORDER BY name")]
    # Parents before children (legs reference slips).
    tables.sort(key=lambda t: (t == "legs", t))

    # Create every table on the Postgres side first.
    for make in (history._db, account._db, prices._db, store._db):
        with make() as _:
            pass

    with history._db() as dst:
        for t in tables:
            cols = [r[1] for r in src.execute(f"PRAGMA table_info({t})")]
            rows = [tuple(r) for r in src.execute(f"SELECT {', '.join(cols)} FROM {t}")]
            before = dst.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
            if not args.dry_run and rows:
                dst.executemany(f"INSERT INTO {t} ({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))})"
                                " ON CONFLICT DO NOTHING", rows)
                if "id" in cols:  # keep the auto-numbering ahead of the copied ids
                    dst.execute(f"SELECT setval(pg_get_serial_sequence('{t}', 'id'),"
                                f" GREATEST((SELECT COALESCE(MAX(id), 0) FROM {t}), 1))")
            after = dst.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
            print(f"{t:15} local {len(rows):6}   hosted {before:6} -> {after:6}")

    for f in FILES:
        p = ROOT / f
        if not p.exists():
            print(f"{f:45} not found locally, skipped")
            continue
        if not args.dry_run:
            store.write_text(f, p.read_text(encoding="utf-8"))
        print(f"{f:45} {'would copy' if args.dry_run else 'copied'} ({p.stat().st_size:,} bytes)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
