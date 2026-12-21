"""Each user's own data, next to the history database: settings, Play safe limits, the bets they mark as placed
(My bets), alerts, the team watchlist and time spent on booker.

Rows carry a user_id (`users.uid()`; on your own machine that's the single local user, ''). booker can't see a
SportyBet account, so stakes and losses come only from bets marked as placed. Limits follow the usual
responsible-gambling rule: lowering one (or setting a new one) works at once, raising or removing one waits 24
hours. Site-wide switches (publishing paused) live under the system id and only the admin can change them.

Play safe can't be undone by deleting things: a deleted bet still counts toward today's stake and this week's
loss, a bet once marked lost keeps counting as lost for the week even if it's changed back, and deleting your
data (or, hosted, your whole account) keeps a running break, your limits and this week's totals. Hosted, those
are kept against a one-way hash of the email and come back if the same email signs up again.
"""

from __future__ import annotations

import csv
import hashlib
import io
import json
import os
import time
from contextlib import contextmanager
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Iterator
from zoneinfo import ZoneInfo

from . import db, history, users
from . import risk as risk_mod

DAY_MS = 86_400_000
COOL_OFF_MS = DAY_MS
LIMIT_FIELDS = ("daily_stake", "weekly_loss", "max_slip")

# Tables keyed by user. Before accounts existed they had single-user keys; `_migrate` rebuilds those once.
_TABLES = {
    "settings": "CREATE TABLE IF NOT EXISTS {t} (user_id TEXT NOT NULL DEFAULT '', k TEXT NOT NULL, v TEXT NOT NULL,"
                " PRIMARY KEY (user_id, k))",
    "limits": "CREATE TABLE IF NOT EXISTS {t} (user_id TEXT NOT NULL DEFAULT '', field TEXT NOT NULL, value REAL,"
              " PRIMARY KEY (user_id, field))",
    "limit_changes": "CREATE TABLE IF NOT EXISTS {t} (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL DEFAULT '',"
                     " field TEXT NOT NULL, value REAL, requested_ms INTEGER NOT NULL, effective_ms INTEGER NOT NULL)",
    "bets": "CREATE TABLE IF NOT EXISTS {t} (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL DEFAULT '',"
            " created_ms INTEGER NOT NULL, label TEXT, source TEXT NOT NULL, code TEXT, slip_id INTEGER, legs INTEGER,"
            " odds REAL, stake REAL NOT NULL, suggested REAL, status TEXT NOT NULL DEFAULT 'open', returned REAL,"
            " deleted_ms INTEGER, worst_loss REAL)",
    "alerts": "CREATE TABLE IF NOT EXISTS {t} (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL DEFAULT '',"
              " at_ms INTEGER NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT, link TEXT, dedupe TEXT,"
              " read INTEGER NOT NULL DEFAULT 0, UNIQUE (user_id, dedupe))",
    "watchlist": "CREATE TABLE IF NOT EXISTS {t} (user_id TEXT NOT NULL DEFAULT '', team_id INTEGER NOT NULL,"
                 " name TEXT NOT NULL, league TEXT, added_ms INTEGER, PRIMARY KEY (user_id, team_id))",
    "activity": "CREATE TABLE IF NOT EXISTS {t} (user_id TEXT NOT NULL DEFAULT '', day TEXT NOT NULL,"
                " seconds INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, day))",
}
_SCHEMA = "".join(sql.format(t=t) + ";\n" for t, sql in _TABLES.items()) + (
    # Play safe protections of deleted accounts, by email hash, until they expire (see delete_personal_data).
    "CREATE TABLE IF NOT EXISTS safeguards (email_hash TEXT PRIMARY KEY, body TEXT NOT NULL,"
    " expires_ms INTEGER NOT NULL);\n")
# Columns added after a table first shipped.
_ADDED = {"bets": (("deleted_ms", "INTEGER"), ("worst_loss", "REAL"))}
SAFEGUARD_KEEP_MS = 30 * 86_400_000
# Tables whose key changes (rebuilt with a copy); the others only gain a user_id column.
_REKEYED = ("settings", "limits", "alerts", "watchlist", "activity")
SYSTEM_KEYS = ("publishingPaused", "pauseReason")
_MIGRATED: set[str] = set()


def _ddl(con: Any, sql: str) -> None:
    """Run one schema statement, in Postgres types when hosted (INTEGER there is 32-bit: too small for ms times)."""
    if isinstance(con, db.PgConnection):
        for stmt in db.schema_to_pg(sql):
            con.execute(stmt)
    else:
        con.execute(sql)


