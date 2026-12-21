"""Check any SportyBet booking code: rate every pick with the stats model, flag the weak ones, and suggest
better picks from the same matches.

`python -m booker check NPTWUK [--region ng] [--json]`
"""

from __future__ import annotations

import json
import math
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Callable

from .client import SportyBetClient, SportyBetError
from .edge import FOOTBALL_SPORTS, EdgeConfig, anomaly, calibration_for, model_group, rate_candidates
from .selector import Candidate, OddsSpec, extract_candidates
from .service import CACHE_DIR, pick_to_dict
from .stats import StatsClient

# Markets the model can price, per model group: alternatives are only suggested from these.
ALT_MARKETS = {"football": {"1", "10", "11", "18", "29"}, "two_way": {"186", "219", "1", "11"}}
# Alternatives stay near the original pick's odds so the ticket's total doesn't swing wildly.
ALT_ODDS_RANGE = (0.75, 1.40)
MAX_ALTS = 3
VALUE_EDGE, WEAK_EDGE = 0.02, -0.02

_OPEN_SPEC = OddsSpec(min_odds=1.0, max_odds=math.inf, hours_ahead=None, include_srl=True)
_ALT_SPEC = OddsSpec(min_odds=1.05, max_odds=15.0, hours_ahead=None, include_srl=True)

Log = Callable[[str], None]


def _key(c: Candidate | dict) -> tuple[str, str, str, str]:
    if isinstance(c, dict):
        return c["eventId"], c["marketId"], c.get("specifier") or "", c["outcomeId"]
    return c.event_id, c.market_id, c.specifier, c.outcome_id


def _as_open(ev: dict) -> dict:
    """The booked selection as an always-extractable event (booked outcomes can be suspended or in play)."""
    markets = []
    for m in ev.get("markets") or []:
        outs = [{**o, "isActive": 1} for o in m.get("outcomes") or []]
        markets.append({**m, "status": 0, "banned": False, "outcomes": outs})
    return {**ev, "status": 0, "markets": markets}


def _booked_odds(code: str) -> dict[tuple[str, str, str, str], float]:
    """Odds per leg from booker's own copy of this booking code, if it has one."""
    from . import history

    try:
        for slip in history.list_slips(500):
            if (slip.get("share_code") or "").upper() == code.upper():
                return {(l["event_id"], l["market_id"], l.get("specifier") or "", l["outcome_id"]): l["odds"]
                        for l in slip.get("legs") or [] if l.get("odds")}
    except Exception:  # noqa: BLE001 - a missing or unreadable history must never break a check
        pass
    return {}


def _result_from_score(c: Candidate, ev: dict) -> str | None:
    """won / lost / void for a finished leg, from history's own settlement rule - the same one Live and
    Your tickets use, so one match can't have three answers."""
    from .history import settle_leg
    from .live import _parse_score

    score = _parse_score(ev.get("setScore"))
    if score is None:
        return None
    return settle_leg(c.market_id, c.specifier or "", c.outcome_desc or "", *score)


def verdict(c: Candidate, started: bool) -> str:
    if started:
        return "started"
    if c.edge is None:
        return "unrated"
    if anomaly(c):
        return "suspect"
    if c.edge >= VALUE_EDGE:
        return "value"
    if c.edge >= WEAK_EDGE:
        return "fair"
    return "weak"


def _rate(cands: list[Candidate], stats: StatsClient, cache_dir: Path | None, no_calibration: bool) -> list[Candidate]:
    """Rate football and other sports separately so each gets its own saved calibration."""
    out: list[Candidate] = []
    for is_fb in (True, False):
        part = [c for c in cands if (c.sport_id in FOOTBALL_SPORTS) == is_fb]
        if not part:
            continue
        calib, calib_markets = (None, {}) if no_calibration else calibration_for(cache_dir, model_group(part[0].sport_id))
        rated, _ = rate_candidates(part, stats, EdgeConfig(calibration=calib, calibration_markets=calib_markets), max_matches=None)
        out.extend(rated)
    return out


