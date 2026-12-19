"""Other bookmakers' prices from the-odds-api.com, for the price-comparison panel.

The Odds API bills credits per call (markets x regions), and the key booker uses has a small monthly allowance.
So booker only calls it when you open a pick's price page, fetches one league at a time (h2h + totals, one
region = 2 credits), caches each league for 6 hours, and stops for the day after DAILY_CALLS calls or when
fewer than MIN_REMAINING credits are left. Booking codes stay SportyBet-only.
"""

from __future__ import annotations

import json
import os
import re
import time
import unicodedata
from datetime import date
from pathlib import Path
from typing import Any

import requests

from .service import CACHE_DIR
from . import store

BASE = "https://api.the-odds-api.com/v4"
REGION = "uk"
CACHE_S = 6 * 3600
DAILY_CALLS = 10
MIN_REMAINING = 20

# (country, SportyBet tournament) → Odds API sport key. Only leagues the scanner covers.
LEAGUES = {
    ("england", "premier league"): "soccer_epl",
    ("england", "championship"): "soccer_efl_champ",
    ("england", "league one"): "soccer_england_league1",
    ("england", "league two"): "soccer_england_league2",
    ("spain", "laliga"): "soccer_spain_la_liga",
    ("spain", "laliga 2"): "soccer_spain_segunda_division",
    ("germany", "bundesliga"): "soccer_germany_bundesliga",
    ("germany", "2. bundesliga"): "soccer_germany_bundesliga2",
    ("italy", "serie a"): "soccer_italy_serie_a",
    ("italy", "serie b"): "soccer_italy_serie_b",
    ("france", "ligue 1"): "soccer_france_ligue_one",
    ("netherlands", "eredivisie"): "soccer_netherlands_eredivisie",
    ("portugal", "liga portugal"): "soccer_portugal_primeira_liga",
    ("belgium", "pro league"): "soccer_belgium_first_div",
    ("scotland", "premiership"): "soccer_spl",
    ("turkiye", "super lig"): "soccer_turkey_super_league",
    ("turkey", "super lig"): "soccer_turkey_super_league",
    ("usa", "mls"): "soccer_usa_mls",
    ("greece", "super league"): "soccer_greece_super_league",
    ("switzerland", "super league"): "soccer_switzerland_superleague",
    ("international clubs", "uefa champions league"): "soccer_uefa_champs_league",
    ("international clubs", "uefa europa league"): "soccer_uefa_europa_league",
}
BOOK_NAMES = {"williamhill": "William Hill", "paddypower": "Paddy Power", "betfair_ex_uk": "Betfair Exchange",
              "skybet": "Sky Bet", "unibet_uk": "Unibet", "betvictor": "BetVictor", "ladbrokes_uk": "Ladbrokes",
              "coral": "Coral", "boylesports": "BoyleSports", "betway": "Betway", "sport888": "888sport",
              "matchbook": "Matchbook", "grosvenor": "Grosvenor", "casumo": "Casumo", "leovegas": "LeoVegas",
              "livescorebet": "LiveScore Bet", "virginbet": "Virgin Bet", "smarkets": "Smarkets", "betfair_sb_uk": "Betfair"}

_STATE: dict[str, Any] = {"remaining": None, "used": None, "lastError": None, "lastOkMs": None, "latencyMs": None}


def api_key() -> str | None:
    key = os.environ.get("ODDS_API_KEY")
    if key:
        return key.strip()
    env = Path(__file__).resolve().parent.parent / ".env"
    if env.exists():
        for line in env.read_text().splitlines():
            if line.startswith("ODDS_API_KEY="):
                return line.split("=", 1)[1].strip().strip('"').strip("'") or None
    return None


def sport_key(country: str | None, tournament: str | None) -> str | None:
    return LEAGUES.get(((country or "").strip().lower(), (tournament or "").strip().lower()))