def _migrate(con: Any) -> None:
    """Give pre-accounts tables a user_id (existing rows keep '': the local user, or the admin's legacy data)."""
    for t in _TABLES:
        cols = db.columns(con, t)
        if not cols or "user_id" in cols:
            continue
        if t in _REKEYED:
            new = f"{t}__new"
            _ddl(con, _TABLES[t].format(t=new))
            keep = ", ".join(cols)
            con.execute(f"INSERT INTO {new} ({keep}) SELECT {keep} FROM {t}")
            con.execute(f"DROP TABLE {t}")
            con.execute(f"ALTER TABLE {new} RENAME TO {t}")
            if "id" in cols and isinstance(con, db.PgConnection):
                con.execute(f"SELECT setval(pg_get_serial_sequence('{t}', 'id'), GREATEST((SELECT COALESCE(MAX(id), 0)"
                            f" FROM {t}), 1))")
        else:
            con.execute(f"ALTER TABLE {t} ADD COLUMN user_id TEXT NOT NULL DEFAULT ''")
    for t, added in _ADDED.items():
        cols = db.columns(con, t)
        for name, kind in added:
            if cols and name not in cols:
                pg = isinstance(con, db.PgConnection)
                kind = {"INTEGER": "BIGINT", "REAL": "DOUBLE PRECISION"}.get(kind, kind) if pg else kind
                con.execute(f"ALTER TABLE {t} ADD COLUMN {name} {kind}")
    # Site-wide switches stored before accounts move under the system id.
    keys = ", ".join("?" * len(SYSTEM_KEYS))
    if not con.execute(f"SELECT 1 FROM settings WHERE user_id = ? AND k IN ({keys})", (users.SYSTEM_ID, *SYSTEM_KEYS)).fetchone():
        con.execute(f"UPDATE settings SET user_id = ? WHERE user_id = '' AND k IN ({keys})", (users.SYSTEM_ID, *SYSTEM_KEYS))

# The default sign-off on posts to X. It used to carry #BettingTips; booker shouldn't advertise for gambling.
X_FOOTER = "18+ · Gamble responsibly · Odds can change"
OLD_X_FOOTER = "#SportyBet #BettingTips · 18+"

DEFAULT_SETTINGS: dict[str, Any] = {
    "onboarded": False, "adultConfirmedMs": None,
    "bankroll": None, "risk": "balanced", "slipMode": "acca", "warnPriceMoved": True,
    "oddsFormat": "decimal", "timeZone": "", "deviceTimeZone": "", "reduceMotion": False,
    "leagues": [],
    "notify": {"value": True, "odds": True, "lineups": False, "goals": True, "results": True},
    "push": False, "quiet": {"on": True, "start": "23:00", "end": "07:00"},
    "xFooter": X_FOOTER, "imageTheme": "dark",
    "realityMinutes": 60, "hideRisky": False, "breakUntil": None,
    "publishingPaused": False, "pauseReason": "",
}


@contextmanager
def _db(path: Path | None = None) -> Iterator[Any]:
    with history._db(path) as con:
        db.ensure_schema(con, _SCHEMA)
        key = "hosted" if db.hosted() else str(path or history.db_path())
        if key not in _MIGRATED:
            _migrate(con)
            _MIGRATED.add(key)
        yield con


def _now() -> int:
    return int(time.time() * 1000)


# ------------------------------------------------------------------------------------------ settings


def get_settings(path: Path | None = None) -> dict:
    """This user's settings over the defaults, plus the site-wide switches (defaults only for a visitor)."""
    u = users.current()
    ids = [users.SYSTEM_ID] + ([u.id] if u is not None else [])
    with _db(path) as con:
        rows = con.execute(f"SELECT user_id, k, v FROM settings WHERE user_id IN ({','.join('?' * len(ids))})",
                           ids).fetchall()
    stored = {r["k"]: json.loads(r["v"]) for r in rows
              if (r["user_id"] == users.SYSTEM_ID) == (r["k"] in SYSTEM_KEYS)}
    out = {**DEFAULT_SETTINGS, **{k: v for k, v in stored.items() if k in DEFAULT_SETTINGS}}
    if out.get("xFooter") == OLD_X_FOOTER:  # never chosen by the user, just the old default
        out["xFooter"] = X_FOOTER
    # Risk used to be conservative/balanced/aggressive; read those back as the matching appetite.
    out["risk"] = risk_mod.resolve(out.get("risk")).key
    for k in ("notify", "quiet"):  # a bad stored value falls back to the defaults instead of breaking every page
        out[k] = {**DEFAULT_SETTINGS[k], **(stored[k] if isinstance(stored.get(k), dict) else {})}
    return out


_CHOICES = {"risk": tuple(risk_mod.ORDER), "slipMode": ("acca", "singles"),
            "oddsFormat": ("decimal", "fractional", "american"), "imageTheme": ("dark", "light")}


