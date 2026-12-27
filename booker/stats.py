"""Team form, head-to-head and live season standings from Sportradar's public stats feed.

SportyBet's own "Statistics" tab is a Sportradar widget, and SportyBet's event/competitor ids are
Sportradar ids (sr:match:123 -> 123, sr:competitor:456 -> 456). That lets us look up stats for the
exact fixture we're pricing with no fuzzy team-name matching.
"""

from __future__ import annotations

import hashlib
import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

import requests
from . import store

BASE = "https://stats.fn.sportradar.com/common/en/Etc:UTC/gismo"

_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
    ),
    "Accept": "*/*",
    "Referer": "https://www.sportybet.com/",
    "Origin": "https://www.sportybet.com",
}


@dataclass(frozen=True)
class MatchResult:
    match_id: int
    home_uid: int
    away_uid: int
    home_goals: int
    away_goals: int
    uts: int
    neutral: bool = False
    season_id: int | None = None
    utid: int | None = None
    tid: int | None = None
    # The score after extra time or penalties, when the tie went that far. `home_goals`/`away_goals`
    # stay at 90 minutes, because that is what every football market settles on; this is kept so a
    # sport where overtime counts can still ask for the real final score.
    final_home: int | None = None
    final_away: int | None = None
    period: str | None = None

    def outcome_for(self, uid: int) -> str:
        """'W', 'D' or 'L' from the perspective of `uid`."""
        if self.home_goals == self.away_goals:
            return "D"
        home_won = self.home_goals > self.away_goals
        return "W" if (home_won == (uid == self.home_uid)) else "L"

    def goals_for(self, uid: int) -> int:
        return self.home_goals if uid == self.home_uid else self.away_goals

    def goals_against(self, uid: int) -> int:
        return self.away_goals if uid == self.home_uid else self.home_goals


@dataclass(frozen=True)
class TeamStats:
    uid: int
    recent: tuple[MatchResult, ...]  # newest first
    h2h: tuple[MatchResult, ...]  # newest first, may be empty
    seasons_by_utid: dict[int, int] | None = None  # unique tournament id -> current season id
    seasons_by_tid: dict[int, int] | None = None  # tournament id -> current season id

    @property
    def form_string(self) -> str:
        return "".join(m.outcome_for(self.uid) for m in self.recent[:6])


def sr_numeric_id(sr_id: str) -> int | None:
    """'sr:competitor:4716' -> 4716; returns None if it doesn't look like a Sportradar id."""
    if not sr_id:
        return None
    tail = sr_id.rsplit(":", 1)[-1]
    return int(tail) if tail.isdigit() else None


# Sportradar's period code for a tie decided past 90 minutes: "ot" after extra time, "ap" after penalties.
PAST_NINETY = ("ot", "ap")


def _ninety_minute_score(raw: dict[str, Any], result: dict[str, Any]) -> tuple[int, int]:
    """The 90-minute score, which is what 1X2, Over/Under, Double Chance, DNB and BTTS all settle on.

    A 1-1 won 6-5 on penalties is a 1-1 draw for betting; `result` carries the shootout total instead.
    Falls back to `result` when the feed gives no full-time period, since there is nothing better."""
    if str(result.get("period") or "").lower() not in PAST_NINETY:
        return int(result["home"]), int(result["away"])
    ft = (raw.get("periods") or {}).get("ft") or {}
    if ft.get("home") is None or ft.get("away") is None:
        return int(result["home"]), int(result["away"])
    return int(ft["home"]), int(ft["away"])


def _parse_match(raw: dict[str, Any]) -> MatchResult | None:
    try:
        teams = raw["teams"]
        result = raw.get("result") or {}
        if result.get("home") is None or result.get("away") is None:
            return None
        if raw.get("postponed") or raw.get("canceled") or raw.get("walkover"):
            return None
        home_goals, away_goals = _ninety_minute_score(raw, result)
        return MatchResult(
            match_id=int(raw["_id"]),
            home_uid=int(teams["home"]["uid"]),
            away_uid=int(teams["away"]["uid"]),
            home_goals=home_goals,
            away_goals=away_goals,
            uts=int((raw.get("time") or {}).get("uts") or 0),
            neutral=bool(raw.get("neutralground")),
            season_id=int(raw["_seasonid"]) if raw.get("_seasonid") else None,
            utid=int(raw["_utid"]) if raw.get("_utid") else None,
            tid=int(raw["_tid"]) if raw.get("_tid") else None,
            final_home=int(result["home"]),
            final_away=int(result["away"]),
            period=str(result.get("period") or "") or None,
        )
    except (KeyError, TypeError, ValueError):
        return None


