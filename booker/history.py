"""Slip history: every booked (or tracked) slip goes into a small SQLite file, then gets settled
against real final scores from Sportradar so you can see the actual hit rate and profit.

The database lives at `.booker/history.db` (override the folder with the BOOKER_HOME env var).
"""

from __future__ import annotations

import json
import os
import re
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

from . import users
from .stats import MatchResult, StatsClient, sr_numeric_id

# A match is looked up only once it has surely finished, and given up on after a week.
SETTLE_AFTER_MS = 150 * 60 * 1000
GIVE_UP_AFTER_MS = 7 * 24 * 3600 * 1000
# Sportradar's kick-off can differ from SportyBet's estimate; also catches rescheduled-by-hours games.
MATCH_WINDOW_MS = 12 * 3600 * 1000

WON, LOST, VOID, HALF_WON, HALF_LOST, PENDING, UNKNOWN = (
    "won", "lost", "void", "half-won", "half-lost", "pending", "unknown")

_SCHEMA = """
CREATE TABLE IF NOT EXISTS slips (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL DEFAULT '',  -- whose slip (booker.users; '' on your own machine)
    created_ms INTEGER NOT NULL,
    kind TEXT NOT NULL,              -- 'slip' | 'rollover' | 'ticket' | 'tracked'
    region TEXT,
    total_odds REAL,
    model_prob REAL,
    book_prob REAL,
    stake REAL,
    share_code TEXT,
    share_url TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    payout_factor REAL,              -- return per unit staked once settled (0 = lost)
    settled_ms INTEGER
);
CREATE TABLE IF NOT EXISTS legs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slip_id INTEGER NOT NULL REFERENCES slips(id) ON DELETE CASCADE,
    event_id TEXT, fixture TEXT, league TEXT, start_ms INTEGER,
    market_id TEXT, market TEXT, specifier TEXT, outcome_id TEXT, pick TEXT, odds REAL,
    sport_id TEXT, home_id TEXT, away_id TEXT,
    book_prob REAL, model_prob REAL, edge REAL,
    result TEXT NOT NULL DEFAULT 'pending',
    score TEXT
);
CREATE INDEX IF NOT EXISTS legs_pending ON legs(result, start_ms);
-- Every pick the model rated, booked or not (idea from E Correct's prediction log). Written once, the first
-- time a pick is rated, and never updated except for its result: a later re-rating must not quietly rewrite
-- what the model said into something better calibrated than it was. This is the unbiased sample the model is
-- graded on; slips you chose to book are a filtered, biased subset of it.
CREATE TABLE IF NOT EXISTS predictions (
    event_id TEXT NOT NULL, market_id TEXT NOT NULL, outcome_id TEXT NOT NULL, specifier TEXT NOT NULL DEFAULT '',
    logged_ms INTEGER NOT NULL, start_ms INTEGER,
    sport_id TEXT, league TEXT, fixture TEXT, home_id TEXT, away_id TEXT,
    market TEXT, pick TEXT, odds REAL,
    book_prob REAL, model_prob REAL, win_prob REAL, edge REAL,
    anomaly TEXT,                    -- why the edge cap set it aside, if it did
    result TEXT NOT NULL DEFAULT 'pending',
    score TEXT,
    PRIMARY KEY (event_id, market_id, outcome_id, specifier)
);
CREATE INDEX IF NOT EXISTS predictions_pending ON predictions(result, start_ms);
-- What the autonomous scan (booker/scanner.py) did with each value pick: published to the feed, or held
-- back by a caution rule. The first decision stands and is never rewritten, so the public record can't be
-- cherry-picked; the result comes from the predictions table once the match settles.
CREATE TABLE IF NOT EXISTS feed (
    event_id TEXT NOT NULL, market_id TEXT NOT NULL, outcome_id TEXT NOT NULL, specifier TEXT NOT NULL DEFAULT '',
    at_ms INTEGER NOT NULL, status TEXT NOT NULL, reason TEXT, confidence INTEGER,
    start_ms INTEGER, league TEXT, fixture TEXT, market TEXT, pick TEXT, odds REAL,
    book_prob REAL, model_prob REAL, win_prob REAL, edge REAL,
    PRIMARY KEY (event_id, market_id, outcome_id, specifier)
);
CREATE INDEX IF NOT EXISTS feed_start ON feed(start_ms);
-- AI news research on a pick (booker/ai.py). Informational: stored so the flag can be graded against
-- results before it is ever allowed to influence a pick. Latest research per pick wins.
CREATE TABLE IF NOT EXISTS research (
    event_id TEXT NOT NULL, market_id TEXT NOT NULL, outcome_id TEXT NOT NULL, specifier TEXT NOT NULL DEFAULT '',
    at_ms INTEGER NOT NULL,
    found_news INTEGER, flagged INTEGER, flag_prob REAL,
    PRIMARY KEY (event_id, market_id, outcome_id, specifier)
);
"""
# Settling looks each fixture up once; cap a pass so a big backlog can't stall the web server's settler.
MAX_PREDICTION_EVENTS_PER_SETTLE = 150


