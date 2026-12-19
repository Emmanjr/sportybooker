"""Your own data, kept on this computer next to the history database: settings, Play safe limits, the bets you
mark as placed (My bets), alerts, the team watchlist and time spent on booker.

booker is single-user and can't see a SportyBet account, so stakes and losses come only from bets you mark as
placed. Limits follow the usual responsible-gambling rule: lowering one (or setting a new one) works at once,
raising or removing one waits 24 hours.
"""

from __future__ import annotations

import csv
import io
import json
import time
from contextlib import contextmanager
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, Iterator

from . import history

DAY_MS = 86_400_000
COOL_OFF_MS = DAY_MS
LIMIT_FIELDS = ("daily_stake", "weekly_loss", "max_slip")

_SCHEMA = """
CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS limits (field TEXT PRIMARY KEY, value REAL);
CREATE TABLE IF NOT EXISTS limit_changes (
    id INTEGER PRIMARY KEY, field TEXT NOT NULL, value REAL, requested_ms INTEGER NOT NULL, effective_ms INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS bets (
    id INTEGER PRIMARY KEY, created_ms INTEGER NOT NULL, label TEXT, source TEXT NOT NULL, code TEXT,
    slip_id INTEGER, legs INTEGER, odds REAL, stake REAL NOT NULL, suggested REAL,
    status TEXT NOT NULL DEFAULT 'open', returned REAL
);
CREATE TABLE IF NOT EXISTS alerts (
    id INTEGER PRIMARY KEY, at_ms INTEGER NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT,
    link TEXT, dedupe TEXT UNIQUE, read INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS watchlist (team_id INTEGER PRIMARY KEY, name TEXT NOT NULL, league TEXT, added_ms INTEGER);
CREATE TABLE IF NOT EXISTS activity (day TEXT PRIMARY KEY, seconds INTEGER NOT NULL DEFAULT 0);
"""

DEFAULT_SETTINGS: dict[str, Any] = {
    "onboarded": False, "adultConfirmedMs": None,
    "bankroll": None, "risk": "balanced", "slipMode": "acca", "warnPriceMoved": True,
    "oddsFormat": "decimal", "timeZone": "", "reduceMotion": False,
    "leagues": [],
    "notify": {"value": True, "odds": True, "lineups": False, "goals": True, "results": True},
    "push": False, "quiet": {"on": True, "start": "23:00", "end": "07:00"},
    "xFooter": "#SportyBet #BettingTips · 18+", "imageTheme": "dark",
    "realityMinutes": 60, "hideRisky": False, "breakUntil": None,
    "publishingPaused": False, "pauseReason": "",
}


@contextmanager
def _db(path: Path | None = None) -> Iterator[Any]:
    with history._db(path) as con:
        from . import db

        db.ensure_schema(con, _SCHEMA)
        yield con


def _now() -> int:
    return int(time.time() * 1000)


# ------------------------------------------------------------------------------------------ settings


def get_settings(path: Path | None = None) -> dict:
    with _db(path) as con:
        stored = {r["k"]: json.loads(r["v"]) for r in con.execute("SELECT k, v FROM settings")}
    out = {**DEFAULT_SETTINGS, **stored}
    out["notify"] = {**DEFAULT_SETTINGS["notify"], **(stored.get("notify") or {})}
    out["quiet"] = {**DEFAULT_SETTINGS["quiet"], **(stored.get("quiet") or {})}
    return out


def update_settings(patch: dict, path: Path | None = None) -> dict:
    unknown = set(patch) - set(DEFAULT_SETTINGS)
    if unknown:
        raise ValueError(f"unknown setting(s): {', '.join(sorted(unknown))}")
    if "breakUntil" in patch:
        raise ValueError("use take_break: a break can't be shortened from settings")
    with _db(path) as con:
        con.executemany("INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v",
                        [(k, json.dumps(v)) for k, v in patch.items()])
    return get_settings(path)


def take_break(days: int, path: Path | None = None, now_ms: int | None = None) -> dict:
    """Pause accumulators, rollover and booking codes. A break can be extended but not ended early."""
    if days not in (1, 7, 30):
        raise ValueError("a break is 1, 7 or 30 days")
    now_ms = now_ms or _now()
    current = get_settings(path).get("breakUntil") or 0
    until = max(current, now_ms + days * DAY_MS)
    with _db(path) as con:
        con.execute("INSERT INTO settings (k, v) VALUES ('breakUntil', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v",
                    (json.dumps(until),))
    return get_settings(path)


def on_break(path: Path | None = None, now_ms: int | None = None) -> int | None:
    until = get_settings(path).get("breakUntil")
    return until if until and until > (now_ms or _now()) else None


# ------------------------------------------------------------------------------------------ limits


def _apply_due(con: Any, now_ms: int) -> None:
    for r in con.execute("SELECT id, field, value FROM limit_changes WHERE effective_ms <= ?", (now_ms,)).fetchall():
        con.execute("INSERT INTO limits (field, value) VALUES (?, ?) ON CONFLICT(field) DO UPDATE SET value = excluded.value",
                    (r["field"], r["value"]))
        con.execute("DELETE FROM limit_changes WHERE id = ?", (r["id"],))


