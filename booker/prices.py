"""Price history for booker's picks, the closing price, and a log of every scan.

Each scan stores SportyBet's current price for every pick in the feed (published or held back) whose match
hasn't started, so booker can show how a price moved, withdraw a pick once its price falls below fair, and,
after kick-off, compare the price it published at with the last price before the game (the closing price).
"""

from __future__ import annotations

import time
from pathlib import Path
from typing import Any, Iterable

from . import history

_SCHEMA = """
CREATE TABLE IF NOT EXISTS prices (
    event_id TEXT NOT NULL, market_id TEXT NOT NULL, outcome_id TEXT NOT NULL, specifier TEXT NOT NULL DEFAULT '',
    at_ms INTEGER NOT NULL, odds REAL NOT NULL, book TEXT NOT NULL DEFAULT 'sportybet',
    PRIMARY KEY (event_id, market_id, outcome_id, specifier, book, at_ms)
);
CREATE TABLE IF NOT EXISTS scans (
    started_ms INTEGER PRIMARY KEY, finished_ms INTEGER, fixtures INTEGER, prices INTEGER, rated INTEGER,
    published INTEGER, held INTEGER, notes TEXT, error TEXT
);
"""


def _db(path: Path | None = None):
    from contextlib import contextmanager

    @contextmanager
    def cm():
        with history._db(path) as con:
            from . import db

            db.ensure_schema(con, _SCHEMA)
            yield con

    return cm()


def key(eid: str, mid: str, spec: str | None, oid: str) -> str:
    return f"{eid}|{mid}|{spec or ''}|{oid}"


def split_key(k: str) -> tuple[str, str, str, str]:
    eid, mid, spec, oid = k.split("|", 3)
    return eid, mid, spec, oid


def record_prices(price_map: dict[str, float], start_ms: dict[str, int], path: Path | None = None,
                  now_ms: int | None = None) -> int:
    """Store today's price for every upcoming feed pick that appears in this scan's prices.

    `price_map` maps key() → odds for every price the scan read; `start_ms` maps event id → kick-off. A price is
    only written when it differs from the last one stored, so a steady price costs one row.
    """
    now_ms = now_ms or int(time.time() * 1000)
    with _db(path) as con:
        feed = con.execute("SELECT event_id, market_id, outcome_id, specifier FROM feed WHERE start_ms > ?",
                           (now_ms,)).fetchall()
        n = 0
        for f in feed:
            k = key(f["event_id"], f["market_id"], f["specifier"], f["outcome_id"])
            odds = price_map.get(k)
            if odds is None or start_ms.get(f["event_id"], now_ms + 1) <= now_ms:
                continue
            last = con.execute("SELECT odds FROM prices WHERE event_id=? AND market_id=? AND outcome_id=? AND specifier=?"
                               " AND book='sportybet' ORDER BY at_ms DESC LIMIT 1",
                               (f["event_id"], f["market_id"], f["outcome_id"], f["specifier"])).fetchone()
            if last and abs(last["odds"] - odds) < 1e-9:
                continue
            con.execute("INSERT INTO prices VALUES (?,?,?,?,?,?, 'sportybet') ON CONFLICT DO NOTHING",
                        (f["event_id"], f["market_id"], f["outcome_id"], f["specifier"], now_ms, odds))
            n += 1
        return n


def history_for(eid: str, mid: str, spec: str | None, oid: str, path: Path | None = None) -> list[dict]:
    with _db(path) as con:
        return [dict(r) for r in con.execute(
            "SELECT at_ms, odds, book FROM prices WHERE event_id=? AND market_id=? AND outcome_id=? AND specifier=?"
            " ORDER BY at_ms", (eid, mid, oid, spec or ""))]


def latest_prices(keys: Iterable[str], path: Path | None = None) -> dict[str, dict]:
    """key → {odds, atMs} of the newest stored SportyBet price."""
    out: dict[str, dict] = {}
    with _db(path) as con:
        for k in keys:
            eid, mid, spec, oid = split_key(k)
            r = con.execute("SELECT odds, at_ms FROM prices WHERE event_id=? AND market_id=? AND outcome_id=? AND specifier=?"
                            " AND book='sportybet' ORDER BY at_ms DESC LIMIT 1", (eid, mid, oid, spec)).fetchone()
            if r:
                out[k] = {"odds": r["odds"], "atMs": r["at_ms"]}
    return out