def _valid_zone(name: str) -> bool:
    try:
        ZoneInfo(name)
        return True
    except Exception:  # noqa: BLE001
        return False


def _check_setting(k: str, v: Any) -> None:
    """Raise ValueError unless `v` has the shape the default for `k` has."""
    d = DEFAULT_SETTINGS[k]
    bad = ValueError(f"{k}: that value isn't allowed")
    num = isinstance(v, (int, float)) and not isinstance(v, bool)
    if k in _CHOICES:
        if v not in _CHOICES[k]:
            raise bad
    elif k in ("timeZone", "deviceTimeZone"):
        if not isinstance(v, str) or (v and not _valid_zone(v)):
            raise bad
    elif k in ("notify", "quiet"):
        if not isinstance(v, dict) or set(v) - set(d):
            raise bad
        for kk, vv in v.items():
            if type(vv) is not type(d[kk]) or (isinstance(vv, str) and len(vv) > 10):
                raise bad
    elif k == "leagues":
        if not isinstance(v, list) or len(v) > 300 or not all(isinstance(x, str) and len(x) <= 120 for x in v):
            raise bad
    elif k == "bankroll":
        if v is not None and not (num and 0 <= v <= 1e12):
            raise bad
    elif k == "adultConfirmedMs":
        if v is not None and not (num and v > 0):
            raise bad
    elif k == "realityMinutes":
        if not (num and 0 <= v <= 1440):
            raise bad
    elif isinstance(d, bool):
        if not isinstance(v, bool):
            raise bad
    elif isinstance(d, str):
        if not isinstance(v, str) or len(v) > 280:
            raise bad


def update_settings(patch: dict, path: Path | None = None) -> dict:
    if not isinstance(patch, dict):
        raise ValueError("settings must be an object")
    unknown = set(patch) - set(DEFAULT_SETTINGS)
    if unknown:
        raise ValueError(f"unknown setting(s): {', '.join(sorted(unknown))}")
    for k, v in patch.items():
        if k != "breakUntil":
            _check_setting(k, v)
    if "breakUntil" in patch:
        raise ValueError("use take_break: a break can't be shortened from settings")
    if set(patch) & set(SYSTEM_KEYS) and not users.is_admin():
        raise PermissionError("Only the admin can pause publishing")
    me = users.uid()
    with _db(path) as con:
        con.executemany("INSERT INTO settings (user_id, k, v) VALUES (?, ?, ?)"
                        " ON CONFLICT(user_id, k) DO UPDATE SET v = excluded.v",
                        [(users.SYSTEM_ID if k in SYSTEM_KEYS else me, k, json.dumps(v)) for k, v in patch.items()])
    return get_settings(path)


def take_break(days: int, path: Path | None = None, now_ms: int | None = None) -> dict:
    """Pause accumulators, rollover and booking codes. A break can be extended but not ended early."""
    if days not in (1, 7, 30):
        raise ValueError("a break is 1, 7 or 30 days")
    now_ms = now_ms or _now()
    current = get_settings(path).get("breakUntil") or 0
    until = max(current, now_ms + days * DAY_MS)
    with _db(path) as con:
        con.execute("INSERT INTO settings (user_id, k, v) VALUES (?, 'breakUntil', ?)"
                    " ON CONFLICT(user_id, k) DO UPDATE SET v = excluded.v", (users.uid(), json.dumps(until)))
    return get_settings(path)


def on_break(path: Path | None = None, now_ms: int | None = None) -> int | None:
    until = get_settings(path).get("breakUntil")
    return until if until and until > (now_ms or _now()) else None


# ------------------------------------------------------------------------------------------ limits


def _set_limit(con: Any, field: str, value: float | None) -> None:
    con.execute("INSERT INTO limits (user_id, field, value) VALUES (?, ?, ?)"
                " ON CONFLICT(user_id, field) DO UPDATE SET value = excluded.value", (users.uid(), field, value))


def _apply_due(con: Any, now_ms: int) -> None:
    for r in con.execute("SELECT id, field, value FROM limit_changes WHERE user_id = ? AND effective_ms <= ?",
                         (users.uid(), now_ms)).fetchall():
        _set_limit(con, r["field"], r["value"])
        con.execute("DELETE FROM limit_changes WHERE id = ?", (r["id"],))


def get_limits(path: Path | None = None, now_ms: int | None = None) -> dict:
    now_ms = now_ms or _now()
    with _db(path) as con:
        _apply_due(con, now_ms)
        me = users.uid()
        cur = {r["field"]: r["value"] for r in con.execute("SELECT field, value FROM limits WHERE user_id = ?", (me,))}
        pending = [dict(r) for r in con.execute("SELECT id, field, value, requested_ms, effective_ms FROM limit_changes"
                                                " WHERE user_id = ? ORDER BY effective_ms", (me,))]
    return {"limits": {f: cur.get(f) for f in LIMIT_FIELDS}, "pending": pending}