def db_path() -> Path:
    return Path(os.environ.get("BOOKER_HOME") or ".booker") / "history.db"


@contextmanager
def _db(path: Path | None = None) -> Iterator[sqlite3.Connection]:
    from . import db

    con = db.connect(path or db_path())
    ok = False
    try:
        db.ensure_schema(con, _SCHEMA)
        _migrate(con, path)
        yield con
        con.commit()
        ok = True
    finally:
        if not ok and db.hosted():
            try:
                con.rollback()
            except Exception:  # noqa: BLE001 - a dead connection: drop it so the next call reconnects
                db.reset_connection()
        con.close()


_MIGRATED: set[str] = set()


def _migrate(con: Any, path: Path | None) -> None:
    """Slips from before accounts get a user_id column ('' = the local user, or the admin once claimed)."""
    from . import db

    key = "hosted" if db.hosted() else str(path or db_path())
    if key in _MIGRATED:
        return
    if "user_id" not in db.columns(con, "slips"):
        con.execute("ALTER TABLE slips ADD COLUMN user_id TEXT NOT NULL DEFAULT ''")
    con.execute("CREATE INDEX IF NOT EXISTS slips_user ON slips(user_id, created_ms)")
    _MIGRATED.add(key)


def _iso_to_ms(iso: str | None) -> int | None:
    if not iso:
        return None
    from datetime import datetime

    return int(datetime.fromisoformat(iso).timestamp() * 1000)


# ------------------------------------------------------------------------------------------ write


def record(slip: dict, kind: str = "slip", stake: float | None = None, path: Path | None = None) -> int:
    """Store a slip dict (the shape `SlipResult.to_dict()` / rollover results produce). Returns its id."""
    sels = slip.get("selections") or []
    if not sels:
        raise ValueError("cannot record an empty slip")
    booking = slip.get("booking") or {}
    with _db(path) as con:
        cur = con.execute(
            "INSERT INTO slips (user_id, created_ms, kind, region, total_odds, model_prob, book_prob, stake, share_code,"
            " share_url) VALUES (?,?,?,?,?,?,?,?,?,?)",
            (users.uid(), int(time.time() * 1000), kind, slip.get("region"), slip.get("totalOdds"), slip.get("modelWinProb"),
             slip.get("bookWinProb"), stake, booking.get("shareCode"), booking.get("shareUrl")),
        )
        sid = cur.lastrowid
        con.executemany(
            "INSERT INTO legs (slip_id, event_id, fixture, league, start_ms, market_id, market, specifier, outcome_id,"
            " pick, odds, sport_id, home_id, away_id, book_prob, model_prob, edge) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            [(sid, s.get("eventId"), s.get("fixture"), s.get("league") or s.get("tournament"),
              _iso_to_ms(s.get("startTime")), s.get("marketId"), s.get("market"), s.get("specifier") or "",
              s.get("outcomeId"), s.get("pick"), s.get("odds"), s.get("sportId"), s.get("homeId"), s.get("awayId"),
              s.get("bookProb"), s.get("modelProb"), s.get("edge")) for s in sels],
        )
    return sid


