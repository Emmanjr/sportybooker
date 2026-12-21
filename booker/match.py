"""One fixture in depth, for the match page: every market the model prices with its verdict, the team ratings,
the most likely scores, form, head-to-head and what's at stake in the league table."""

from __future__ import annotations

import math
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from . import scanner
from .client import SportyBetClient
from .edge import EdgeConfig, anomaly, calibration_for, rate_candidates
from .selector import OddsSpec, event_tournament_id, extract_candidates
from .service import CACHE_DIR, pick_to_dict
from .stats import StatsClient, sr_numeric_id

_OPEN = OddsSpec(min_odds=1.01, max_odds=math.inf, hours_ahead=None, include_srl=True)
MARKET_ORDER = {"1": 0, "10": 1, "11": 2, "18": 3, "29": 4}
MARKET_NAMES = {"1": "Match result", "10": "Double chance", "11": "Draw no bet", "29": "Both teams to score"}


def _key(d: dict) -> tuple:
    return d["eventId"], d["marketId"], d.get("specifier") or "", d["outcomeId"]


MAIN_LINES = {1.5, 2.5, 3.5}


def verdict(c: Any, published: set, info: dict | None = None) -> str:
    if c.edge is None:
        return "Not rated"
    if (c.event_id, c.market_id, c.specifier or "", c.outcome_id) in published:
        return "Value · published"
    if anomaly(c):
        return "Too good to trust"
    if c.edge >= scanner.MIN_EDGE:
        return "Held back" if scanner.held_reason(c, scanner.confidence(c, info)) else "Value"
    if c.edge >= -0.02:
        return "Fair"
    return "No value"


def _market_name(c: Any) -> str:
    if c.market_id == "18":
        from .history import _line

        line = _line(c.specifier, c.outcome_desc)
        return f"Goals {line:g}" if line is not None else "Goals"
    return MARKET_NAMES.get(c.market_id, c.market_name)


def _line_of(c: Any) -> float:
    from .history import _line

    return _line(c.specifier, c.outcome_desc) or 0.0


def _stake(stats: StatsClient, ev: dict, home_uid: int | None, away_uid: int | None) -> list[dict]:
    """Table position and motivation for both sides, when the league has a table."""
    if not home_uid or not away_uid:
        return []
    try:
        from .motivated.motivation import evaluate_team_motivation, parse_season_tables, select_table_for_fixture

        sid = stats.resolve_season_id(event_tournament_id(ev))
        if not sid:
            return []
        tables = parse_season_tables(sid, stats.fetch_season_tables_batch([sid]).get(sid))
        tbl = select_table_for_fixture(tables, home_uid, away_uid)
        if not tbl:
            return []
        out = []
        for uid in (home_uid, away_uid):
            row, mot = tbl.row_for(uid), evaluate_team_motivation(tbl, uid, min_games=1)
            if row:
                out.append({"pos": row.pos, "teams": len(tbl.rows), "points": row.points, "played": row.played,
                            "zone": mot.zone if mot else None, "score": mot.score if mot else None,
                            "label": mot.label if mot else None, "detail": mot.detail if mot else None})
        return out
    except Exception:  # noqa: BLE001 - the table is a nice-to-have, never a reason to fail the page
        return []