def _cache_dir() -> Path:
    d = Path(CACHE_DIR) / "oddsapi"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _budget_file() -> Path:
    return _cache_dir() / "budget.json"


def _calls_today() -> int:
    try:
        b = json.loads(store.read_text(_budget_file()))
        return b["calls"] if b.get("day") == date.today().isoformat() else 0
    except (OSError, ValueError, KeyError):
        return 0


def _count_call() -> None:
    store.write_text(_budget_file(), json.dumps({"day": date.today().isoformat(), "calls": _calls_today() + 1,
                                                "remaining": _STATE["remaining"]}))


def status() -> dict:
    remaining = _STATE["remaining"]
    if remaining is None:
        try:
            remaining = json.loads(store.read_text(_budget_file())).get("remaining")
        except (OSError, ValueError):
            remaining = None
    return {"configured": bool(api_key()), "remaining": remaining, "callsToday": _calls_today(),
            "dailyCalls": DAILY_CALLS, "lastError": _STATE["lastError"], "lastOkMs": _STATE["lastOkMs"],
            "latencyMs": _STATE["latencyMs"]}


def league_odds(key: str, force: bool = False) -> tuple[list[dict] | None, str | None]:
    """All upcoming events with h2h + totals odds for one league. Returns (events, why_not)."""
    cache = _cache_dir() / f"{key}.json"
    cached = None if force else store.read_fresh(cache, CACHE_S)
    if cached is not None:
        try:
            return json.loads(cached), None
        except ValueError:
            pass
    k = api_key()
    if not k:
        return None, "No Odds API key set (ODDS_API_KEY in .env)."
    if _calls_today() >= DAILY_CALLS:
        return None, f"Daily comparison budget used ({DAILY_CALLS} league lookups). Back tomorrow."
    rem = status()["remaining"]
    if rem is not None and int(rem) < MIN_REMAINING:
        return None, f"Only {rem} Odds API credits left this month; comparison is paused to keep some in reserve."
    t0 = time.time()
    try:
        r = requests.get(f"{BASE}/sports/{key}/odds", params={"apiKey": k, "regions": REGION, "markets": "h2h,totals",
                                                              "oddsFormat": "decimal"}, timeout=20)
    except requests.RequestException as exc:
        _STATE["lastError"] = f"network: {exc.__class__.__name__}"
        return None, "The Odds API didn't answer."
    _STATE["latencyMs"] = int((time.time() - t0) * 1000)
    _STATE["remaining"] = r.headers.get("x-requests-remaining", _STATE["remaining"])
    _STATE["used"] = r.headers.get("x-requests-used", _STATE["used"])
    _count_call()
    if not r.ok:
        _STATE["lastError"] = f"HTTP {r.status_code}"
        return None, f"The Odds API refused the request ({r.status_code})."
    events = r.json()
    _STATE["lastError"] = None
    _STATE["lastOkMs"] = int(time.time() * 1000)
    store.write_text(cache, json.dumps(events))
    return events, None


# Words that say nothing about which club it is. "City", "United", "Real" and "Town" are NOT here: they're what
# tells Manchester City from Manchester United, or Real Madrid from Atletico Madrid.
_NOISE = {"fc", "sc", "cf", "ac", "as", "sv", "cd", "ud", "sd", "rc", "afc", "ca", "sl", "sk", "fk", "bk", "if",
          "the", "club", "de", "1", "calcio", "1899", "1846", "04", "05"}
_SAME = {"utd": "united", "man": "manchester", "atl": "atletico", "st": "saint", "wolves": "wolverhampton"}
# Short names that share no word with the full one.
_ALIASES = {"psg": "paris saint germain", "paris sg": "paris saint germain", "spurs": "tottenham hotspur",
            "inter": "inter milan", "internazionale": "inter milan", "gladbach": "borussia monchengladbach"}


def _tokens(name: str) -> set[str]:
    s = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower().strip()
    s = _ALIASES.get(s, s)
    toks = {_SAME.get(t, t) for t in re.findall(r"[a-z0-9]+", s)}
    core = toks - _NOISE
    return core or toks


