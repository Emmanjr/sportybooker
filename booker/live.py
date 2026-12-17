"""Follow open slips while the games are on: live score, minute, and whether each pick is winning now.

Final settlement still comes from `history.settle` (Sportradar's final score), which the web server runs in
the background; this module only reads SportyBet's live feed, so a "won" here before settlement is
provisional unless the pick is already locked (e.g. Over 2.5 once three goals are in).
"""

from __future__ import annotations

import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Callable

from . import history
from .client import SportyBetClient, SportyBetError
from .history import HALF_LOST, HALF_WON, LOST, PENDING, VOID, WON, _line, settle_leg

ENDED_STATUSES = {"ended", "aet", "ap", "ft", "after penalties", "after extra time", "abandoned", "cancelled"}


def locked(market_id: str, specifier: str, pick: str, h: int, a: int) -> str | None:
    """WON / LOST if the current score already decides this pick whatever happens next, else None."""
    d = (pick or "").strip().lower()
    total = h + a
    if market_id == "18":
        line = _line(specifier, d)
        if line is None:
            return None
        if total > line + 0.25:  # goals only go up, so an over that's through can't be undone
            return WON if d.startswith("over") else LOST if d.startswith("under") else None
        return None
    if market_id == "29" and h > 0 and a > 0:
        return WON if d in ("yes", "gg") else LOST if d in ("no", "ng") else None
    return None


def _parse_score(s: Any) -> tuple[int, int] | None:
    try:
        h, a = str(s).split(":")
        return int(h), int(a)
    except (ValueError, AttributeError):
        return None


_NOW = {WON: "winning", HALF_WON: "winning", LOST: "losing", HALF_LOST: "losing", VOID: "level"}


def leg_state(leg: dict, ev: dict | None, now_ms: int) -> dict:
    """What a leg looks like right now: upcoming / live (winning, losing, level) / ended / settled."""
    out = {"phase": "upcoming", "state": None, "score": leg.get("score"), "minute": None, "provisional": False}
    if leg["result"] != PENDING:
        out.update(phase="settled", state=leg["result"])
        return out
    if not leg.get("start_ms") or leg["start_ms"] > now_ms:
        return out
    if not ev:
        out.update(phase="awaiting", state=None)  # kicked off, but SportyBet no longer lists it
        return out
    score = _parse_score(ev.get("setScore"))
    status = str(ev.get("matchStatus") or "").strip()
    ended = ev.get("status") in (2, 3, 4) or status.lower() in ENDED_STATUSES
    if score is None:
        out.update(phase="ended" if ended else "starting")
        return out
    out["score"] = f"{score[0]}-{score[1]}"
    result = settle_leg(leg["market_id"], leg["specifier"] or "", leg["pick"] or "", *score)
    if ended:
        out.update(phase="ended", state=result, provisional=True)
        return out
    lock = locked(leg["market_id"], leg["specifier"] or "", leg["pick"] or "", *score)
    minute = str(ev.get("playedSeconds") or "").split(":")[0]
    out.update(phase="live", minute=f"{minute}'" if minute.isdigit() else status or "live",
               period=status, state=lock or _NOW.get(result or "", "live"), locked=bool(lock))
    return out


def slip_state(legs: list[dict]) -> str:
    """lost as soon as one leg is lost (a half-lost leg only cuts the payout); won once every leg is through."""
    states = [l["live"]["state"] for l in legs]
    phases = [l["live"]["phase"] for l in legs]
    if LOST in states:
        return "lost"
    if states and all(s in (WON, HALF_WON, HALF_LOST, VOID) for s in states):
        return "won"
    if "live" in phases:
        return "live"
    if all(p == "upcoming" for p in phases):
        return "upcoming"
    return "in progress"


def track(
    path: Path | None = None,
    now_ms: int | None = None,
    client_factory: Callable[[str], SportyBetClient] = lambda region: SportyBetClient(region=region),
) -> dict:
    """Every unsettled slip in History with a live view of each leg."""
    now_ms = now_ms or int(time.time() * 1000)
    slips = [s for s in history.list_slips(500, path) if s["status"] == PENDING]
    wanted = {(s["region"] or "ng", l["event_id"]) for s in slips for l in s["legs"]
              if l["result"] == PENDING and l.get("start_ms") and l["start_ms"] <= now_ms}
    clients: dict[str, SportyBetClient] = {}

    def fetch(key: tuple[str, str]) -> tuple[tuple[str, str], dict | None]:
        region, eid = key
        client = clients.setdefault(region, client_factory(region))
        for product in (1, 3):  # live feed first; pre-match feed still answers for some finished games
            try:
                ev = client.event_detail(eid, product)
            except SportyBetError:
                continue
            if ev:
                return key, ev
        return key, None

    with ThreadPoolExecutor(max_workers=8) as pool:
        events = dict(pool.map(fetch, sorted(wanted)))

    out = []
    for s in slips:
        legs = [{**l, "live": leg_state(l, events.get((s["region"] or "ng", l["event_id"])), now_ms)} for l in s["legs"]]
        state = slip_state(legs)
        out.append({**s, "legs": legs, "liveStatus": state,
                    "legsWon": sum(1 for l in legs if l["live"]["state"] in (WON, HALF_WON)),
                    "legsLive": sum(1 for l in legs if l["live"]["phase"] == "live")})
    order = {"live": 0, "in progress": 1, "upcoming": 2, "won": 3, "lost": 4}
    out.sort(key=lambda s: (order.get(s["liveStatus"], 5), min((l["start_ms"] or 0) for l in s["legs"]) if s["legs"] else 0))
    return {"slips": out, "updated": now_ms, "liveGames": len([e for e in events.values() if e and e.get("status") == 1])}