def closing_rows(since_ms: int = 0, path: Path | None = None, now_ms: int | None = None) -> list[dict]:
    """Published picks that have kicked off, each with its published odds and closing odds (last price before
    kick-off). Picks without any stored price after publishing are left out."""
    now_ms = now_ms or int(time.time() * 1000)
    with _db(path) as con:
        rows = con.execute(
            "SELECT f.*, p.result FROM feed f LEFT JOIN predictions p ON p.event_id=f.event_id AND p.market_id=f.market_id"
            " AND p.outcome_id=f.outcome_id AND p.specifier=f.specifier"
            " WHERE f.status='published' AND f.start_ms <= ? AND f.at_ms >= ? ORDER BY f.start_ms", (now_ms, since_ms)).fetchall()
        out = []
        for r in rows:
            c = con.execute("SELECT odds, at_ms FROM prices WHERE event_id=? AND market_id=? AND outcome_id=? AND specifier=?"
                            " AND book='sportybet' AND at_ms < ? ORDER BY at_ms DESC LIMIT 1",
                            (r["event_id"], r["market_id"], r["outcome_id"], r["specifier"], r["start_ms"])).fetchone()
            if not c or not r["odds"]:
                continue
            d = dict(r)
            d["closing"] = c["odds"]
            d["closing_ms"] = c["at_ms"]
            d["gain"] = r["odds"] / c["odds"] - 1
            out.append(d)
    return out


def log_scan(snap: dict, notes: str = "", error: str | None = None, path: Path | None = None) -> None:
    with _db(path) as con:
        con.execute("INSERT INTO scans VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(started_ms) DO UPDATE SET"
                    " finished_ms = excluded.finished_ms, fixtures = excluded.fixtures, prices = excluded.prices,"
                    " rated = excluded.rated, published = excluded.published, held = excluded.held,"
                    " notes = excluded.notes, error = excluded.error",
                    (snap.get("startedMs"), snap.get("finishedMs"), snap.get("fixtures"), snap.get("prices"),
                     snap.get("rated"), len(snap.get("published") or []), len(snap.get("held") or []), notes, error))


def scans(limit: int = 20, path: Path | None = None) -> list[dict]:
    with _db(path) as con:
        return [dict(r) for r in con.execute("SELECT * FROM scans ORDER BY started_ms DESC LIMIT ?", (limit,))]


def closing_report(since_ms: int = 0, path: Path | None = None, now_ms: int | None = None) -> dict[str, Any]:
    """How often booker's published price beat the closing price, and by how much."""
    from .record import MARKET_GROUPS, units

    rows = closing_rows(since_ms, path, now_ms)
    n = len(rows)
    beat = [r for r in rows if r["gain"] > 0.0005]
    worse = [r for r in rows if r["gain"] < -0.0005]
    settled = [r for r in rows if units(r) is not None]
    skill, luck, series = 0.0, 0.0, []
    for r in settled:
        skill += r["gain"]
        luck += units(r)
        series.append({"ms": r["start_ms"], "expected": round(skill, 3), "actual": round(luck, 3)})

    def read(r: dict) -> str:
        res = r.get("result")
        if res is None:
            return "Waiting for result"
        won = res in ("won", "half-won")
        if r["gain"] > 0.0005:
            return "Good bet, good result" if won else "Good bet, bad result"
        return "Lucky: market disagreed" if won else "Weak bet"

    by: dict[str, list] = {}
    for r in rows:
        by.setdefault(MARKET_GROUPS.get(r["market_id"], r["market"] or "Other"), []).append(r)
    markets = [{"k": k, "n": len(v), "beat": sum(x["gain"] > 0.0005 for x in v) / len(v),
                "gain": sum(x["gain"] for x in v) / len(v)} for k, v in sorted(by.items(), key=lambda kv: -len(kv[1]))]
    for m in markets:
        m["read"] = "Real edge" if m["n"] >= 30 and m["gain"] > 0.015 else "Thin" if m["n"] >= 30 else "Too few picks"
    hist = [0] * 8  # gain buckets: <-6, -6..-4, -4..-2, -2..0, 0..2, 2..4, 4..6, >6 (%)
    for r in rows:
        g = r["gain"] * 100
        hist[min(7, max(0, int((g + 8) // 2)))] += 1
    return {
        "n": n, "avgGain": sum(r["gain"] for r in rows) / n if n else None,
        "beat": len(beat) / n if n else None, "worse": len(worse) / n if n else None,
        "same": (n - len(beat) - len(worse)) / n if n else None,
        "profit": sum(units(r) for r in settled) if settled else 0.0, "series": series, "byMarket": markets,
        "histogram": hist,
        "recent": [{"fixture": r["fixture"], "pick": r["pick"], "published": r["odds"], "closed": r["closing"],
                    "gain": r["gain"], "result": r.get("result"), "read": read(r), "startMs": r["start_ms"]}
                   for r in reversed(rows[-40:])],
    }
