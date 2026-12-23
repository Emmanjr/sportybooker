"""Turn finished matches into training rows: one row per match, built only from what was known before it.

The prediction log looked like 3,039 examples and was really 158. A 2-1 settles the Over 2.5, the Under
3.5, the BTTS, the 1X2 and the Double Chance at once, so nineteen rows carry one match's worth of
information and every model fitted on them has been counting the same evidence nineteen times.

This reads matches instead. One match is one row, the label is the score, and every market follows from
the score rather than being a separate example. The same replay the backtest uses supplies them, so the
features are built from matches strictly before each kick-off and nothing reads its own future.

It also reaches matches the pick log never saw. booker has only ever logged a pick on 158 of them; the
replay can walk a few thousand, which is where the data this needs actually is.
"""

from __future__ import annotations

import json
import math
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Iterable

from . import store
from .stats import MatchResult, TeamStats

HARVEST_FILE = "matches.jsonl"
Log = Callable[[str], None]

# How many recent matches a side needs before its form means anything. Below this the row is dropped
# rather than padded, because a made-up average is worse than one fewer example.
MIN_RECENT = 5

FEATURE_NAMES = [
    "h_scored", "h_conceded", "h_games",     # home side, per game, over its recent form
    "a_scored", "a_conceded", "a_games",
    "h_home_scored", "h_home_conceded",      # the same split by where it was playing
    "a_away_scored", "a_away_conceded",
    "h_form", "a_form",                      # points per game, recency weighted
    "h2h_goals", "h2h_n",                    # how their meetings have gone
    "rest_gap",                              # days since each side last played, home minus away
    # Opponent-adjusted ratings, fitted across a whole league season. Everything above takes a result at
    # face value, so three goals against the bottom club counts the same as three against the champions.
    # These are the only features here that know the difference, which is why the first harvest without
    # them had nothing left for a model to learn.
    "rat_known",                             # 0 for a cup tie between leagues, or a season too young
    "rat_h_xg", "rat_a_xg",                  # expected goals from the ratings alone
    "rat_h_attack", "rat_h_defence",
    "rat_a_attack", "rat_a_defence",
]


# The live model weights an older match at 0.85 of the next newer one (EdgeConfig.decay). Training on a
# different decay describes the same team two different ways, which is train/serve skew by another name.
DECAY = 0.85


def _per_game(ms: Iterable[MatchResult], uid: int, decay: float = DECAY) -> tuple[float, float, float, int]:
    """Goals for, goals against, points, all per game and weighted towards the recent ones."""
    tot_w = scored = conceded = points = 0.0
    n = 0
    for i, m in enumerate(ms):
        w = decay ** i
        gf, ga = (m.home_goals, m.away_goals) if m.home_uid == uid else (m.away_goals, m.home_goals)
        scored += w * gf
        conceded += w * ga
        points += w * (3 if gf > ga else 1 if gf == ga else 0)
        tot_w += w
        n += 1
    if not tot_w:
        return 0.0, 0.0, 0.0, 0
    return scored / tot_w, conceded / tot_w, points / tot_w, n


def _venue_split(ms: Iterable[MatchResult], uid: int, at_home: bool) -> tuple[float, float]:
    """Goals for and against per game, counting only the matches played at that venue."""
    gf = ga = 0.0
    n = 0
    for m in ms:
        if (m.home_uid == uid) != at_home:
            continue
        a, b = (m.home_goals, m.away_goals) if at_home else (m.away_goals, m.home_goals)
        gf += a
        ga += b
        n += 1
    return (gf / n, ga / n) if n else (0.0, 0.0)


def features(home: TeamStats, away: TeamStats, kick_uts: int,
             ratings: tuple[float, float, float, float, float, float] | None = None) -> list[float] | None:
    """The row for one match, or None when either side is too thin to describe honestly."""
    if len(home.recent) < MIN_RECENT or len(away.recent) < MIN_RECENT:
        return None
    hs, hc, hf, hn = _per_game(home.recent, home.uid)
    as_, ac, af, an = _per_game(away.recent, away.uid)
    hhs, hhc = _venue_split(home.recent, home.uid, True)
    aas, aac = _venue_split(away.recent, away.uid, False)

    h2h_goals, h2h_n = 0.0, 0
    for m in home.h2h[:6]:
        h2h_goals += m.home_goals + m.away_goals
        h2h_n += 1
    h2h_goals = h2h_goals / h2h_n if h2h_n else 0.0

    def last_uts(t: TeamStats) -> int:
        return t.recent[0].uts if t.recent else kick_uts
    rest = ((kick_uts - last_uts(home)) - (kick_uts - last_uts(away))) / 86400.0

    # No ratings for a cup tie across leagues, so the row says so rather than carrying a made-up number.
    rat = list(ratings) if ratings else [0.0] * 6
    return [hs, hc, float(hn), as_, ac, float(an), hhs, hhc, aas, aac,
            hf, af, h2h_goals, float(h2h_n), max(-14.0, min(14.0, rest)),
            1.0 if ratings else 0.0, *rat]