def detail(event_id: str, client: SportyBetClient | None = None, stats: StatsClient | None = None,
           cache_dir: Path | None = CACHE_DIR) -> dict:
    client = client or SportyBetClient(region="ng")
    stats = stats or StatsClient(cache_dir=cache_dir)
    ev = client.event_detail(event_id)
    if not ev or not ev.get("eventId"):
        raise ValueError("SportyBet has no match with that id (it may have finished)")
    ev = {**ev, "markets": [m for m in ev.get("markets") or [] if str(m.get("id")) in MARKET_ORDER]}
    cands = extract_candidates([ev], _OPEN, now_ms=1)
    info: dict[str, dict] = {}
    _calib, _calib_markets = calibration_for(cache_dir, "football")
    cfg = EdgeConfig(calibration=_calib, calibration_markets=_calib_markets)
    rated, _ = rate_candidates(cands, stats, cfg, max_matches=None, details=info) if cands else ([], {})
    snap = scanner.latest() or {}
    published = {_key(r) for r in snap.get("published", []) if r["eventId"] == event_id}
    pub_row = next((r for r in snap.get("published", []) if r["eventId"] == event_id), None)
    held_row = next((r for r in snap.get("held", []) if r["eventId"] == event_id), None)

    rows = []
    for c in sorted(rated, key=lambda c: (MARKET_ORDER.get(c.market_id, 9), _line_of(c), c.outcome_id)):
        v = verdict(c, published, info.get(event_id))
        # Goals: the three main lines, plus any other line where the model sees value
        if c.market_id == "18" and _line_of(c) not in MAIN_LINES and v in ("Fair", "No value", "Not rated"):
            continue
        rows.append({**pick_to_dict(c), "winProb": c.win_prob if c.edge is not None else None,
                     "marketName": _market_name(c), "verdict": v,
                     "reason": scanner.held_reason(c, scanner.confidence(c, info.get(event_id))) if v == "Held back" else None})

    i = info.get(event_id) or {}
    home, away, model, ratings = i.get("home"), i.get("away"), i.get("model"), i.get("ratings")
    first = rated[0] if rated else None
    scores = []
    if model is not None:
        m = model.matrix()
        total = sum(sum(r) for r in m)
        cells = sorted(((m[h][a] / total, h, a) for h in range(len(m)) for a in range(len(m))), reverse=True)[:6]
        scores = [{"score": f"{h}–{a}", "p": p} for p, h, a in cells]

    def team(stats_obj: Any) -> dict | None:
        if not stats_obj:
            return None
        rec = list(stats_obj.recent)
        return {"form": "".join(x.outcome_for(stats_obj.uid) for x in rec[:5]), "games": len(rec),
                "scored": sum(x.goals_for(stats_obj.uid) for x in rec),
                "conceded": sum(x.goals_against(stats_obj.uid) for x in rec)}

    h2h = []
    if home is not None:
        for mres in list(home.h2h)[:5]:
            names = {home.uid: first.home if first else "Home", away.uid if away else -1: first.away if first else "Away"}
            h2h.append({"ms": mres.uts * 1000, "home": names.get(mres.home_uid, "?"), "away": names.get(mres.away_uid, "?"),
                        "score": f"{mres.home_goals}–{mres.away_goals}"})

    start_ms = int(ev.get("estimateStartTime") or 0)
    status = ev.get("matchStatus") or ""
    live = ev.get("status") not in (0, None) or (start_ms and start_ms <= time.time() * 1000)
    hu, au = sr_numeric_id(ev.get("homeTeamId") or ""), sr_numeric_id(ev.get("awayTeamId") or "")
    tour = (ev.get("sport") or {}).get("category", {}).get("tournament", {}) or {}
    return {
        "eventId": event_id,
        "home": ev.get("homeTeamName"), "away": ev.get("awayTeamName"),
        "league": first.league_label if first else tour.get("name"),
        "startTime": datetime.fromtimestamp(start_ms / 1000, tz=timezone.utc).isoformat() if start_ms else None,
        "live": bool(live), "matchStatus": status, "score": ev.get("setScore"),
        "playedSeconds": ev.get("playedSeconds"),
        "markets": rows,
        "published": pub_row, "held": held_row,
        "homeTeam": team(home), "awayTeam": team(away),
        "ratings": None if not ratings else {
            "home": {"attack": math.exp(ratings[0].attack), "defence": math.exp(ratings[0].defence)},
            "away": {"attack": math.exp(ratings[1].attack), "defence": math.exp(ratings[1].defence)}},
        "expectedGoals": [model.lam_home, model.lam_away] if model is not None else None,
        "scores": scores, "scoresCover": sum(s["p"] for s in scores),
        "h2h": h2h,
        "stake": _stake(stats, ev, hu, au),
        "checkedMs": int(time.time() * 1000),
    }