def log_predictions(cands: list, path: Path | None = None, now_ms: int | None = None) -> int:
    """Write every rated, not-yet-started pick to the prediction log; ones already logged are left as they were.

    Returns how many were new. Takes `booker.selector.Candidate`s after `edge.rate_candidates`.
    """
    from .edge import anomaly

    now_ms = now_ms or int(time.time() * 1000)
    rows = [(c.event_id, c.market_id, c.outcome_id, c.specifier or "", now_ms, c.start_ms, c.sport_id,
             c.league_label, c.fixture, c.home_id, c.away_id, c.market_label, c.outcome_desc, c.odds,
             c.market_prob, c.model_prob, c.win_prob, c.edge, anomaly(c))
            for c in cands if c.edge is not None and c.model_prob is not None and c.start_ms > now_ms]
    if not rows:
        return 0
    with _db(path) as con:
        before = con.total_changes
        con.executemany(
            "INSERT INTO predictions (event_id, market_id, outcome_id, specifier, logged_ms, start_ms,"
            " sport_id, league, fixture, home_id, away_id, market, pick, odds, book_prob, model_prob, win_prob,"
            " edge, anomaly) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING", rows)
        return con.total_changes - before


def record_feed(rows: list[dict], path: Path | None = None, now_ms: int | None = None) -> int:
    """Remember published / held-back picks from a scan. A pick already in the feed keeps its first entry."""
    now_ms = now_ms or int(time.time() * 1000)
    vals = [(r["eventId"], r["marketId"], r["outcomeId"], r.get("specifier") or "", now_ms, r["status"],
             r.get("reason"), r.get("confidence"), _iso_to_ms(r.get("startTime")), r.get("league"), r.get("fixture"),
             r.get("market"), r.get("pick"), r.get("odds"), r.get("bookProb"), r.get("modelProb"), r.get("winProb"),
             r.get("edge")) for r in rows]
    if not vals:
        return 0
    with _db(path) as con:
        before = con.total_changes
        con.executemany("INSERT INTO feed VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING", vals)
        return con.total_changes - before


def list_feed(since_ms: int = 0, path: Path | None = None, status: str | None = None, fixture_has: str | None = None,
              pick: tuple[str, str, str, str] | None = None) -> list[dict]:
    """Feed entries joined with their settled result (from the prediction log), oldest kick-off first.

    The feed only grows, so narrow it here rather than after: by `status`, by text in the fixture name, or to one
    `pick` (event, market, specifier, outcome)."""
    more, args = "", []
    if status:
        more, args = more + " AND f.status = ?", [*args, status]
    if fixture_has:
        more, args = more + " AND LOWER(f.fixture) LIKE LOWER(?)", [*args, f"%{fixture_has}%"]
    if pick:
        more += " AND f.event_id = ? AND f.market_id = ? AND f.specifier = ? AND f.outcome_id = ?"
        args += pick
    with _db(path) as con:
        return [dict(r) for r in con.execute(
            "SELECT f.*, COALESCE(p.result, 'pending') AS result, p.score AS score FROM feed f"
            " LEFT JOIN predictions p ON p.event_id = f.event_id AND p.market_id = f.market_id"
            " AND p.outcome_id = f.outcome_id AND p.specifier = f.specifier"
            f" WHERE COALESCE(f.start_ms, 0) >= ?{more} ORDER BY f.start_ms, f.at_ms", (since_ms, *args))]


def list_predictions(settled_only: bool = True, path: Path | None = None) -> list[dict]:
    q = "SELECT * FROM predictions" + (" WHERE result NOT IN ('pending', 'unknown')" if settled_only else "")
    with _db(path) as con:
        return [dict(r) for r in con.execute(q + " ORDER BY start_ms")]


def feed_counts(since_ms: int, path: Path | None = None) -> dict[str, int]:
    """How many picks entered the feed since then, by status."""
    with _db(path) as con:
        return {r["status"]: r["n"] for r in con.execute(
            "SELECT status, COUNT(*) AS n FROM feed WHERE at_ms >= ? GROUP BY status", (since_ms,))}