@dataclass
class Row:
    """One finished match: what was knowable beforehand, and what happened."""
    match_id: int
    uts: int
    x: list[float]
    home_goals: int
    away_goals: int

    def to_dict(self) -> dict[str, Any]:
        return {"id": self.match_id, "uts": self.uts, "x": [round(v, 4) for v in self.x],
                "hg": self.home_goals, "ag": self.away_goals}

    @classmethod
    def from_dict(cls, d: dict[str, Any]) -> "Row":
        return cls(int(d["id"]), int(d["uts"]), [float(v) for v in d["x"]], int(d["hg"]), int(d["ag"]))


def harvest(matches: list[MatchResult], histories: dict[int, list[MatchResult]],
            h2h_lookup: Callable[[int, int], list[MatchResult]] | None = None,
            form_games: int = 10, book: Any = None, log: Log | None = None) -> list[Row]:
    """Walk finished matches and build a row for each, using only matches that came before it.

    `book` is a ratings book. It fits each league season on results from before the match's own day, so
    the ratings on a row never contain the match the row is about."""
    out: list[Row] = []
    rated = 0
    for m in matches:
        h_hist, a_hist = histories.get(m.home_uid), histories.get(m.away_uid)
        if h_hist is None or a_hist is None:
            continue
        # Strictly before the kick-off. This is the whole guarantee the replay rests on.
        h_recent = tuple(x for x in h_hist if x.uts < m.uts)[:form_games]
        a_recent = tuple(x for x in a_hist if x.uts < m.uts)[:form_games]
        h2h = tuple(x for x in h2h_lookup(m.home_uid, m.away_uid) if x.uts < m.uts)[:10] if h2h_lookup else ()
        hs_, as_ = TeamStats(m.home_uid, h_recent, h2h), TeamStats(m.away_uid, a_recent, h2h)
        ratings = _ratings_for(book, hs_, as_, m) if book is not None else None
        rated += 1 if ratings else 0
        x = features(hs_, as_, m.uts, ratings)
        if x is None:
            continue
        out.append(Row(m.match_id, m.uts, x, m.home_goals, m.away_goals))
    out.sort(key=lambda r: r.uts)
    if log:
        log(f"harvested {len(out)} matches from {len(matches)} finished ones"
            + (f", {rated} with opponent-adjusted ratings" if book is not None else ""))
    return out


def _ratings_for(book: Any, home: TeamStats, away: TeamStats, m: MatchResult):
    """Expected goals and both sides' attack/defence from the ratings, or None when they do not apply."""
    try:
        xg = book.expected_goals(home, away, m.uts, neutral=bool(getattr(m, "neutral", False)))
        pair = book.team_ratings(home, away, m.uts)
    except Exception:  # noqa: BLE001 - a harvest must not die on one unrateable league
        return None
    if not xg or not pair:
        return None
    h, a = pair
    return (xg[0], xg[1], h.attack, h.defence, a.attack, a.defence)


def save(cache_dir: Path, rows: list[Row], now_ms: int | None = None) -> None:
    """One JSON object per line, so a later harvest can append without rewriting the lot."""
    head = json.dumps({"savedMs": now_ms if now_ms is not None else int(time.time() * 1000),
                       "features": FEATURE_NAMES, "rows": len(rows)})
    body = "\n".join(json.dumps(r.to_dict()) for r in rows)
    store.write_text(cache_dir / HARVEST_FILE, head + "\n" + body + "\n")


def load(cache_dir: Path | None) -> list[Row]:
    """Everything harvested so far, or [] when the file is missing or built on a different feature list."""
    if cache_dir is None:
        return []
    try:
        text = store.read_text(cache_dir / HARVEST_FILE)
    except OSError:
        return []
    lines = [ln for ln in text.splitlines() if ln.strip()]
    if not lines:
        return []
    try:
        head = json.loads(lines[0])
        if list(head.get("features") or []) != FEATURE_NAMES:
            return []  # the features changed, so these rows no longer mean what they say
    except ValueError:
        return []
    rows = []
    for ln in lines[1:]:
        try:
            rows.append(Row.from_dict(json.loads(ln)))
        except (ValueError, KeyError, TypeError):
            continue
    return rows


def merge(old: list[Row], new: list[Row]) -> list[Row]:
    """Add a fresh harvest to an old one, newest wins on a repeat, in kick-off order."""
    by_id = {r.match_id: r for r in old}
    by_id.update({r.match_id: r for r in new})
    return sorted(by_id.values(), key=lambda r: r.uts)