def _match(t: str, others: set[str]) -> bool:
    """A word matches if it's the same, or one is an abbreviation (prefix of 3+ letters) of the other."""
    return any(t == o or (min(len(t), len(o)) >= 3 and (t.startswith(o) or o.startswith(t))) for o in others)


def _same_team(a: str, b: str) -> bool:
    ta, tb = _tokens(a), _tokens(b)
    only_a = {t for t in ta if not _match(t, tb)}
    only_b = {t for t in tb if not _match(t, ta)}
    shared = len(ta) - len(only_a)
    if not shared:
        return False
    # Each side has a word the other lacks ("city" vs "united", "real" vs "atletico"): two different clubs.
    if only_a and only_b:
        return False
    return shared / min(len(ta), len(tb)) >= 0.5


def _kickoff_ms(e: dict) -> int | None:
    from datetime import datetime

    try:
        return int(datetime.fromisoformat(str(e.get("commence_time")).replace("Z", "+00:00")).timestamp() * 1000)
    except (TypeError, ValueError):
        return None


def find_event(events: list[dict], home: str, away: str, start_ms: int | None = None) -> dict | None:
    """The bookmaker event for this fixture: both team names match and, when known, kick-off is within 3 hours."""
    for e in events:
        if not (_same_team(e.get("home_team", ""), home) and _same_team(e.get("away_team", ""), away)):
            continue
        ko = _kickoff_ms(e)
        if start_ms and ko and abs(ko - start_ms) > 3 * 3_600_000:
            continue
        return e
    return None


def _total_line(specifier: str | None) -> float | None:
    m = re.search(r"total=([\d.]+)", specifier or "")
    return float(m.group(1)) if m else None


def compare(pick: dict) -> dict:
    """Prices for the same selection at other bookmakers. `pick` has fixture, country, tournament, marketId,
    outcomeId, specifier, pick and modelProb (as in the predictions feed)."""
    key = sport_key(pick.get("country"), pick.get("tournament"))
    if not key:
        return {"books": [], "note": "Other bookmakers aren't compared for this league yet."}
    mid = str(pick.get("marketId"))
    if mid not in ("1", "18"):
        return {"books": [], "note": "Other bookmakers are compared for match result and goals markets only."}
    events, why = league_odds(key)
    if events is None:
        return {"books": [], "note": why}
    home, _, away = (pick.get("fixture") or "").partition(" vs ")
    ev = find_event(events, home, away, pick.get("startMs"))
    if not ev:
        return {"books": [], "note": "This match wasn't found at other bookmakers yet."}
    oid = str(pick.get("outcomeId"))
    want_name, want_point = None, None
    if mid == "1":
        want_name = {"1": ev["home_team"], "2": "Draw", "3": ev["away_team"]}.get(oid)
        mkey = "h2h"
    else:
        want_point = _total_line(pick.get("specifier"))
        want_name = "Over" if (pick.get("pick") or "").lower().startswith("over") else "Under"
        mkey = "totals"
    model = pick.get("modelProb")
    books = []
    for b in ev.get("bookmakers", []):
        for m in b.get("markets", []):
            if m.get("key") != mkey:
                continue
            for o in m.get("outcomes", []):
                if o.get("name") == want_name and (want_point is None or abs((o.get("point") or 0) - want_point) < 1e-6):
                    price = float(o["price"])
                    books.append({"book": BOOK_NAMES.get(b["key"], b.get("title") or b["key"]), "key": b["key"],
                                  "odds": price, "implied": 1 / price,
                                  "edge": model * price - 1 if model else None, "updated": m.get("last_update")})
    books.sort(key=lambda x: -x["odds"])
    return {"books": books, "note": None if books else "No other bookmaker prices this exact line.",
            "league": key, "checkedMs": int(time.time() * 1000)}