def get_limits(path: Path | None = None, now_ms: int | None = None) -> dict:
    now_ms = now_ms or _now()
    with _db(path) as con:
        _apply_due(con, now_ms)
        cur = {r["field"]: r["value"] for r in con.execute("SELECT field, value FROM limits")}
        pending = [dict(r) for r in con.execute("SELECT id, field, value, requested_ms, effective_ms FROM limit_changes ORDER BY effective_ms")]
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
        cur = {r["field"]: r["value"] for r in con.execute("SELECT field, value FROM limits")}
        for f, v in values.items():
            old = cur.get(f)
            if v == old:
                con.execute("DELETE FROM limit_changes WHERE field = ?", (f,))
                continue
            stricter = old is None and v is not None or (v is not None and old is not None and v < old)
            con.execute("DELETE FROM limit_changes WHERE field = ?", (f,))
            if stricter:
                con.execute("INSERT INTO limits (field, value) VALUES (?, ?) ON CONFLICT(field) DO UPDATE SET value = excluded.value", (f, v))
            else:
                con.execute("INSERT INTO limit_changes (field, value, requested_ms, effective_ms) VALUES (?,?,?,?)",
                            (f, v, now_ms, now_ms + COOL_OFF_MS))
    return get_limits(path, now_ms)


def cancel_change(change_id: int, path: Path | None = None) -> dict:
    with _db(path) as con:
        con.execute("DELETE FROM limit_changes WHERE id = ?", (change_id,))
    return get_limits(path)


def _start_of_day_ms(now_ms: int) -> int:
    d = datetime.fromtimestamp(now_ms / 1000).date()
    return int(datetime.combine(d, datetime.min.time()).timestamp() * 1000)


def _start_of_week_ms(now_ms: int) -> int:
    d = datetime.fromtimestamp(now_ms / 1000).date()
    monday = d - timedelta(days=d.weekday())
    return int(datetime.combine(monday, datetime.min.time()).timestamp() * 1000)


def usage(path: Path | None = None, now_ms: int | None = None) -> dict:
    """Today's stakes, this week's net result and time on booker, from bets you marked as placed."""
    now_ms = now_ms or _now()
    _sync_bet_results(path)
    with _db(path) as con:
        staked_today = con.execute("SELECT COALESCE(SUM(stake), 0) FROM bets WHERE created_ms >= ?",
                                   (_start_of_day_ms(now_ms),)).fetchone()[0]
        codes_today = con.execute("SELECT COUNT(*) FROM slips WHERE created_ms >= ? AND share_code IS NOT NULL",
                                  (_start_of_day_ms(now_ms),)).fetchone()[0]
        week = con.execute("SELECT COALESCE(SUM(COALESCE(returned, 0) - stake), 0) FROM bets WHERE created_ms >= ?"
                           " AND status IN ('won', 'lost', 'void')", (_start_of_week_ms(now_ms),)).fetchone()[0]
        secs = con.execute("SELECT seconds FROM activity WHERE day = ?", (date.fromtimestamp(now_ms / 1000).isoformat(),)).fetchone()
    lim = get_limits(path, now_ms)
    return {"stakedToday": staked_today, "codesToday": codes_today, "netWeek": week, "lossWeek": max(0.0, -week),
            "minutesToday": round((secs[0] if secs else 0) / 60), **lim, "breakUntil": on_break(path, now_ms),
            "resetsMs": _start_of_day_ms(now_ms) + DAY_MS}


def booking_block(stake: float | None, path: Path | None = None, now_ms: int | None = None) -> str | None:
    """Why a booking code must not be created right now, or None."""
    now_ms = now_ms or _now()
    until = on_break(path, now_ms)
    if until:
        return f"You're on a break until {datetime.fromtimestamp(until / 1000):%a %d %b, %H:%M}. Booking codes are paused."
    u = usage(path, now_ms)
    lim = u["limits"]
    if lim["weekly_loss"] is not None and u["lossWeek"] >= lim["weekly_loss"]:
        return "You've reached this week's loss limit. Booking codes are paused until Monday."
    if lim["daily_stake"] is not None:
        if u["stakedToday"] >= lim["daily_stake"]:
            return "You've reached today's stake limit. Booking codes are paused until midnight."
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
        cur = con.execute("INSERT INTO bets (created_ms, label, source, code, slip_id, legs, odds, stake, suggested)"
                          " VALUES (?,?,?,?,?,?,?,?,?)",
                          (now_ms or _now(), label or code or "Bet", source or "own", code, slip_id, legs, odds, stake, suggested))
        return int(cur.lastrowid)


def _sync_bet_results(path: Path | None = None) -> None:
    """Bets linked to a saved slip take its result once the slip settles."""
    with _db(path) as con:
        rows = con.execute("SELECT b.id, b.stake, b.odds, s.status FROM bets b JOIN slips s ON s.id = b.slip_id"
                           " WHERE b.status = 'open' AND s.status IN ('won', 'lost', 'void')").fetchall()
        for r in rows:
            ret = r["stake"] * (r["odds"] or 0) if r["status"] == "won" else r["stake"] if r["status"] == "void" else 0.0
            con.execute("UPDATE bets SET status = ?, returned = ? WHERE id = ?", (r["status"], ret, r["id"]))