def set_limits(values: dict[str, float | None], path: Path | None = None, now_ms: int | None = None) -> dict:
    """Lower (or newly set) limits apply now; higher or removed ones wait COOL_OFF_MS."""
    now_ms = now_ms or _now()
    for f, v in values.items():
        if f not in LIMIT_FIELDS:
            raise ValueError(f"unknown limit {f}")
        if v is not None and v <= 0:
            raise ValueError("limits must be above zero (leave empty for no limit)")
    with _db(path) as con:
        _apply_due(con, now_ms)
        me = users.uid()
        cur = {r["field"]: r["value"] for r in con.execute("SELECT field, value FROM limits WHERE user_id = ?", (me,))}
        for f, v in values.items():
            old = cur.get(f)
            con.execute("DELETE FROM limit_changes WHERE user_id = ? AND field = ?", (me, f))
            if v == old:
                continue
            stricter = old is None and v is not None or (v is not None and old is not None and v < old)
            if stricter:
                _set_limit(con, f, v)
            else:
                con.execute("INSERT INTO limit_changes (user_id, field, value, requested_ms, effective_ms)"
                            " VALUES (?,?,?,?,?)", (me, f, v, now_ms, now_ms + COOL_OFF_MS))
    return get_limits(path, now_ms)


def cancel_change(change_id: int, path: Path | None = None) -> dict:
    with _db(path) as con:
        con.execute("DELETE FROM limit_changes WHERE id = ? AND user_id = ?", (change_id, users.uid()))
    return get_limits(path)


def zone(path: Path | None = None) -> ZoneInfo | None:
    """The user's time zone for "today" and "this week": the one they chose, else their device's, else (hosted,
    where the server runs on UTC) BOOKER_TIME_ZONE or Lagos. None means this computer's own clock."""
    s = get_settings(path) if users.current() is not None else {}
    name = s.get("timeZone") or s.get("deviceTimeZone") or (
        os.environ.get("BOOKER_TIME_ZONE", "Africa/Lagos") if db.hosted() else "")
    return ZoneInfo(name) if name and _valid_zone(name) else None


def _start_of_day_ms(now_ms: int, tz: ZoneInfo | None = None) -> int:
    d = datetime.fromtimestamp(now_ms / 1000, tz).date()
    return int(datetime.combine(d, datetime.min.time(), tz).timestamp() * 1000)


def _start_of_week_ms(now_ms: int, tz: ZoneInfo | None = None) -> int:
    d = datetime.fromtimestamp(now_ms / 1000, tz).date()
    monday = d - timedelta(days=d.weekday())
    return int(datetime.combine(monday, datetime.min.time(), tz).timestamp() * 1000)


# What a settled bet does to the weekly-loss limit: its result now, but never less of a loss than it once showed.
_LIMIT_NET = ("CASE WHEN status IN ('won', 'lost', 'void') THEN COALESCE(returned, 0) - stake ELSE 0 END")
_LIMIT_NET = (f"(CASE WHEN COALESCE(worst_loss, 0) > 0 AND -worst_loss < {_LIMIT_NET} THEN -worst_loss"
              f" ELSE {_LIMIT_NET} END)")


def usage(path: Path | None = None, now_ms: int | None = None) -> dict:
    """Today's stakes, this week's net result and time on booker, from bets you marked as placed."""
    now_ms = now_ms or _now()
    _sync_bet_results(path)
    me = users.uid()
    tz = zone(path)
    day0, week0 = _start_of_day_ms(now_ms, tz), _start_of_week_ms(now_ms, tz)
    with _db(path) as con:
        # Deleted bets still count: deleting one mustn't hand back stake or loss allowance.
        staked_today = con.execute("SELECT COALESCE(SUM(stake), 0) FROM bets WHERE user_id = ? AND created_ms >= ?",
                                   (me, day0)).fetchone()[0]
        codes_today = con.execute("SELECT COUNT(*) FROM slips WHERE user_id = ? AND created_ms >= ?"
                                  " AND share_code IS NOT NULL", (me, day0)).fetchone()[0]
        week = con.execute("SELECT COALESCE(SUM(COALESCE(returned, 0) - stake), 0) FROM bets WHERE user_id = ?"
                           " AND created_ms >= ? AND status IN ('won', 'lost', 'void') AND deleted_ms IS NULL",
                           (me, week0)).fetchone()[0]
        week_for_limit = con.execute(f"SELECT COALESCE(SUM({_LIMIT_NET}), 0) FROM bets WHERE user_id = ?"
                                     " AND created_ms >= ?", (me, week0)).fetchone()[0]
        secs = con.execute("SELECT seconds FROM activity WHERE user_id = ? AND day = ?",
                           (me, datetime.fromtimestamp(now_ms / 1000, tz).date().isoformat())).fetchone()
    lim = get_limits(path, now_ms)
    return {"stakedToday": staked_today, "codesToday": codes_today, "netWeek": week,
            "lossWeek": max(0.0, -week_for_limit),
            "minutesToday": round((secs[0] if secs else 0) / 60), **lim, "breakUntil": on_break(path, now_ms),
            "resetsMs": day0 + DAY_MS, "weekResetsMs": week0 + 7 * DAY_MS}