def _alternatives(orig: Candidate, pool: list[Candidate]) -> list[dict]:
    """Better-rated picks on the same match at similar odds, best edge first, plus the safest decent one."""
    lo, hi = orig.odds * ALT_ODDS_RANGE[0], orig.odds * ALT_ODDS_RANGE[1]
    floor = orig.edge if orig.edge is not None else -math.inf
    same = [c for c in pool if c.event_id == orig.event_id and _key(c) != _key(orig) and c.edge is not None
            and anomaly(c) is None]
    better = sorted((c for c in same if lo <= c.odds <= hi and c.edge > max(floor, 0.0)),
                    key=lambda c: (-c.edge, -c.win_prob))[:MAX_ALTS]
    def why(c: Candidate) -> str:
        if c.win_prob >= orig.win_prob - 0.02:
            return "better value, about as likely to win"
        return f"better value but riskier: {c.win_prob:.0%} to win vs {orig.win_prob:.0%}"

    out = [{**pick_to_dict(c), "winProb": c.win_prob, "why": why(c)} for c in better]
    safer = [c for c in same if c.edge >= 0 and c.win_prob > orig.win_prob + 0.05 and c not in better]
    if safer:
        c = max(safer, key=lambda c: (c.win_prob, c.edge))
        out.append({**pick_to_dict(c), "winProb": c.win_prob,
                    "why": f"safer: {c.win_prob:.0%} to win vs {orig.win_prob:.0%}, at lower odds"})
    return out


def check(
    code: str,
    region: str = "ng",
    client: SportyBetClient | None = None,
    stats: StatsClient | None = None,
    log: Log = lambda _m: None,
    no_cache: bool = False,
    no_calibration: bool = False,
) -> dict[str, Any]:
    client = client or SportyBetClient(region=region)
    cache_dir = None if no_cache else CACHE_DIR
    stats = stats or StatsClient(cache_dir=cache_dir)
    code = (code or "").strip().upper()

    log(f"Loading booking code {code}...")
    data = client.load_booking(code)
    events = data.get("outcomes") or []
    if not events:
        raise ValueError(f"Booking code {code} has no selections left. It may have expired, or every game started.")
    now_ms = int(time.time() * 1000)
    started = {ev["eventId"] for ev in events
               if ev.get("status") not in (0, None) or int(ev.get("estimateStartTime") or 0) <= now_ms}
    booked = extract_candidates([_as_open(ev) for ev in events], _OPEN_SPEC, now_ms=1)
    meta = {ev["eventId"]: ev for ev in events}

    # Every market on the matches that haven't started, to look for better picks.
    upcoming = [ev for ev in events if ev["eventId"] not in started]
    log(f"{len(booked)} picks; fetching every market for the {len(upcoming)} that haven't kicked off...")

    def detail(ev: dict) -> list[Candidate]:
        try:
            d = client.event_detail(ev["eventId"])
        except SportyBetError:
            return []
        allowed = ALT_MARKETS[model_group(str((d.get("sport") or {}).get("id") or ""))]
        d = {**d, "tournamentName": ev.get("tournamentName") or d.get("tournamentName"),
             "markets": [m for m in d.get("markets") or [] if str(m.get("id")) in allowed]}
        return extract_candidates([d], _ALT_SPEC, now_ms=now_ms)

    with ThreadPoolExecutor(max_workers=8) as pool:
        alt_cands = [c for cs in pool.map(detail, upcoming) for c in cs]

    log("Rating picks with team form and head-to-head...")
    booked_keys = {_key(c) for c in booked}
    # A game that has kicked off can't be re-rated: the model's job was to price it beforehand, and a
    # probability invented after the fact is noise. Only live picks go to the model.
    to_rate = [c for c in booked if c.event_id not in started]
    rated = _rate(to_rate + [c for c in alt_cands if _key(c) not in booked_keys], stats, cache_dir, no_calibration)
    by_key = {_key(c): c for c in rated}

    # The odds this code was booked at, when booker saved it. SportyBet reports today's price, which drifts
    # once a game is over, so a finished leg must keep the price it was taken at.
    as_booked = _booked_odds(code)

    legs = []
    for c in booked:
        is_started = c.event_id in started
        r = c if is_started else by_key.get(_key(c), c)
        ev = meta.get(c.event_id, {})
        pick = {**pick_to_dict(r), "winProb": None if is_started else r.win_prob}
        locked = as_booked.get(_key(c))
        if is_started:
            # Nothing the model says about a played game is meaningful; show it as it was taken.
            pick.update(edge=None, modelProb=None, winProb=None, rulesNote=None)
            if locked is not None:
                pick["odds"] = locked
                pick["bookedOdds"] = locked
        legs.append({
            "pick": pick,
            "verdict": verdict(r, is_started),
            "warning": None if is_started else anomaly(r),
            "started": is_started,
            "matchStatus": ev.get("matchStatus"),
            "score": ev.get("setScore"),
            "result": _result_from_score(c, ev) if is_started else None,
            "alternatives": [] if is_started else _alternatives(r, rated),
        })

    picks = [c if c.event_id in started else by_key.get(_key(c), c) for c in booked]
    total = math.prod(as_booked.get(_key(c), c.odds) for c in picks)
    live_picks = [c for c in picks if c.event_id not in started]
    p_model = math.prod(c.win_prob for c in live_picks) if live_picks else None
    p_book = math.prod((c.market_prob if c.market_prob is not None else c.probability) for c in live_picks) if live_picks else None
    rated_edges = [(i, l["pick"]["edge"]) for i, l in enumerate(legs) if l["pick"]["edge"] is not None and not l["started"]]
    weakest = min(rated_edges, key=lambda t: t[1])[0] if rated_edges else None
    counts = {v: sum(1 for l in legs if l["verdict"] == v) for v in ("value", "fair", "weak", "suspect", "unrated", "started")}

    notes = []
    if data.get("unavailableOutcomes"):
        notes.append(f"{len(data['unavailableOutcomes'])} selection(s) on this code are no longer available "
                     f"on SportyBet and are not shown.")
    if counts["started"]:
        notes.append(
            f"{counts['started']} game(s) already kicked off. Those legs keep the price they were taken at and "
            f"carry no model rating: the win chance and expected return above cover only the games still to come."
            if as_booked else
            f"{counts['started']} game(s) already kicked off, so they can't be changed or re-rated. booker didn't "
            f"book this code, so their prices are SportyBet's current ones, not the price you took.")
    if counts["unrated"]:
        notes.append(f"{counts['unrated']} pick(s) couldn't be rated: the model doesn't price that market, "
                     f"or there isn't enough recent form for the teams.")
    log("Done")
    return {
        "code": code,
        "region": client.region,
        "shareUrl": data.get("shareURL") or f"{client.site}/?shareCode={code}",
        "deadline": data.get("deadline"),
        "legs": legs,
        "totalOdds": round(total, 2),
        "modelWinProb": p_model,
        "bookWinProb": p_book,
        "expectedReturn": None if p_model is None else p_model * total - 1,
        "settledLegs": sum(1 for l in legs if l["result"]),
        "asBooked": bool(as_booked),
        "weakest": weakest,
        "counts": counts,
        "notes": notes,
    }