def settle_bet(bet_id: int, status: str, returned: float | None = None, path: Path | None = None) -> None:
    if status not in ("open", "won", "lost", "void"):
        raise ValueError("status is open, won, lost or void")
    with _db(path) as con:
        b = con.execute("SELECT stake, odds FROM bets WHERE id = ?", (bet_id,)).fetchone()
        if not b:
            raise ValueError("no such bet")
        if returned is None:
            returned = b["stake"] * (b["odds"] or 0) if status == "won" else b["stake"] if status == "void" else 0.0 if status == "lost" else None
        con.execute("UPDATE bets SET status = ?, returned = ? WHERE id = ?", (status, returned, bet_id))


def delete_bet(bet_id: int, path: Path | None = None) -> bool:
    with _db(path) as con:
        return con.execute("DELETE FROM bets WHERE id = ?", (bet_id,)).rowcount > 0


def bets_report(days: int = 30, path: Path | None = None, now_ms: int | None = None) -> dict:
    now_ms = now_ms or _now()
    _sync_bet_results(path)
    since = now_ms - days * DAY_MS
    with _db(path) as con:
        bets = [dict(r) for r in con.execute("SELECT * FROM bets WHERE created_ms >= ? ORDER BY created_ms DESC", (since,))]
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
        cur = con.execute("INSERT INTO alerts (at_ms, kind, title, body, link, dedupe) VALUES (?,?,?,?,?,?)"
                          " ON CONFLICT DO NOTHING",
                          (now_ms or _now(), kind, title, body, link, dedupe))
        return cur.rowcount > 0


def list_alerts(limit: int = 100, path: Path | None = None) -> dict:
    with _db(path) as con:
        rows = [dict(r) for r in con.execute("SELECT * FROM alerts ORDER BY at_ms DESC LIMIT ?", (limit,))]
        unread = con.execute("SELECT COUNT(*) FROM alerts WHERE read = 0").fetchone()[0]
    return {"alerts": rows, "unread": unread}


def mark_read(ids: list[int] | None = None, path: Path | None = None) -> None:
    with _db(path) as con:
        if ids is None:
            con.execute("UPDATE alerts SET read = 1")
        else:
            con.executemany("UPDATE alerts SET read = 1 WHERE id = ?", [(i,) for i in ids])


# ------------------------------------------------------------------------------------------ watchlist, activity


def watchlist(path: Path | None = None) -> list[dict]:
    with _db(path) as con:
        return [dict(r) for r in con.execute("SELECT * FROM watchlist ORDER BY added_ms")]


def follow(team_id: int, name: str, league: str | None = None, on: bool = True, path: Path | None = None) -> list[dict]:
    with _db(path) as con:
        if on:
            con.execute("INSERT INTO watchlist (team_id, name, league, added_ms) VALUES (?,?,?,?) ON CONFLICT(team_id)"
                        " DO UPDATE SET name = excluded.name, league = excluded.league, added_ms = excluded.added_ms",
                        (team_id, name, league, _now()))
        else:
            con.execute("DELETE FROM watchlist WHERE team_id = ?", (team_id,))
    return watchlist(path)


def add_activity(seconds: int, path: Path | None = None, now_ms: int | None = None) -> int:
    seconds = max(0, min(int(seconds), 300))  # one heartbeat covers at most 5 minutes
    day = date.fromtimestamp((now_ms or _now()) / 1000).isoformat()
    with _db(path) as con:
        con.execute("INSERT INTO activity (day, seconds) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET seconds = activity.seconds + ?",
                    (day, seconds, seconds))
        return con.execute("SELECT seconds FROM activity WHERE day = ?", (day,)).fetchone()[0]


# ------------------------------------------------------------------------------------------ your data


def export_csv(path: Path | None = None) -> str:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["type", "created", "label", "code", "odds", "stake", "status", "returned", "source"])
    _sync_bet_results(path)
    with _db(path) as con:
        for b in con.execute("SELECT * FROM bets ORDER BY created_ms"):
            w.writerow(["bet", datetime.fromtimestamp(b["created_ms"] / 1000).isoformat(timespec="minutes"), b["label"],
                        b["code"] or "", b["odds"], b["stake"], b["status"], b["returned"] if b["returned"] is not None else "", b["source"]])
    for s in history.list_slips(10_000, path):
        w.writerow(["slip", datetime.fromtimestamp(s["created_ms"] / 1000).isoformat(timespec="minutes"),
                    " · ".join(l["fixture"] for l in s["legs"]), s.get("share_code") or "", s.get("total_odds"),
                    s.get("stake") or "", s["status"], "", s["kind"]])
    return buf.getvalue()


def delete_personal_data(path: Path | None = None) -> None:
    """Remove settings, limits, bets, alerts, watchlist and activity. The public record (feed, predictions) stays."""
    with _db(path) as con:
        for t in ("settings", "limits", "limit_changes", "bets", "alerts", "watchlist", "activity"):
            con.execute(f"DELETE FROM {t}")