def booking_block(stake: float | None, path: Path | None = None, now_ms: int | None = None,
                  require_stake: bool = True) -> str | None:
    """Why a booking code must not be created right now, or None. With a daily or per-slip limit set, a booking
    needs its stake so the limit can be checked (`require_stake=False` for codes booked without one, such as
    custom tickets: those still stop once a limit is reached)."""
    now_ms = now_ms or _now()
    until = on_break(path, now_ms)
    if until:
        return f"You're on a break until {datetime.fromtimestamp(until / 1000, zone(path)):%a %d %b, %H:%M}. Booking codes are paused."
    u = usage(path, now_ms)
    lim = u["limits"]
    if lim["weekly_loss"] is not None and u["lossWeek"] >= lim["weekly_loss"]:
        return "You've reached this week's loss limit. Booking codes are paused until Monday."
    if lim["daily_stake"] is not None and u["stakedToday"] >= lim["daily_stake"]:
        return "You've reached today's stake limit. Booking codes are paused until midnight."
    if require_stake and not stake and (lim["daily_stake"] is not None or lim["max_slip"] is not None):
        return "Enter your stake first: you've set a stake limit in Play safe, so booker checks every booking against it."
    if lim["daily_stake"] is not None:
        if stake and u["stakedToday"] + stake > lim["daily_stake"]:
            left = lim["daily_stake"] - u["stakedToday"]
            return f"This stake goes past the daily limit you set (₦{left:,.0f} left today). Lower it, or change the limit in Play safe."
    if stake and lim["max_slip"] is not None and stake > lim["max_slip"]:
        return f"This stake is above your largest-stake-per-slip limit of ₦{lim['max_slip']:,.0f}."
    return None


# ------------------------------------------------------------------------------------------ my bets


def add_bet(stake: float, odds: float | None, slip_id: int | None = None, code: str | None = None,
            label: str | None = None, suggested: float | None = None, source: str | None = None,
            path: Path | None = None, now_ms: int | None = None) -> int:
    if stake <= 0:
        raise ValueError("stake must be above zero")
    legs = None
    if slip_id is not None:
        slip = next((s for s in history.list_slips(1000, path) if s["id"] == slip_id), None)
        if slip is None:
            raise ValueError("no saved slip with that id")
        legs = len(slip["legs"])
        odds = odds or slip.get("total_odds")
        code = code or slip.get("share_code")
        label = label or " · ".join(l["fixture"].split(" vs ")[0] + " " + (l["pick"] or "") for l in slip["legs"][:3])
        source = source or ("booker" if slip["kind"] in ("slip", "ticket", "rollover") else "own")
    with _db(path) as con:
        cur = con.execute("INSERT INTO bets (user_id, created_ms, label, source, code, slip_id, legs, odds, stake,"
                          " suggested) VALUES (?,?,?,?,?,?,?,?,?,?)",
                          (users.uid(), now_ms or _now(), label or code or "Bet", source or "own", code, slip_id, legs,
                           odds, stake, suggested))
        return int(cur.lastrowid)


def placed_slip_ids(path: Path | None = None) -> set[int]:
    """Saved slips this user has marked as placed (a live bet points at them)."""
    with _db(path) as con:
        return {int(r["slip_id"]) for r in con.execute(
            "SELECT DISTINCT slip_id FROM bets WHERE user_id = ? AND slip_id IS NOT NULL AND deleted_ms IS NULL",
            (users.uid(),))}


def _sync_bet_results(path: Path | None = None) -> None:
    """Bets linked to a saved slip take its result once the slip settles."""
    with _db(path) as con:
        rows = con.execute("SELECT b.id, b.stake, b.odds, s.status, s.payout_factor FROM bets b"
                           " JOIN slips s ON s.id = b.slip_id"
                           " WHERE b.status = 'open' AND s.status IN ('won', 'lost', 'void')").fetchall()
        for r in rows:
            # The slip's payout factor already accounts for void and half-won legs.
            factor = r["payout_factor"]
            if factor is None:
                factor = (r["odds"] or 0) if r["status"] == "won" else 1.0 if r["status"] == "void" else 0.0
            ret = r["stake"] * factor
            con.execute("UPDATE bets SET status = ?, returned = ?, worst_loss = ? WHERE id = ?",
                        (r["status"], ret, max(0.0, r["stake"] - ret), r["id"]))


