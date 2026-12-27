"""Today's SportyBet prices for a few matches, asked for only when somebody needs them.

Hosted, the full scan runs three times a day (see `scanner.HOSTED_SCAN_HOURS`), so its prices can be hours old by
the time a slip is checked. This reads just the matches on that slip, straight from SportyBet, and keeps each
answer in memory for a few minutes so a slip left open doesn't ask again every minute.
"""

from __future__ import annotations

import threading
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Iterable

from .client import SportyBetClient, SportyBetError
from .prices import key

TTL_S = 300
RETRY_S = 60  # after a failed lookup, leave SportyBet alone for this long
MAX_EVENTS = 20
_CACHE: dict[str, tuple[float, dict[str, float] | None]] = {}
_LOCK = threading.Lock()


def _prices(ev: dict) -> dict[str, float]:
    out = {}
    for m in ev.get("markets") or []:
        if m.get("status") not in (0, None) or m.get("banned"):
            continue
        for o in m.get("outcomes") or []:
            if o.get("isActive") != 1:
                continue
            try:
                out[key(ev["eventId"], str(m.get("id")), str(m.get("specifier") or ""), str(o.get("id")))] = float(o["odds"])
            except (KeyError, TypeError, ValueError):
                continue
    return out


def current(event_ids: Iterable[str], client: SportyBetClient | None = None) -> dict[str, tuple[int, dict[str, float]]]:
    """event id -> (when checked in ms, {price key: odds}). Matches SportyBet didn't answer for are left out."""
    ids = list(dict.fromkeys(event_ids))[:MAX_EVENTS]
    now = time.time()
    with _LOCK:
        for k in [k for k, (at, p) in _CACHE.items() if now - at > (TTL_S if p is not None else RETRY_S)]:
            del _CACHE[k]
        need = [e for e in ids if e not in _CACHE]
    if need:
        client = client or SportyBetClient(region="ng", timeout=6.0)

        def fetch(eid: str) -> tuple[str, dict[str, float] | None]:
            try:
                ev = client.event_detail(eid)
            except SportyBetError:
                return eid, None
            return eid, _prices(ev) if ev.get("eventId") else None

        with ThreadPoolExecutor(max_workers=4) as pool:
            got = list(pool.map(fetch, need))
        with _LOCK:
            for eid, p in got:
                _CACHE[eid] = (time.time(), p)
    with _LOCK:
        hits = {e: _CACHE[e] for e in ids if e in _CACHE}
    return {e: (int(at * 1000), p) for e, (at, p) in hits.items() if p is not None}