# ------------------------------------------------------------------------------------------ CLI


def main(argv: list[str] | None = None) -> int:
    import argparse

    from .client import REGIONS

    p = argparse.ArgumentParser(prog="booker check", description="Rate every pick on a SportyBet booking code.")
    p.add_argument("code", help="Booking code, e.g. NPTWUK")
    p.add_argument("--region", default="ng", choices=REGIONS)
    p.add_argument("--no-cache", action="store_true")
    p.add_argument("--json", action="store_true")
    args = p.parse_args(sys.argv[1:] if argv is None else argv)
    try:
        r = check(args.code, args.region, log=(lambda _m: None) if args.json else (lambda m: print(m, file=sys.stderr)),
                  no_cache=args.no_cache)
    except (SportyBetError, ValueError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
    if args.json:
        print(json.dumps(r, indent=2, default=str))
        return 0
    label = {"value": "VALUE", "fair": "fair", "weak": "WEAK", "suspect": "SUSPECT", "unrated": "unrated", "started": "started"}
    print(f"\nTicket {r['code']}: {len(r['legs'])} picks, {r['totalOdds']:.2f} odds. Win chance: model "
          f"{r['modelWinProb']:.0%}, bookmaker {r['bookWinProb']:.0%}. Expected return {r['expectedReturn']:+.0%}.\n")
    for i, leg in enumerate(r["legs"], 1):
        pk = leg["pick"]
        edge = f"{pk['edge']:+.1%}" if pk["edge"] is not None else "  -  "
        mark = "  <- weakest" if r["weakest"] == i - 1 else ""
        print(f"{i:>2}. {pk['fixture']} | {pk['pick']} ({pk['market']}) @ {pk['odds']:.2f}  edge {edge}  "
              f"[{label[leg['verdict']]}]{mark}")
        if leg.get("warning"):
            print(f"      ! {leg['warning']}")
        for a in leg["alternatives"]:
            print(f"      try: {a['pick']} ({a['market']}) @ {a['odds']:.2f}  edge {a['edge']:+.1%}  - {a['why']}")
    for n in r["notes"]:
        print(f"Note: {n}")
    return 0