def settle_bet(bet_id: int, status: str, returned: float | None = None, path: Path | None = None) -> None:
    if status not in ("open", "won", "lost", "void"):
        raise ValueError("status is open, won, lost or void")
    with _db(path) as con:
        b = con.execute("SELECT stake, odds, worst_loss FROM bets WHERE id = ? AND user_id = ? AND deleted_ms IS NULL",
                        (bet_id, users.uid())).fetchone()
        if not b:
            raise ValueError("no such bet")
        if returned is None:
            returned = b["stake"] * (b["odds"] or 0) if status == "won" else b["stake"] if status == "void" else 0.0 if status == "lost" else None
        loss = max(0.0, b["stake"] - (returned or 0)) if status != "open" else 0.0
        con.execute("UPDATE bets SET status = ?, returned = ?, worst_loss = ? WHERE id = ?",
                    (status, returned, max(loss, b["worst_loss"] or 0.0), bet_id))


def delete_bet(bet_id: int, path: Path | None = None) -> bool:
    with _db(path) as con:
        # Hidden, not removed: its stake and loss still count toward this week's Play safe limits.
        return con.execute("UPDATE bets SET deleted_ms = ? WHERE id = ? AND user_id = ? AND deleted_ms IS NULL",
                           (_now(), bet_id, users.uid())).rowcount > 0


def bets_report(days: int = 30, path: Path | None = None, now_ms: int | None = None) -> dict:
    now_ms = now_ms or _now()
    _sync_bet_results(path)
    since = now_ms - days * DAY_MS
    with _db(path) as con:
        bets = [dict(r) for r in con.execute("SELECT * FROM bets WHERE user_id = ? AND created_ms >= ?"
                                             " AND deleted_ms IS NULL ORDER BY created_ms DESC", (users.uid(), since))]
    settled = [b for b in bets if b["status"] in ("won", "lost", "void")]
    staked = sum(b["stake"] for b in bets)
    st_settled = sum(b["stake"] for b in settled)
    returned = sum(b["returned"] or 0 for b in settled)
    with_sugg = [b for b in bets if b["suggested"]]
    over = [b for b in with_sugg if b["stake"] > b["suggested"] * 1.05]
    by_src: dict[str, dict] = {}
    for b in settled:
        s = by_src.setdefault(b["source"], {"n": 0, "net": 0.0})
        s["n"] += 1
        s["net"] += (b["returned"] or 0) - b["stake"]
    big = [b for b in settled if (b["legs"] or 1) >= 5]
    # You vs booker: your cumulative net, against every published booker pick at the same flat stake.
    series, cum = [], 0.0
    for b in sorted(settled, key=lambda b: b["created_ms"]):
        cum += (b["returned"] or 0) - b["stake"]
        series.append({"ms": b["created_ms"], "net": round(cum, 2)})
    from . import record as record_mod

    flat = 1000.0
    rep = record_mod.report("30" if days <= 30 else "90", path, now_ms)
    booker_series = [{"ms": p["ms"], "net": round(p["units"] * flat, 2)} for p in rep["series"]]
    return {
        "bets": bets, "placed": len(bets), "open": sum(b["status"] == "open" for b in bets),
        "won": sum(b["status"] == "won" for b in bets), "lost": sum(b["status"] == "lost" for b in bets),
        "staked": staked, "returned": returned, "net": returned - st_settled,
        "roi": (returned - st_settled) / st_settled if st_settled else None,
        "stuck": (len(with_sugg) - len(over)) / len(with_sugg) if with_sugg else None, "aboveSuggestion": len(over),
        "bySource": by_src, "bigTickets": {"n": len(big), "won": sum(b["status"] == "won" for b in big)},
        "series": series, "bookerSeries": booker_series, "bookerStake": flat,
    }


# ------------------------------------------------------------------------------------------ alerts


def add_alert(kind: str, title: str, body: str = "", link: str | None = None, dedupe: str | None = None,
              path: Path | None = None, now_ms: int | None = None) -> bool:
    with _db(path) as con:
        cur = con.execute("INSERT INTO alerts (user_id, at_ms, kind, title, body, link, dedupe) VALUES (?,?,?,?,?,?,?)"
                          " ON CONFLICT DO NOTHING",
                          (users.uid(), now_ms or _now(), kind, title, body, link, dedupe))
        return cur.rowcount > 0


