"""Database connection: SQLite on your own machine, Postgres (Supabase) when hosted.

Every module reaches the database through `history._db()`, which calls `connect()` here. With no Postgres URL
in the environment nothing changes: a local SQLite file, exactly as before. With `BOOKER_DATABASE_URL` (or the
`POSTGRES_URL` that Vercel's Supabase integration sets) the same code runs against Postgres through `PgConnection`,
a thin adapter that speaks the small slice of the sqlite3 API booker uses:

* `?` placeholders become `%s`; schema types are widened (INTEGER -> BIGINT, because booker stores epoch
  milliseconds; REAL -> DOUBLE PRECISION; `id INTEGER PRIMARY KEY` -> BIGSERIAL).
* `cursor.lastrowid` works for INSERTs into tables with an `id` column (via RETURNING id).
* Rows read like `sqlite3.Row`: by index, by column name, and through `dict(row)`.
* Decimals (Postgres SUM/AVG) come back as floats, and bool parameters are sent as 0/1.

The SQL itself is kept portable (ON CONFLICT upserts, CASE inside SUM) so both engines run the same statements.
"""

from __future__ import annotations

import os
import re
import sqlite3
import threading
from decimal import Decimal
from pathlib import Path
from typing import Any, Iterable, Sequence


def database_url() -> str | None:
    """The Postgres URL to use, or None for local SQLite. BOOKER_DATABASE_URL wins; 'sqlite' forces SQLite."""
    url = os.environ.get("BOOKER_DATABASE_URL") or os.environ.get("POSTGRES_URL")
    if not url or url.strip().lower() == "sqlite":
        return None
    return _libpq_url(url.strip())


# Query parameters other tools add to the URL (Prisma's pgbouncer=, Supabase's supa=) that libpq rejects.
_FOREIGN_PARAMS = {"supa", "pgbouncer", "connection_limit", "pool_timeout", "schema"}


def _libpq_url(url: str) -> str:
    from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

    parts = urlsplit(url)
    query = [(k, v) for k, v in parse_qsl(parts.query) if k not in _FOREIGN_PARAMS]
    return urlunsplit(parts._replace(query=urlencode(query)))


def hosted() -> bool:
    """True when booker runs against Postgres (the hosted setup)."""
    return database_url() is not None


# --------------------------------------------------------------------------------------- translation

_TABLES_WITH_ID = {"slips", "legs", "limit_changes", "bets", "alerts"}
_INSERT_TABLE = re.compile(r"^\s*INSERT\s+INTO\s+(\w+)", re.I)


def _placeholders(sql: str) -> str:
    """`?` -> `%s`, leaving question marks inside string literals alone, and escaping literal `%`."""
    out, quote = [], False
    for ch in sql:
        if ch == "'":
            quote = not quote
            out.append(ch)
        elif ch == "%":
            out.append("%%")
        elif ch == "?" and not quote:
            out.append("%s")
        else:
            out.append(ch)
    return "".join(out)


def schema_to_pg(script: str) -> list[str]:
    """Split a SQLite schema script into Postgres statements."""
    s = re.sub(r"--[^\n]*", "", script)
    s = re.sub(r"\bINTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT\b", "BIGSERIAL PRIMARY KEY", s, flags=re.I)
    s = re.sub(r"\bid\s+INTEGER\s+PRIMARY\s+KEY\b", "id BIGSERIAL PRIMARY KEY", s, flags=re.I)
    s = re.sub(r"\bINTEGER\b", "BIGINT", s, flags=re.I)
    s = re.sub(r"\bREAL\b", "DOUBLE PRECISION", s, flags=re.I)
    return [st.strip() for st in s.split(";") if st.strip()]


def _param(v: Any) -> Any:
    return int(v) if isinstance(v, bool) else v


def _value(v: Any) -> Any:
    return float(v) if isinstance(v, Decimal) else v


class Row(tuple):
    """A result row that behaves like sqlite3.Row: index, column name, keys(), dict(row)."""

    _cols: tuple[str, ...] = ()

    def __new__(cls, values: Sequence[Any], cols: tuple[str, ...]):
        r = super().__new__(cls, (_value(v) for v in values))
        r._cols = cols
        return r

    def __getitem__(self, key):  # type: ignore[override]
        if isinstance(key, str):
            try:
                return tuple.__getitem__(self, self._cols.index(key))
            except ValueError:
                raise IndexError(f"No item with that key: {key}") from None
        return tuple.__getitem__(self, key)

    def keys(self) -> list[str]:
        return list(self._cols)


