"""Small state files (caches, calibration, the last scan, API budgets) that survive a hosted deploy.

Locally these are plain files, exactly as before. When booker runs against Postgres (see `booker.db`), the
hosting platform's disk is thrown away between requests, so the same paths are kept as rows in a `files` table
instead. The functions mirror the `pathlib.Path` calls they replace and raise `FileNotFoundError` (an
`OSError`) for a missing file, so existing `except OSError` handlers keep working.
"""

from __future__ import annotations

import time
from pathlib import Path, PurePosixPath

from . import db

_SCHEMA = """
CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, body TEXT NOT NULL, at_ms INTEGER NOT NULL);
"""


def _key(path: Path | str) -> str:
    p = Path(path)
    if p.is_absolute():
        try:
            p = p.relative_to(Path.cwd())
        except ValueError:
            pass
    return str(PurePosixPath(*p.parts))


def _db():
    from contextlib import contextmanager

    from . import history

    @contextmanager
    def cm():
        with history._db() as con:
            db.ensure_schema(con, _SCHEMA)
            yield con

    return cm()


def _row(path: Path | str):
    with _db() as con:
        return con.execute("SELECT body, at_ms FROM files WHERE path = ?", (_key(path),)).fetchone()


def read_text(path: Path | str) -> str:
    if not db.hosted():
        return Path(path).read_text(encoding="utf-8")
    r = _row(path)
    if r is None:
        raise FileNotFoundError(str(path))
    return r["body"]


def write_text(path: Path | str, text: str) -> None:
    if not db.hosted():
        p = Path(path)
        p.parent.mkdir(parents=True, exist_ok=True)
        tmp = p.with_name(p.name + ".tmp")
        tmp.write_text(text, encoding="utf-8")
        tmp.replace(p)
        return
    with _db() as con:
        con.execute("INSERT INTO files (path, body, at_ms) VALUES (?, ?, ?) ON CONFLICT(path)"
                    " DO UPDATE SET body = excluded.body, at_ms = excluded.at_ms",
                    (_key(path), text, int(time.time() * 1000)))


def mtime(path: Path | str) -> float:
    """Seconds since the epoch the file was last written (raises FileNotFoundError if it doesn't exist)."""
    if not db.hosted():
        return Path(path).stat().st_mtime
    r = _row(path)
    if r is None:
        raise FileNotFoundError(str(path))
    return r["at_ms"] / 1000


def exists(path: Path | str) -> bool:
    if not db.hosted():
        return Path(path).exists()
    return _row(path) is not None


def read_fresh(path: Path | str, max_age_s: float) -> str | None:
    """The file's text if it was written less than max_age_s ago, else None (one round trip when hosted)."""
    try:
        if not db.hosted():
            p = Path(path)
            return p.read_text(encoding="utf-8") if time.time() - p.stat().st_mtime < max_age_s else None
        r = _row(path)
        return r["body"] if r is not None and time.time() - r["at_ms"] / 1000 < max_age_s else None
    except OSError:
        return None


def prune(prefix: str, older_than_s: float, keep: tuple[str, ...] = ()) -> int:
    """Delete hosted rows under `prefix` older than the given age, except the paths in `keep`. A no-op locally
    (local caches are plain files that are simply overwritten)."""
    if not db.hosted():
        return 0
    cut = int((time.time() - older_than_s) * 1000)
    keep_sql = f" AND path NOT IN ({','.join('?' * len(keep))})" if keep else ""
    with _db() as con:
        return con.execute(f"DELETE FROM files WHERE path LIKE ? AND at_ms < ?{keep_sql}",
                           (prefix + "%", cut, *(_key(k) for k in keep))).rowcount