def list_alerts(limit: int = 100, path: Path | None = None) -> dict:
    with _db(path) as con:
        me = users.uid()
        rows = [dict(r) for r in con.execute("SELECT * FROM alerts WHERE user_id = ? ORDER BY at_ms DESC LIMIT ?",
                                             (me, limit))]
        unread = con.execute("SELECT COUNT(*) FROM alerts WHERE user_id = ? AND read = 0", (me,)).fetchone()[0]
    return {"alerts": rows, "unread": unread}


def mark_read(ids: list[int] | None = None, path: Path | None = None) -> None:
    with _db(path) as con:
        me = users.uid()
        if ids is None:
            con.execute("UPDATE alerts SET read = 1 WHERE user_id = ?", (me,))
        else:
            con.executemany("UPDATE alerts SET read = 1 WHERE id = ? AND user_id = ?", [(i, me) for i in ids])


# ------------------------------------------------------------------------------------------ watchlist, activity


def watchlist(path: Path | None = None) -> list[dict]:
    with _db(path) as con:
        return [dict(r) for r in con.execute("SELECT team_id, name, league, added_ms FROM watchlist WHERE user_id = ?"
                                             " ORDER BY added_ms", (users.uid(),))]


def follow(team_id: int, name: str, league: str | None = None, on: bool = True, path: Path | None = None) -> list[dict]:
    with _db(path) as con:
        if on:
            con.execute("INSERT INTO watchlist (user_id, team_id, name, league, added_ms) VALUES (?,?,?,?,?)"
                        " ON CONFLICT(user_id, team_id) DO UPDATE SET name = excluded.name, league = excluded.league,"
                        " added_ms = excluded.added_ms", (users.uid(), team_id, name, league, _now()))
        else:
            con.execute("DELETE FROM watchlist WHERE user_id = ? AND team_id = ?", (users.uid(), team_id))
    return watchlist(path)


def add_activity(seconds: int, path: Path | None = None, now_ms: int | None = None) -> int:
    seconds = max(0, min(int(seconds), 300))  # one heartbeat covers at most 5 minutes
    day = datetime.fromtimestamp((now_ms or _now()) / 1000, zone(path)).date().isoformat()
    with _db(path) as con:
        me = users.uid()
        con.execute("INSERT INTO activity (user_id, day, seconds) VALUES (?, ?, ?)"
                    " ON CONFLICT(user_id, day) DO UPDATE SET seconds = activity.seconds + ?", (me, day, seconds, seconds))
        return con.execute("SELECT seconds FROM activity WHERE user_id = ? AND day = ?", (me, day)).fetchone()[0]


# ------------------------------------------------------------------------------------------ your data


def export_csv(path: Path | None = None) -> str:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["type", "created", "label", "code", "odds", "stake", "status", "returned", "source"])
    _sync_bet_results(path)
    with _db(path) as con:
        for b in con.execute("SELECT * FROM bets WHERE user_id = ? AND deleted_ms IS NULL ORDER BY created_ms",
                             (users.uid(),)):
            w.writerow(["bet", datetime.fromtimestamp(b["created_ms"] / 1000).isoformat(timespec="minutes"), b["label"],
                        b["code"] or "", b["odds"], b["stake"], b["status"], b["returned"] if b["returned"] is not None else "", b["source"]])
    for s in history.list_slips(10_000, path):
        w.writerow(["slip", datetime.fromtimestamp(s["created_ms"] / 1000).isoformat(timespec="minutes"),
                    " · ".join(l["fixture"] for l in s["legs"]), s.get("share_code") or "", s.get("total_odds"),
                    s.get("stake") or "", s["status"], "", s["kind"]])
    return buf.getvalue()


def email_hash(email: str) -> str:
    """One-way key for an email, the same for its usual aliases (case, Gmail dots, +tags)."""
    local, _, domain = email.strip().lower().partition("@")
    local = local.split("+", 1)[0]
    if domain in ("gmail.com", "googlemail.com"):
        local, domain = local.replace(".", ""), "gmail.com"
    return hashlib.sha256(f"booker-safeguard-v1:{local}@{domain}".encode()).hexdigest()


def _protections(path: Path | None, now_ms: int) -> dict:
    """What Play safe must keep if this user's data goes: a running break, limits, cool-offs waiting to apply and
    the amounts (only) of bets that still count toward this day or week."""
    lim = get_limits(path, now_ms)
    since = now_ms - 8 * DAY_MS
    with _db(path) as con:
        bets = [dict(r) for r in con.execute(
            "SELECT created_ms, stake, status, returned, worst_loss FROM bets WHERE user_id = ? AND created_ms >= ?",
            (users.uid(), since))]
    return {"breakUntil": on_break(path, now_ms), "limits": lim["limits"],
            "pending": [{k: p[k] for k in ("field", "value", "requested_ms", "effective_ms")} for p in lim["pending"]],
            "bets": bets}