def code_counts(since_ms: int, path: Path | None = None) -> tuple[int, int | None]:
    """(booking codes made since then, when the newest one was made), over every user."""
    with _db(path) as con:
        r = con.execute("SELECT SUM(CASE WHEN created_ms >= ? THEN 1 ELSE 0 END) AS n, MAX(created_ms) AS last"
                        " FROM slips WHERE share_code IS NOT NULL AND share_code <> ''", (since_ms,)).fetchone()
    return int(r["n"] or 0), int(r["last"]) if r["last"] is not None else None


def graded_predictions(path: Path | None = None) -> tuple[list[dict], int]:
    """Every settled prediction with only the columns grading needs, plus how many still wait for a result."""
    with _db(path) as con:
        rows = [dict(r) for r in con.execute(
            "SELECT event_id, market_id, outcome_id, specifier, market, odds, model_prob, edge, anomaly, result"
            " FROM predictions WHERE result IN (?,?,?,?,?) ORDER BY start_ms", (WON, LOST, VOID, HALF_WON, HALF_LOST))]
        pending = con.execute("SELECT COUNT(*) FROM predictions WHERE result = ?", (PENDING,)).fetchone()[0]
    return rows, pending


def grading_version(path: Path | None = None) -> list[int]:
    """Changes whenever `performance.model_report` would: new predictions, new results or new research."""
    with _db(path) as con:
        p = con.execute("SELECT COUNT(*) AS n, SUM(CASE WHEN result = 'pending' THEN 1 ELSE 0 END) AS waiting"
                        " FROM predictions").fetchone()
        r = con.execute("SELECT COUNT(*) AS n, MAX(at_ms) AS last FROM research").fetchone()
    return [int(x or 0) for x in (p["n"], p["waiting"], r["n"], r["last"])]


def record_research(event_id: str, market_id: str, outcome_id: str, specifier: str, found_news: bool,
                    flag: dict | None, path: Path | None = None, now_ms: int | None = None) -> None:
    """Remember what AI research said about a pick, so the risk flag can be graded once it settles."""
    with _db(path) as con:
        con.execute(
            "INSERT INTO research VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(event_id, market_id, outcome_id, specifier)"
            " DO UPDATE SET at_ms = excluded.at_ms, found_news = excluded.found_news, flagged = excluded.flagged,"
            " flag_prob = excluded.flag_prob",
            (str(event_id), str(market_id), str(outcome_id), specifier or "", now_ms or int(time.time() * 1000),
             int(bool(found_news)), None if flag is None else int(bool(flag.get("flagged"))),
             None if flag is None else flag.get("probability")))


def list_research(path: Path | None = None) -> dict[tuple, dict]:
    with _db(path) as con:
        return {(r["event_id"], r["market_id"], r["outcome_id"], r["specifier"]): dict(r)
                for r in con.execute("SELECT * FROM research")}


def delete(slip_id: int, path: Path | None = None) -> bool:
    with _db(path) as con:
        return con.execute("DELETE FROM slips WHERE id = ? AND user_id = ?", (slip_id, users.uid())).rowcount > 0


def set_stake(slip_id: int, stake: float | None, path: Path | None = None) -> bool:
    with _db(path) as con:
        return con.execute("UPDATE slips SET stake = ? WHERE id = ? AND user_id = ?",
                           (stake, slip_id, users.uid())).rowcount > 0


# ------------------------------------------------------------------------------------------- read


def list_slips(limit: int = 200, path: Path | None = None, status: str | None = None) -> list[dict]:
    """The current user's slips, newest first, optionally only those with one status."""
    with _db(path) as con:
        only, args = (" AND status = ?", (status,)) if status else ("", ())
        rows = con.execute(f"SELECT * FROM slips WHERE user_id = ?{only} ORDER BY created_ms DESC LIMIT ?",
                           (users.uid(), *args, limit))
        slips = [dict(r) for r in rows]
        if not slips:
            return []
        ids = [s["id"] for s in slips]
        legs: dict[int, list[dict]] = {i: [] for i in ids}
        q = f"SELECT * FROM legs WHERE slip_id IN ({','.join('?' * len(ids))}) ORDER BY start_ms, id"
        for r in con.execute(q, ids):
            legs[r["slip_id"]].append(dict(r))
    for s in slips:
        s["legs"] = legs[s["id"]]
    return slips