def _extract_seasons(data: dict[str, Any]) -> tuple[dict[int, int], dict[int, int]]:
    by_utid: dict[int, int] = {}
    by_tid: dict[int, int] = {}
    for utid_str, ut in (data.get("uniquetournaments") or {}).items():
        cs = ut.get("currentseason") or ut.get("seasonid")
        if cs and str(utid_str).isdigit():
            by_utid[int(utid_str)] = int(cs)
    for tid_str, t in (data.get("tournaments") or {}).items():
        cs = t.get("currentseason") or t.get("seasonid")
        if cs and str(tid_str).isdigit():
            by_tid[int(tid_str)] = int(cs)
            utid = t.get("_utid")
            if utid:
                by_utid.setdefault(int(utid), int(cs))
    return by_utid, by_tid


class StatsClient:
    def __init__(
        self,
        cache_dir: Path | None = Path(".booker_cache"),
        ttl_seconds: int = 3 * 3600,
        timeout: float = 15.0,
        workers: int = 6,
    ):
        self.cache_dir = cache_dir
        self.ttl = ttl_seconds
        self.timeout = timeout
        self.workers = workers
        self.session = requests.Session()
        self.session.headers.update(_HEADERS)
        self._season_map_cache: tuple[dict[int, int], dict[int, int]] | None = None
        # Requests made, and how many Sportradar refused or never answered, so a scan can tell "no data for this
        # team" from "we were cut off".
        self.requests = self.refused = 0
        self._count_lock = threading.Lock()
        if cache_dir:
            cache_dir.mkdir(parents=True, exist_ok=True)
            store.prune_scratch(cache_dir, ttl_seconds)

    # ------------------------------------------------------------------ fetch
    def _cache_path(self, path: str) -> Path | None:
        if not self.cache_dir:
            return None
        return self.cache_dir / (hashlib.sha1(path.encode()).hexdigest() + ".json")

    def _get(self, path: str) -> Any:
        cp = self._cache_path(path)
        cached = store.read_scratch(cp, self.ttl) if cp else None  # on disk, never in the database
        if cached is not None:
            try:
                return json.loads(cached)
            except ValueError:
                pass
        with self._count_lock:
            self.requests += 1
        try:
            resp = self.session.get(f"{BASE}/{path}", timeout=self.timeout)
            resp.raise_for_status()
            body = resp.json()
        except (requests.RequestException, ValueError) as exc:
            code = getattr(getattr(exc, "response", None), "status_code", None)
            if code is None or code in (403, 429) or code >= 500:
                with self._count_lock:
                    self.refused += 1
            return None
        docs = body.get("doc") or []
        if not docs or docs[0].get("event") == "exception":
            return None
        data = docs[0].get("data")
        if cp:
            try:
                store.write_scratch(cp, json.dumps(data))
            except Exception:  # noqa: BLE001 - a cache write must never fail a fetch
                pass
        return data

    # ----------------------------------------------------------------- public
    def last_matches_with_seasons(self, uid: int, n: int = 10) -> tuple[list[MatchResult], dict[int, int], dict[int, int]]:
        """Last `n` results plus the (utid -> season, tid -> season) maps that come with them."""
        data = self._get(f"stats_team_lastx/{uid}/{n}")
        if not isinstance(data, dict):
            return [], {}, {}
        matches = [m for m in (_parse_match(r) for r in data.get("matches") or []) if m]
        matches.sort(key=lambda m: -m.uts)
        by_utid, by_tid = _extract_seasons(data)
        return matches, by_utid, by_tid

    def season_results(self, season_id: int) -> list[MatchResult]:
        """Every finished match of a league season (for the opponent-adjusted ratings in booker.ratings)."""
        data = self._get(f"stats_season_fixtures2/{season_id}")
        if not isinstance(data, dict):
            return []
        return [m for m in (_parse_match(r) for r in data.get("matches") or []) if m]

    def last_matches(self, uid: int, n: int = 10) -> list[MatchResult]:
        return self.last_matches_with_seasons(uid, n)[0]

    def head_to_head(self, uid_a: int, uid_b: int) -> list[MatchResult]:
        data = self._get(f"stats_team_versusrecent/{uid_a}/{uid_b}")
        if not isinstance(data, dict):
            return []
        matches = [m for m in (_parse_match(r) for r in data.get("matches") or []) if m]
        matches.sort(key=lambda m: -m.uts)
        return matches

    def team_stats(self, uid: int, opponent_uid: int, n: int = 10) -> TeamStats:
        recent = tuple(self.last_matches(uid, n))
        h2h = tuple(self.head_to_head(uid, opponent_uid))
        return TeamStats(uid=uid, recent=recent, h2h=h2h)

    def fixtures_stats(
        self, fixtures: list[tuple[int, int]], n: int = 10, progress: Callable[[int, int], None] | None = None
    ) -> dict[tuple[int, int], tuple[TeamStats, TeamStats]]:
        """Fetch stats for many (home_uid, away_uid) pairs concurrently; `progress(done, total)` after each."""
        uniq = list(dict.fromkeys(fixtures))

        def work(pair: tuple[int, int]) -> tuple[tuple[int, int], tuple[TeamStats, TeamStats]]:
            home, away = pair
            h_rec, h_ut, h_t = self.last_matches_with_seasons(home, n)
            a_rec, a_ut, a_t = self.last_matches_with_seasons(away, n)
            h2h = tuple(self.head_to_head(home, away))
            return pair, (TeamStats(home, tuple(h_rec), h2h, h_ut, h_t), TeamStats(away, tuple(a_rec), h2h, a_ut, a_t))

        if progress is None:
            with ThreadPoolExecutor(max_workers=self.workers) as pool:
                return dict(pool.map(work, uniq))
        out: dict[tuple[int, int], tuple[TeamStats, TeamStats]] = {}
        with ThreadPoolExecutor(max_workers=self.workers) as pool:
            for fut in as_completed([pool.submit(work, p) for p in uniq]):
                key, val = fut.result()
                out[key] = val
                progress(len(out), len(uniq))
        return out

    # ------------------------------------------------------------ league tables (used by booker.motivated)
    def tournament_season_maps(self) -> tuple[dict[int, int], dict[int, int]]:
        """(utid -> current season, tid -> current season) from Sportradar's football config tree."""
        if self._season_map_cache is not None:
            return self._season_map_cache
        tree = self._get("config_tree_mini/41/0/1")
        ut_to_season: dict[int, int] = {}
        t_to_season: dict[int, int] = {}
        if isinstance(tree, list) and tree:
            for cat in tree[0].get("realcategories") or []:
                for utid_str, ut in (cat.get("uniquetournaments") or {}).items():
                    cs = ut.get("currentseason") or ut.get("seasonid")
                    if cs and str(utid_str).isdigit():
                        ut_to_season[int(utid_str)] = int(cs)
                for t in cat.get("tournaments") or []:
                    cs = t.get("currentseason") or t.get("seasonid")
                    tid = t.get("_id")
                    if cs and tid:
                        t_to_season[int(tid)] = int(cs)
                        if t.get("_utid"):
                            ut_to_season.setdefault(int(t["_utid"]), int(cs))
        self._season_map_cache = (ut_to_season, t_to_season)
        return self._season_map_cache

    def resolve_season_id(
        self,
        tournament_id_str: str,
        home_stats: TeamStats | None = None,
        away_stats: TeamStats | None = None,
    ) -> int | None:
        """SportyBet tournament id ('sr:tournament:17' / 'sr:simple_tournament:27213') -> Sportradar season id."""
        tid = sr_numeric_id(tournament_id_str)
        is_simple = "simple_tournament" in (tournament_id_str or "")

        # 1. The teams' own tournament metadata (no extra request)
        for ts in (home_stats, away_stats):
            if ts is None or tid is None:
                continue
            if is_simple and ts.seasons_by_tid and tid in ts.seasons_by_tid:
                return ts.seasons_by_tid[tid]
            if not is_simple and ts.seasons_by_utid and tid in ts.seasons_by_utid:
                return ts.seasons_by_utid[tid]
            if ts.seasons_by_utid and tid in ts.seasons_by_utid:
                return ts.seasons_by_utid[tid]
            if ts.seasons_by_tid and tid in ts.seasons_by_tid:
                return ts.seasons_by_tid[tid]

        # 2. Sportradar's global tournament tree
        if tid is not None:
            ut_map, t_map = self.tournament_season_maps()
            sid = (t_map.get(tid) or ut_map.get(tid)) if is_simple else (ut_map.get(tid) or t_map.get(tid))
            if sid:
                return sid

        # 3. Both teams recently played in the same single season: use it
        if home_stats and away_stats and home_stats.recent and away_stats.recent:
            common = ({m.season_id for m in home_stats.recent[:4] if m.season_id}
                      & {m.season_id for m in away_stats.recent[:4] if m.season_id})
            if len(common) == 1:
                return next(iter(common))
        return None

    def season_tables_raw(self, season_id: int) -> dict[str, Any] | None:
        data = self._get(f"stats_season_tables/{season_id}")
        return data if isinstance(data, dict) else None

    def fetch_season_tables_batch(self, season_ids: list[int]) -> dict[int, dict[str, Any]]:
        """Raw `stats_season_tables/{sid}` for several seasons, fetched concurrently."""
        uniq = list(dict.fromkeys(s for s in season_ids if s))
        if not uniq:
            return {}
        with ThreadPoolExecutor(max_workers=self.workers) as pool:
            return {sid: data for sid, data in pool.map(lambda s: (s, self.season_tables_raw(s)), uniq) if data is not None}
