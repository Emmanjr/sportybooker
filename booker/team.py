"""Team pages and search: ratings (and how they moved), last-10 form, booker's record on the team, next fixtures
with the model's home/draw/away chance, plus a search over every team, league and fixture in the last scan."""

from __future__ import annotations

import math
import time
from collections import Counter
from pathlib import Path
from typing import Any

from . import history, scanner
from .ratings import RatingsBook
from .record import units
from .service import CACHE_DIR
from .stats import StatsClient, sr_numeric_id


def _fixtures() -> list[dict]:
    return (scanner.latest() or {}).get("fixtureList") or []


def search(q: str, limit: int = 12) -> list[dict]:
    """Teams, leagues and fixtures from the last scan whose name contains every word of q."""
    words = [w for w in q.lower().split() if w]
    if not words:
        return []
    out: list[dict] = []
    teams: dict[str, dict] = {}
    leagues: Counter = Counter()
    for f in _fixtures():
        for side in ("home", "away"):
            tid = f.get(f"{side}Id")
            if tid and tid not in teams:
                teams[tid] = {"type": "team", "id": tid, "name": f[side], "league": f["league"]}
        leagues[f["league"]] += 1
    match = lambda s: all(w in s.lower() for w in words)  # noqa: E731
    out += [t for t in teams.values() if match(t["name"])]
    out += [{"type": "league", "id": lg, "name": lg, "fixtures": n} for lg, n in leagues.items() if match(lg)]
    out += [{"type": "fixture", "id": f["eventId"], "name": f"{f['home']} v {f['away']}", "league": f["league"],
             "startMs": f["startMs"]} for f in _fixtures() if match(f"{f['home']} {f['away']}")]
    return out[:limit]


def _booker_on(name: str, path: Path | None = None) -> dict:
    rows = [r for r in history.list_feed(0, path, status="published", fixture_has=name)
            if name.lower() in (r.get("fixture") or "").lower()]
    graded = [r for r in rows if units(r) is not None and r["result"] != "void"]
    won = sum(r["result"] in ("won", "half-won") for r in graded)
    return {"picks": len(rows), "graded": len(graded), "hitRate": won / len(graded) if graded else None,
            "expected": sum(r["win_prob"] or 0 for r in graded) / len(graded) if graded else None,
            "units": sum(units(r) for r in graded)}


def detail(team_id: str, stats: StatsClient | None = None, cache_dir: Path | None = CACHE_DIR,
           path: Path | None = None) -> dict:
    stats = stats or StatsClient(cache_dir=cache_dir)
    uid = sr_numeric_id(team_id)
    if not uid:
        raise ValueError("Not a team id")
    fixtures = [f for f in _fixtures() if team_id in (f.get("homeId"), f.get("awayId"))]
    name = league = None
    if fixtures:
        f = fixtures[0]
        name = f["home"] if f.get("homeId") == team_id else f["away"]
        league = f["league"]
    recent, _, _ = stats.last_matches_with_seasons(uid, 10)
    if not recent and not fixtures:
        raise ValueError("No recent matches for that team")
    seasons = Counter(m.season_id for m in recent if m.season_id)
    rating = trend = None
    if seasons:
        sid = seasons.most_common(1)[0][0]
        book = RatingsBook(stats)
        now = int(time.time())
        r_now = book.ratings(sid, now)
        r_then = book.ratings(sid, now - 30 * 86400)
        t_now = r_now.teams.get(uid) if r_now else None
        t_then = r_then.teams.get(uid) if r_then else None
        if t_now and t_now.confident:
            rating = {"attack": math.exp(t_now.attack), "defence": math.exp(t_now.defence),
                      "matches": t_now.weighted_matches}
            if t_then and t_then.confident:
                trend = {"attack": math.exp(t_now.attack) - math.exp(t_then.attack),
                         "defence": math.exp(t_now.defence) - math.exp(t_then.defence)}
    form = [{"r": m.outcome_for(uid), "score": f"{m.goals_for(uid)}–{m.goals_against(uid)}", "ms": m.uts * 1000,
             "home": m.home_uid == uid} for m in recent]
    snap = scanner.latest() or {}
    pub = {(p["eventId"]): p for p in snap.get("published", [])}
    next_fx = []
    for f in fixtures:
        p = pub.get(f["eventId"])
        next_fx.append({**{k: f[k] for k in ("eventId", "home", "away", "startMs", "league")}, "model": f.get("model"),
                        "booker": {"pick": p["pick"], "edge": p["edge"], "odds": p["odds"]} if p else None,
                        "rated": f.get("model") is not None})
    if not name:
        name = team_id
    from . import account

    return {"id": team_id, "name": name, "league": league, "rating": rating, "trend": trend, "form": form,
            "booker": _booker_on(name, path), "next": next_fx,
            "following": any(w["team_id"] == uid for w in account.watchlist(path))}


def watchlist_view(path: Path | None = None) -> list[dict]:
    """Followed teams with their next fixture and whether it has a value pick."""
    from . import account

    snap = scanner.latest() or {}
    pub = {p["eventId"]: p for p in snap.get("published", [])}
    out = []
    for w in account.watchlist(path):
        tid = f"sr:competitor:{w['team_id']}"
        f = next((f for f in _fixtures() if tid in (f.get("homeId"), f.get("awayId"))), None)
        item: dict[str, Any] = {"id": tid, "name": w["name"], "league": w["league"], "next": None}
        if f:
            opp = f["away"] if f.get("homeId") == tid else f["home"]
            p = pub.get(f["eventId"])
            item["next"] = {"eventId": f["eventId"], "opponent": opp, "home": f.get("homeId") == tid,
                            "startMs": f["startMs"], "value": p["edge"] if p else None}
        out.append(item)
    return out