def summary(path: Path | None = None) -> dict:
    """Headline numbers for the current user: hit rate for slips and legs, and profit on staked slips."""
    me = users.uid()
    with _db(path) as con:
        s = con.execute(
            "SELECT COUNT(*) n,"
            " SUM(CASE WHEN status IN ('won','lost') THEN 1 ELSE 0 END) settled,"
            " SUM(CASE WHEN status = 'won' THEN 1 ELSE 0 END) won,"
            " SUM(CASE WHEN status IN ('won','lost') AND stake IS NOT NULL THEN stake END) staked,"
            " SUM(CASE WHEN status IN ('won','lost') AND stake IS NOT NULL THEN stake * payout_factor END) returned,"
            " AVG(CASE WHEN status IN ('won','lost') THEN model_prob END) avg_model_prob,"
            " SUM(CASE WHEN status = 'pending' AND stake IS NOT NULL THEN stake END) open_staked"
            " FROM slips WHERE user_id = ?", (me,)).fetchone()
        l = con.execute(
            "SELECT SUM(CASE WHEN result IN ('won','lost','half-won','half-lost') THEN 1 ELSE 0 END) settled,"
            " SUM(CASE WHEN result IN ('won','half-won') THEN 1 ELSE 0 END) won,"
            " AVG(CASE WHEN result IN ('won','lost') THEN legs.model_prob END) avg_model_prob"
            " FROM legs JOIN slips ON slips.id = legs.slip_id WHERE slips.user_id = ?", (me,)).fetchone()
    staked, returned = s["staked"] or 0.0, s["returned"] or 0.0
    return {
        "slips": s["n"] or 0,
        "slipsSettled": s["settled"] or 0,
        "slipsWon": s["won"] or 0,
        "slipHitRate": (s["won"] / s["settled"]) if s["settled"] else None,
        "slipModelExpected": s["avg_model_prob"],
        "legsSettled": l["settled"] or 0,
        "legsWon": l["won"] or 0,
        "legHitRate": (l["won"] / l["settled"]) if l["settled"] else None,
        "legModelExpected": l["avg_model_prob"],
        "staked": staked,
        "openStaked": s["open_staked"] or 0.0,  # on slips still being played: profit shows once they settle
        "returned": returned,
        "profit": returned - staked,
        "roi": ((returned - staked) / staked) if staked else None,
    }


# ----------------------------------------------------------------------------------------- settle

_LINE_RE = re.compile(r"(?:total|hcp)=([-+]?[\d.]+)")
_NUM_RE = re.compile(r"([-+]?\d+(?:\.\d+)?)")


def _line(specifier: str, desc: str) -> float | None:
    m = _LINE_RE.search(specifier or "")
    if m:
        return float(m.group(1))
    m = _NUM_RE.search(desc or "")
    return float(m.group(1)) if m else None


def _ah(diff: float) -> str:
    """Asian-handicap style result from (backed side's goals + line - other side's goals)."""
    if diff > 0.25:
        return WON
    if diff < -0.25:
        return LOST
    if diff == 0:
        return VOID
    return HALF_WON if diff > 0 else HALF_LOST


