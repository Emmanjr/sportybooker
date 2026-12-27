"""Small state files (caches, calibration, the last scan, API budgets) that survive a hosted deploy.

Locally these are plain files, exactly as before. When booker runs against Postgres (see `booker.db`), the
hosting platform's disk is thrown away between requests, so the same paths are kept as rows in a `files` table
instead. The functions mirror the `pathlib.Path` calls they replace and raise `FileNotFoundError` (an
`OSError`) for a missing file, so existing `except OSError` handlers keep working.

Every row read here is billed as database egress, so only small things that must outlive a request belong in it,
and a body is only downloaded when it will be used. Bulky data that can be fetched again (Sportradar responses)
uses the scratch functions at the end instead: plain files, on the function's own /tmp when hosted.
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


def read_newer(path: Path | str, than_ms: int) -> tuple[str, int] | None:
    """(text, written at ms) if the stored row is newer than `than_ms`, else None without downloading it.
    Hosted only: it exists so an instance can keep its own copy and pay for a new one just once."""
    with _db() as con:
        r = con.execute("SELECT body, at_ms FROM files WHERE path = ? AND at_ms > ?", (_key(path), than_ms)).fetchone()
    return (r["body"], int(r["at_ms"])) if r is not None else None


def write_text(path: Path | str, text: str) -> None:
    if not db.hosted():
        write_scratch(path, text)
        return
    with _db() as con:
        con.execute("INSERT INTO files (path, body, at_ms) VALUES (?, ?, ?) ON CONFLICT(path)"
                    " DO UPDATE SET body = excluded.body, at_ms = excluded.at_ms",
                    (_key(path), text, int(time.time() * 1000)))


def mtime(path: Path | str) -> float:
    """Seconds since the epoch the file was last written (raises FileNotFoundError if it doesn't exist)."""
    if not db.hosted():
        return Path(path).stat().st_mtime
    with _db() as con:
        r = con.execute("SELECT at_ms FROM files WHERE path = ?", (_key(path),)).fetchone()
    if r is None:
        raise FileNotFoundError(str(path))
    return r["at_ms"] / 1000


def exists(path: Path | str) -> bool:
    if not db.hosted():
        return Path(path).exists()
    try:
        mtime(path)
        return True
    except FileNotFoundError:
        return False


def read_fresh(path: Path | str, max_age_s: float) -> str | None:
    """The file's text if it was written less than max_age_s ago, else None (one round trip when hosted)."""
    if not db.hosted():
        return read_scratch(path, max_age_s)
    r = read_newer(path, int((time.time() - max_age_s) * 1000))
    return r[0] if r is not None else None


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


def read_scratch(path: Path | str, max_age_s: float) -> str | None:
    """Like read_fresh, but always a plain file: never the database."""
    try:
        p = Path(path)
        return p.read_text(encoding="utf-8") if time.time() - p.stat().st_mtime < max_age_s else None
    except OSError:
        return None


def write_scratch(path: Path | str, text: str) -> None:
    """Like write_text, but always a plain file. Hosted, it lasts only as long as this function instance."""
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_name(p.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    tmp.replace(p)