def _restore(con: Any, user_id: str, p: dict, now_ms: int) -> None:
    if p.get("breakUntil") and p["breakUntil"] > now_ms:
        con.execute("INSERT INTO settings (user_id, k, v) VALUES (?, 'breakUntil', ?)"
                    " ON CONFLICT(user_id, k) DO UPDATE SET v = excluded.v", (user_id, json.dumps(p["breakUntil"])))
    for field, value in (p.get("limits") or {}).items():
        if field in LIMIT_FIELDS and value is not None:
            con.execute("INSERT INTO limits (user_id, field, value) VALUES (?, ?, ?)"
                        " ON CONFLICT(user_id, field) DO NOTHING", (user_id, field, value))
    for c in p.get("pending") or []:
        if c.get("field") in LIMIT_FIELDS:
            con.execute("INSERT INTO limit_changes (user_id, field, value, requested_ms, effective_ms) VALUES (?,?,?,?,?)",
                        (user_id, c["field"], c["value"], c["requested_ms"], c["effective_ms"]))
    for b in p.get("bets") or []:
        con.execute("INSERT INTO bets (user_id, created_ms, label, source, stake, status, returned, worst_loss,"
                    " deleted_ms) VALUES (?, ?, NULL, 'removed', ?, ?, ?, ?, ?)",
                    (user_id, b["created_ms"], b["stake"], b["status"], b["returned"], b["worst_loss"], now_ms))


def delete_personal_data(path: Path | None = None, now_ms: int | None = None) -> None:
    """Remove this user's settings, limits, bets, slips, alerts, watchlist and activity. The public record (feed,
    predictions) and the site-wide switches stay.

    Play safe protections survive: a running break, limits and cool-offs, and the amounts of this week's bets are
    put back straight away. Hosted, where the account itself is deleted next, they're also kept for
    SAFEGUARD_KEEP_MS (or until the break ends, if later) against a hash of the email, and restore_protections
    applies them if that email signs up again."""
    now_ms = now_ms or _now()
    me = users.uid()
    keep = _protections(path, now_ms)
    with _db(path) as con:
        for t in ("settings", "limits", "limit_changes", "bets", "alerts", "watchlist", "activity"):
            con.execute(f"DELETE FROM {t} WHERE user_id = ?", (me,))
        con.execute("DELETE FROM slips WHERE user_id = ?", (me,))
        _restore(con, me, keep, now_ms)
        u = users.current()
        if users.auth_enabled() and u is not None and u.email:
            expires = max(now_ms + SAFEGUARD_KEEP_MS, keep["breakUntil"] or 0)
            con.execute("DELETE FROM safeguards WHERE expires_ms < ?", (now_ms,))
            con.execute("INSERT INTO safeguards (email_hash, body, expires_ms) VALUES (?, ?, ?)"
                        " ON CONFLICT(email_hash) DO UPDATE SET body = excluded.body, expires_ms = excluded.expires_ms",
                        (email_hash(u.email), json.dumps(keep), expires))


def restore_protections(user_id: str, email: str | None, path: Path | None = None, now_ms: int | None = None) -> bool:
    """A new account whose email had a deleted account with Play safe protections gets them back."""
    if not email:
        return False
    now_ms = now_ms or _now()
    with _db(path) as con:
        row = con.execute("SELECT body FROM safeguards WHERE email_hash = ? AND expires_ms >= ?",
                          (email_hash(email), now_ms)).fetchone()
        if not row:
            return False
        _restore(con, user_id, json.loads(row["body"]), now_ms)
        con.execute("DELETE FROM safeguards WHERE email_hash = ?", (email_hash(email),))
    return True


def claim_legacy(user_id: str, path: Path | None = None) -> int:
    """Hand the data from before accounts (user_id '') to the admin, once. Returns how many rows moved."""
    if not user_id:
        return 0
    moved = 0
    with _db(path) as con:
        if con.execute("SELECT 1 FROM settings WHERE user_id = ? AND k = 'legacyClaimedBy'",
                       (users.SYSTEM_ID,)).fetchone():
            return 0
        for t in ("settings", "limits", "limit_changes", "bets", "alerts", "watchlist", "activity", "slips"):
            moved += con.execute(f"UPDATE {t} SET user_id = ? WHERE user_id = ''", (user_id,)).rowcount
        con.execute("INSERT INTO settings (user_id, k, v) VALUES (?, 'legacyClaimedBy', ?) ON CONFLICT DO NOTHING",
                    (users.SYSTEM_ID, json.dumps(user_id)))
    return moved