def settle_leg(market_id: str, specifier: str, pick: str, home_goals: int, away_goals: int) -> str | None:
    """won / lost / void / half-won / half-lost for one pick, or None if this market can't be settled from a score."""
    d = (pick or "").strip().lower()
    h, a = home_goals, away_goals
    total, diff = h + a, h - a
    res = "home" if diff > 0 else "away" if diff < 0 else "draw"
    if market_id == "1":  # 1X2
        key = {"home": "home", "1": "home", "draw": "draw", "x": "draw", "away": "away", "2": "away"}.get(d)
        return None if key is None else (WON if key == res else LOST)
    if market_id == "10":  # double chance
        sides = {s for s in ("home", "draw", "away") if s in d}
        if len(sides) != 2:
            return None
        return WON if res in sides else LOST
    if market_id in ("11", "186", "219"):  # draw no bet / two-way winner (a draw refunds)
        if d not in ("home", "1", "away", "2"):
            return None
        if res == "draw":
            return VOID
        return WON if (res == "home") == (d in ("home", "1")) else LOST
    if market_id == "18":  # over/under, quarter lines handled like Asian totals
        line = _line(specifier, d)
        if line is None or not (d.startswith("over") or d.startswith("under")):
            return None
        return _ah((total - line) if d.startswith("over") else (line - total))
    if market_id == "29":  # both teams to score
        both = h > 0 and a > 0
        if d not in ("yes", "no", "gg", "ng"):
            return None
        return WON if both == (d in ("yes", "gg")) else LOST
    if market_id == "16":  # Asian handicap: line is from the home side's point of view
        line = _line(specifier, "")
        if line is None or not (d.startswith("home") or d.startswith("away") or d[:1] in "12"):
            return None
        home_side = d.startswith("home") or d.startswith("1")
        return _ah((diff + line) if home_side else (-diff - line))
    return None


_FACTOR = {WON: None, LOST: 0.0, VOID: 1.0, HALF_LOST: 0.5}


def leg_factor(result: str, odds: float) -> float | None:
    """Return per unit staked on this leg: odds when won, 0 lost, 1 void; halves for quarter lines."""
    if result == WON:
        return odds
    if result == HALF_WON:
        return (odds + 1) / 2
    return _FACTOR.get(result)


def _find_result(stats: StatsClient, leg: dict, cache: dict[int, list[MatchResult]]) -> tuple[int, int] | None:
    """Final score (from the slip's home side's point of view) for this leg's fixture, if Sportradar has it."""
    h, a = sr_numeric_id(leg["home_id"] or ""), sr_numeric_id(leg["away_id"] or "")
    if not h or not a:
        return None
    if h not in cache:
        cache[h] = stats.last_matches(h, 10)
    for m in cache[h]:
        if {m.home_uid, m.away_uid} != {h, a}:
            continue
        if leg["start_ms"] and abs(m.uts * 1000 - leg["start_ms"]) > MATCH_WINDOW_MS:
            continue
        return (m.home_goals, m.away_goals) if m.home_uid == h else (m.away_goals, m.home_goals)
    return None


def settle(stats: StatsClient | None = None, now_ms: int | None = None, path: Path | None = None) -> dict:
    """Look up final scores for every pending leg that has kicked off long enough ago, then roll up slips."""
    stats = stats or StatsClient(cache_dir=None)  # never settle from a stale cache
    now_ms = now_ms or int(time.time() * 1000)
    cache: dict[int, list[MatchResult]] = {}
    checked = settled_legs = 0
    with _db(path) as con:
        pending = [dict(r) for r in con.execute(
            "SELECT * FROM legs WHERE result = 'pending' AND start_ms <= ?", (now_ms - SETTLE_AFTER_MS,))]
        for leg in pending:
            checked += 1
            score = _find_result(stats, leg, cache)
            if score is None:
                if now_ms - (leg["start_ms"] or 0) > GIVE_UP_AFTER_MS:
                    con.execute("UPDATE legs SET result = ? WHERE id = ?", (UNKNOWN, leg["id"]))
                continue
            result = settle_leg(leg["market_id"], leg["specifier"], leg["pick"], *score) or UNKNOWN
            con.execute("UPDATE legs SET result = ?, score = ? WHERE id = ?",
                        (result, f"{score[0]}-{score[1]}", leg["id"]))
            settled_legs += 1

        predictions_settled = 0
        events = con.execute(
            "SELECT event_id, MIN(home_id) home_id, MIN(away_id) away_id, MIN(start_ms) start_ms FROM predictions"
            " WHERE result = 'pending' AND start_ms <= ? GROUP BY event_id ORDER BY start_ms LIMIT ?",
            (now_ms - SETTLE_AFTER_MS, MAX_PREDICTION_EVENTS_PER_SETTLE)).fetchall()
        for ev in events:
            score = _find_result(stats, dict(ev), cache)
            if score is None:
                if now_ms - (ev["start_ms"] or 0) > GIVE_UP_AFTER_MS:
                    con.execute("UPDATE predictions SET result = ? WHERE event_id = ? AND result = 'pending'",
                                (UNKNOWN, ev["event_id"]))
                continue
            for r in con.execute("SELECT market_id, outcome_id, specifier, pick FROM predictions"
                                 " WHERE event_id = ? AND result = 'pending'", (ev["event_id"],)).fetchall():
                result = settle_leg(r["market_id"], r["specifier"], r["pick"], *score) or UNKNOWN
                con.execute("UPDATE predictions SET result = ?, score = ? WHERE event_id = ? AND market_id = ?"
                            " AND outcome_id = ? AND specifier = ?",
                            (result, f"{score[0]}-{score[1]}", ev["event_id"], r["market_id"], r["outcome_id"],
                             r["specifier"]))
                predictions_settled += 1

        slips_done = 0
        for s in con.execute("SELECT id FROM slips WHERE status = 'pending'").fetchall():
            legs = con.execute("SELECT result, odds FROM legs WHERE slip_id = ?", (s["id"],)).fetchall()
            results = [l["result"] for l in legs]
            if LOST in results:
                status, factor = LOST, 0.0
            elif PENDING in results:
                continue
            elif UNKNOWN in results:
                status, factor = UNKNOWN, None
            else:
                factor = 1.0
                for l in legs:
                    factor *= leg_factor(l["result"], l["odds"])
                # Every leg void: stakes come back, which is neither a win nor a loss.
                status = VOID if all(r == VOID for r in results) else WON if factor > 0 else LOST
            con.execute("UPDATE slips SET status = ?, payout_factor = ?, settled_ms = ? WHERE id = ?",
                        (status, factor, now_ms, s["id"]))
            slips_done += 1
    return {"checked": checked, "legsSettled": settled_legs, "slipsSettled": slips_done,
            "predictionsSettled": predictions_settled}