class PgCursor:
    def __init__(self, cur: Any):
        self._cur = cur
        self.lastrowid: int | None = None

    @property
    def rowcount(self) -> int:
        return self._cur.rowcount

    def _cols(self) -> tuple[str, ...]:
        return tuple(d.name for d in (self._cur.description or ()))

    def fetchone(self) -> Row | None:
        if self._cur.description is None:
            return None
        r = self._cur.fetchone()
        return Row(r, self._cols()) if r is not None else None

    def fetchall(self) -> list[Row]:
        if self._cur.description is None:
            return []
        cols = self._cols()
        return [Row(r, cols) for r in self._cur.fetchall()]

    def __iter__(self):
        return iter(self.fetchall())


class PgConnection:
    """The sqlite3.Connection subset booker uses, over a psycopg connection."""

    def __init__(self, raw: Any):
        self.raw = raw
        self.total_changes = 0  # like sqlite3's: rows inserted/updated/deleted through this connection

    def _count(self, cur: Any) -> None:
        if cur.rowcount and cur.rowcount > 0:
            self.total_changes += cur.rowcount

    def execute(self, sql: str, params: Iterable[Any] = ()) -> PgCursor:
        if re.match(r"^\s*PRAGMA\b", sql, re.I):
            return PgCursor(self.raw.cursor())
        q = _placeholders(sql)
        m = _INSERT_TABLE.match(q)
        returning = bool(m and m.group(1).lower() in _TABLES_WITH_ID and " RETURNING " not in q.upper())
        if returning:
            q = q.rstrip().rstrip(";") + " RETURNING id"
        cur = self.raw.cursor()
        cur.execute(q, [_param(p) for p in params])
        self._count(cur)
        out = PgCursor(cur)
        if returning:
            r = cur.fetchone()
            out.lastrowid = int(r[0]) if r else None
        return out

    def executemany(self, sql: str, seq: Iterable[Iterable[Any]]) -> PgCursor:
        cur = self.raw.cursor()
        rows = [[_param(p) for p in params] for params in seq]
        if rows:
            cur.executemany(_placeholders(sql), rows)
            self._count(cur)
        return PgCursor(cur)

    def executescript(self, script: str) -> None:
        with self.raw.cursor() as cur:
            for st in schema_to_pg(script):
                cur.execute(st)

    def commit(self) -> None:
        self.raw.commit()

    def rollback(self) -> None:
        self.raw.rollback()

    def close(self) -> None:  # the underlying connection is kept for reuse; see connect()
        pass


# ------------------------------------------------------------------------------------------ connect

_local = threading.local()
_schemas_done: set[int] = set()
_schema_lock = threading.Lock()


def _pg_raw() -> Any:
    """One psycopg connection per thread, reused across requests while the function instance stays warm."""
    import psycopg

    raw = getattr(_local, "raw", None)
    if raw is not None and not raw.closed:
        if raw.info.transaction_status == psycopg.pq.TransactionStatus.INERROR:
            raw.rollback()
        return raw
    # prepare_threshold=None: Supabase's pooler (transaction mode) can't keep prepared statements.
    raw = psycopg.connect(database_url(), prepare_threshold=None, connect_timeout=10)
    _local.raw = raw
    return raw


def connect(path: Path) -> Any:
    """A connection for one unit of work: commit() at the end, close() afterwards (both engines)."""
    if not hosted():
        path.parent.mkdir(parents=True, exist_ok=True)
        con = sqlite3.connect(path, timeout=10)
        con.row_factory = sqlite3.Row
        con.execute("PRAGMA foreign_keys = ON")
        return con
    return PgConnection(_pg_raw())


def ensure_schema(con: Any, script: str) -> None:
    """Run a CREATE ... IF NOT EXISTS script; on Postgres only once per process, since it's a round trip each."""
    if not isinstance(con, PgConnection):
        con.executescript(script)
        return
    key = hash(script)
    if key in _schemas_done:
        return
    with _schema_lock:
        if key not in _schemas_done:
            con.executescript(script)
            con.commit()
            _schemas_done.add(key)


def columns(con: Any, table: str) -> list[str]:
    """A table's column names in order ([] if it doesn't exist), on either engine."""
    if isinstance(con, PgConnection):
        rows = con.execute("SELECT column_name FROM information_schema.columns WHERE table_name = ?"
                           " AND table_schema = current_schema() ORDER BY ordinal_position", (table,)).fetchall()
        return [r[0] for r in rows]
    return [r[1] for r in con.execute(f"PRAGMA table_info({table})").fetchall()]


def reset_connection() -> None:
    """Drop this thread's Postgres connection (after a network error, so the next call reconnects)."""
    raw = getattr(_local, "raw", None)
    _local.raw = None
    if raw is not None:
        try:
            raw.close()
        except Exception:  # noqa: BLE001
            pass