def export(path: Path | None = None) -> str:
    return json.dumps({"summary": summary(path), "slips": list_slips(10_000, path)}, indent=2, default=str)


def _main_args(argv: list[str]) -> Any:
    import argparse

    p = argparse.ArgumentParser(prog="booker history", description="Show booked slips and settle them against real results.")
    p.add_argument("--settle", action="store_true", help="Look up final scores for finished games first")
    p.add_argument("--limit", type=int, default=20, help="How many recent slips to show")
    p.add_argument("--json", action="store_true", help="Dump everything as JSON")
    return p.parse_args(argv)


def main(argv: list[str]) -> int:
    args = _main_args(argv)
    if args.settle:
        r = settle()
        print(f"Checked {r['checked']} finished legs: {r['legsSettled']} settled, {r['slipsSettled']} slips closed.")
    if args.json:
        print(export())
        return 0
    s = summary()
    if not s["slips"]:
        print(f"No slips yet. Slips booked with --book (or from the web UI) are saved to {db_path()}.")
        return 0
    hr = lambda x: f"{x:.0%}" if x is not None else "-"
    print(f"{s['slips']} slips, {s['slipsSettled']} settled: won {s['slipsWon']} ({hr(s['slipHitRate'])}, "
          f"model expected {hr(s['slipModelExpected'])}). Legs: {s['legsWon']}/{s['legsSettled']} ({hr(s['legHitRate'])}, "
          f"model expected {hr(s['legModelExpected'])}).")
    if s["staked"]:
        print(f"Staked {s['staked']:,.0f}, returned {s['returned']:,.0f}, profit {s['profit']:+,.0f} (ROI {s['roi']:+.1%}).")
    print()
    for sl in list_slips(args.limit):
        when = time.strftime("%a %d %b %H:%M", time.localtime(sl["created_ms"] / 1000))
        print(f"#{sl['id']:<4} {when}  {sl['kind']:<8} {sl['total_odds'] or 0:>6.2f}x  {sl['status']:<8} "
              f"{sl['share_code'] or '':<8} {('stake ' + format(sl['stake'], ',.0f')) if sl['stake'] else ''}")
        for l in sl["legs"]:
            print(f"        {l['result']:<9} {l['score'] or '':<5} {l['fixture']}: {l['pick']} @ {l['odds']:.2f}")
    return 0
