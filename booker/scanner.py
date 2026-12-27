"""The autonomous scan behind the predictions feed.

Every `interval` minutes (and whenever someone presses Run a scan) booker reads every upcoming top-league
fixture on SportyBet, prices each outcome with the stats model, and sorts the value it finds into:

- published: the best value pick per match, shown on the feed with a confidence level and its reasoning;
- held back: value the caution rules refused (too good to trust, long odds without enough edge, a market the
  backtest rates weak). Held-back picks are still logged and graded, so the record can't be cherry-picked.

Every rated pick goes to the prediction log, and every publish decision to the feed table (first decision
stands). The latest result is kept in memory and in `<BOOKER_HOME>/scan.json`, so a restart shows it at once.
Nothing here books or bets.
"""

from __future__ import annotations

import json
import math
import os
import threading
import time
from dataclasses import asdict, dataclass, field, fields, replace
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable

from .client import SportyBetClient
from .edge import (CALIBRATION_FILE, EdgeConfig, GoalModel, anomaly, calibration_for, devigged_probability,
                   football_outcome_prob, min_edge_for_odds, rate_candidates)
from .selector import Candidate, OddsSpec, extract_candidates, one_per_event
from .service import CACHE_DIR, OUTER_TOTALS_EXTRA_EDGE, is_outer_total, log_rated, pick_to_dict
from .sports import resolve_excludes, resolve_leagues
from .stats import StatsClient
from . import db, store

SPORT = "sr:sport:1"
MARKETS = ["1", "18", "10", "11", "29"]  # 1X2, over/under, double chance, draw no bet, BTTS
MIN_ODDS, MAX_ODDS = 1.15, 5.0
# The feed only publishes clear value. Small edges (2-5%) are within the model's noise: with five markets per
# match almost every fixture shows one, so they stay in the prediction log but don't make the feed.
MIN_EDGE = 0.05
LONG_ODDS_EDGE_PER_POINT = 0.02  # above 2.00 odds, each point of odds needs 2 more points of edge (edge.py too)
# Past this price the graded feed says the model can't pick winners at all (0 of 8 settled, against a model
# expectation of 24%), so no edge is enough. Long shots stay in the builders, behind their own warnings.
MAX_PUBLISH_ODDS = 4.0
MIN_CONFIDENCE = 3  # Low and Very low confidence picks are held back (still logged and graded)
MAX_MATCHES = 250
# Which leagues the published feed scans. "all" is every competition SportyBet lists; "top" is booker's 21
# strongest, where the model has the most history. BOOKER_SCAN_TIER=top goes back.
#
# Measured on live fixtures before switching: all saw 328 fixtures against top's 41 and took 27.6s against
# 18.5s, for 1 extra published pick (2 against 1) and 50 extra held ones, 47 of them very low confidence.
# Widening doesn't lower the bar - the confidence, anomaly and edge rules still decide - so the extra
# leagues mostly fill the held list, which is the quality control doing its job. The fixture fetch is the
# same either way; only the rating work grows.
SCAN_TIER = os.environ.get("BOOKER_SCAN_TIER", "all").strip().lower() or "all"
MAX_PAGES = 30
DEFAULT_INTERVAL_MIN = 15
# Hosted, Supabase's pg_cron runs the scan at these hours, Lagos time (UTC+1 all year). It works in UTC, so its
# schedule is "0 7,11,17 * * *"; change both together. BOOKER_SCAN_MINUTES only applies to a local server.
HOSTED_SCAN_HOURS = (8, 12, 18)
HOSTED_SCAN_TZ = timezone(timedelta(hours=1))
# A scan that Sportradar refused more than this share of is thrown away rather than published.
MAX_REFUSED = 0.25
MIN_REQUESTS_TO_JUDGE = 20
WEAK_MARKETS = {"29": "both teams to score"}  # the backtest prices BTTS worse than simply guessing
CONFIDENCE_LABELS = ["", "Very low", "Low", "Medium", "High", "Very high"]

STAGES = ["Reading fixtures", "Fetching bookmaker odds", "Rating every match",
          "Checking prices against the caution rules", "Choosing predictions"]


class Cancelled(Exception):
    pass


def home_dir() -> Path:
    return Path(os.environ.get("BOOKER_HOME") or ".booker")


def snapshot_path() -> Path:
    return home_dir() / "scan.json"


# ------------------------------------------------------------------------------------------- window


def scan_window(now: datetime | None = None) -> float:
    """Hours ahead to scan: through the coming Sunday night (so Today, Tomorrow and Weekend all have
    fixtures), never less than 48 hours or more than 6 days."""
    now = (now or datetime.now()).astimezone()
    days_to_sunday = (6 - now.weekday()) % 7
    end = (now + timedelta(days=days_to_sunday)).replace(hour=23, minute=59, second=0, microsecond=0)
    hours = (end - now).total_seconds() / 3600
    return min(144.0, max(48.0, hours))


# ------------------------------------------------------------------------------------------ helpers


def confidence(c: Candidate, info: dict | None) -> int:
    """1 (very low) to 5 (very high): how much to trust this pick, not how big its edge is.

    Starts from the chance of the pick winning, then marks it down for thin data (fewer than 8 of the last 10
    games, no league ratings), a wide disagreement with the bookmaker, and markets the backtest rates weak.
    """
    p = c.win_prob
    score = 1 if p < 0.40 else 2 if p < 0.55 else 3 if p < 0.70 else 4 if p < 0.82 else 5
    if info is None or info.get("strength", 0) < 0.8:
        score -= 1
    if info is not None and info.get("ratings") is None:
        score -= 1
    if c.model_prob is not None and c.market_prob is not None and abs(c.model_prob - c.market_prob) > 0.15:
        score -= 1
    if is_outer_total(c) or c.market_id in WEAK_MARKETS:
        score -= 1
    return max(1, min(5, score))


def held_reasons(c: Candidate, conf: int | None = None) -> list[str]:
    """Every rule this pick fails, in the order they are worth reading. A pick often breaks more than one,
    and showing only the first hid the useful one: a 4.90 long shot with thin data reported its price and
    said nothing about the data."""
    out: list[str] = []
    a = anomaly(c)
    if a:
        out.append(f"Too good to trust: {a}")
    if conf is not None and conf < MIN_CONFIDENCE:
        out.append(f"{CONFIDENCE_LABELS[conf]} confidence: thin recent data or a wide gap from the bookmaker")
    if c.market_id in WEAK_MARKETS:
        out.append(f"Weak market: the backtest rates the model no better than guessing on {WEAK_MARKETS[c.market_id]}")
    need = publish_edge(c.odds)
    if is_outer_total(c) and c.edge < need + OUTER_TOTALS_EXTRA_EDGE:
        want, got = _pct_pair(need + OUTER_TOTALS_EXTRA_EDGE, c.edge)
        out.append(f"Weak market: outer goal lines need {want} edge; this has {got}")
    if c.odds > MAX_PUBLISH_ODDS:
        out.append(f"Odds {c.odds:.2f} are above the {MAX_PUBLISH_ODDS:.2f} booker publishes: the graded "
                   f"record shows the model can't price games this far out")
    elif c.edge < need:
        want, got = _pct_pair(need, c.edge)
        out.append(f"Long odds need {want} edge or more; this has {got}")
    return out


def held_reason(c: Candidate, conf: int | None = None) -> str | None:
    """Why a value pick (edge >= MIN_EDGE) is held back, or None to publish it."""
    return " · ".join(held_reasons(c, conf)) or None


# When most of a match's markets look "too good to trust", the model has misread the match itself (a goals
# estimate far from the bookmaker's, say), and the one line that slipped under the limits is no safer.
MATCH_DISTRUST_SHARE = 0.5
MATCH_DISTRUST_MIN_MARKETS = 3


def distrusted_matches(rated: list[Candidate]) -> dict[str, str]:
    """event id -> hold reason, for matches where at least half of the rated markets trip the anomaly check."""
    by: dict[str, list[Candidate]] = {}
    for c in rated:
        if c.model_prob is not None and c.market_prob is not None:
            by.setdefault(c.event_id, []).append(c)
    out: dict[str, str] = {}
    for eid, cs in by.items():
        bad = sum(1 for c in cs if anomaly(c))
        if len(cs) >= MATCH_DISTRUST_MIN_MARKETS and bad / len(cs) >= MATCH_DISTRUST_SHARE:
            out[eid] = (f"Too good to trust: {bad} of {len(cs)} markets on this match are far from the bookmaker, "
                        f"so the model has likely misread the match")
    return out


def _pct1(x: float) -> str:
    """+8.5% style."""
    return f"{x * 100:+.1f}%"


def _pct_pair(need: float, have: float) -> tuple[str, str]:
    """The two numbers at the first precision that tells them apart, so a near miss never reads
    'needs +6.4%, has +6.4%' - which is what a pick beaten by a thousandth of a point looked like."""
    a = b = ""
    for dp in (1, 2, 3):
        a, b = f"{need * 100:+.{dp}f}%", f"{have * 100:+.{dp}f}%"
        if a != b:
            break
    return a, b.replace(".0%", "%")


def publish_edge(odds: float) -> float:
    return MIN_EDGE + LONG_ODDS_EDGE_PER_POINT * max(0.0, odds - 2.0)


def _wdl(stats: Any) -> str:
    rec = list(stats.recent)
    w = sum(m.outcome_for(stats.uid) == "W" for m in rec)
    d = sum(m.outcome_for(stats.uid) == "D" for m in rec)
    return f"{w}W {d}D {len(rec) - w - d}L"


def _goals(stats: Any) -> tuple[int, int]:
    return (sum(m.goals_for(stats.uid) for m in stats.recent), sum(m.goals_against(stats.uid) for m in stats.recent))


_CLUB_TOKENS = {"FC", "SC", "CF", "AC", "AS", "SV", "GD", "CD", "UD", "SD", "RC", "AFC", "CA", "SL", "SK", "FK",
                "BK", "IF", "VFB", "VFL", "TSG", "1.", "AJ", "OGC", "RCD", "SSC", "US", "KV", "KRC", "NK"}


def _short(name: str) -> str:
    """A readable short team name: 'FC Twente Enschede' -> 'Twente', 'Nottingham Forest' stays."""
    if len(name) <= 16:
        return name
    words = [w for w in name.split() if w.upper() not in _CLUB_TOKENS] or name.split()
    short = " ".join(words)
    if len(short) <= 16:
        return short
    return words[0] if len(words[0]) > 3 else " ".join(words[:2])


def _h2h_line(c: Candidate, home: Any) -> str | None:
    h2h = list(home.h2h)[:5]
    if not h2h:
        return None
    n = len(h2h)
    if c.market_id == "18":
        from .history import _line

        line = _line(c.specifier, c.outcome_desc)
        if line is not None:
            if c.outcome_desc.lower().startswith("over"):
                k = sum((m.home_goals + m.away_goals) > line for m in h2h)
                return f"Over {line:g} in {k} of last {n} meetings"
            k = sum((m.home_goals + m.away_goals) < line for m in h2h)
            return f"Under {line:g} in {k} of last {n} meetings"
    if c.market_id == "29":
        both = sum(m.home_goals > 0 and m.away_goals > 0 for m in h2h)
        return f"Both scored in {both} of last {n} meetings"
    w = sum(m.outcome_for(home.uid) == "W" for m in h2h)
    d = sum(m.outcome_for(home.uid) == "D" for m in h2h)
    return f"{_short(c.home)} {w}W {d}D {n - w - d}L in last {n} meetings"


# Whether the learned layer is allowed to change a published pick. Off unless booker is told otherwise,
# and even then each half has to have passed its own walk-forward before it counts (see booker.rl).
LEARNED_LIVE = os.environ.get("BOOKER_LEARNED", "").strip().lower() in {"1", "true", "on", "net"}


def _advisor(cache_dir: Path | None):
    """The learned layer, or None when nothing has been fitted yet.

    Never fatal: a scan that cannot read a saved fit runs exactly as booker always has."""
    try:
        from .rl import Advisor

        a = Advisor(cache_dir, live_net=LEARNED_LIVE, live_policy=False)
        return a if (a.net is not None or a.policy is not None) else None
    except Exception:  # noqa: BLE001 - the scan must survive anything the learned layer does
        return None


def _calibration_meta(cache_dir: Path | None) -> dict | None:
    if cache_dir is None:
        return None
    try:
        return json.loads(store.read_text(cache_dir / CALIBRATION_FILE)).get("football")
    except (ValueError, OSError):
        return None


def _fmt_day(iso: str | None) -> str:
    try:
        return datetime.fromisoformat(iso).strftime("%-d %b") if iso else ""
    except ValueError:
        return ""


def factors(c: Candidate, info: dict | None, calib: dict | None, cfg: EdgeConfig) -> list[dict]:
    """The 'why the model priced it here' rows for one pick."""
    out: list[dict] = []
    if not info or not info.get("home") or not info.get("away"):
        return out
    home, away = info["home"], info["away"]
    out.append({"k": f"Form, last {len(home.recent)}", "v": f"{_short(c.home)} {_wdl(home)} · {_short(c.away)} {_wdl(away)}"})
    (hf, ha), (af, aa) = _goals(home), _goals(away)
    out.append({"k": "Goals scored–conceded", "v": f"{_short(c.home)} {hf}–{ha} · {_short(c.away)} {af}–{aa}"})
    h2h = _h2h_line(c, home)
    if h2h:
        out.append({"k": "Head-to-head", "v": h2h})
    r = info.get("ratings")
    if r:
        hr, ar = r
        out.append({"k": "Team ratings (attack / defence)",
                    "v": f"{_short(c.home)} {math.exp(hr.attack):.2f} / {math.exp(hr.defence):.2f} · "
                         f"{_short(c.away)} {math.exp(ar.attack):.2f} / {math.exp(ar.defence):.2f}"})
    model: GoalModel | None = info.get("model")
    if model is not None:
        out.append({"k": "Expected goals", "v": f"{_short(c.home)} {model.lam_home:.1f} · {_short(c.away)} {model.lam_away:.1f}"})
        if model.rho:
            plain = replace(model, rho=0.0)
            p1, p0 = football_outcome_prob(c, model), football_outcome_prob(c, plain)
            if p1 is not None and p0 is not None and abs(p1 - p0) >= 0.005:
                out.append({"k": "Low-score correction", "v": f"{(p1 - p0) * 100:+.0f} pts on this pick"})
    if calib:
        out.append({"k": "Calibration", "v": f"Fitted {_fmt_day(calib.get('fitted'))} · {calib.get('matches', 0):,} matches"})
    return out


def guard(c: Candidate) -> str:
    gap = abs((c.model_prob or 0) - (c.market_prob or 0)) * 100
    parts = [f"Price check passed: model and bookmaker are {gap:.0f} points apart, within the trusted range."]
    if c.odds > 2.0:
        want, got = _pct_pair(publish_edge(c.odds), c.edge)
        parts.append(f"Long odds: needs {want} edge, has {got}. Passed.")
    return " ".join(parts)


def pick_row(c: Candidate, info: dict | None, calib: dict | None, cfg: EdgeConfig) -> dict:
    conf = confidence(c, info)
    return {**pick_to_dict(c), "winProb": c.win_prob, "confidence": conf,
            "confidenceLabel": CONFIDENCE_LABELS[conf], "factors": factors(c, info, calib, cfg), "guard": guard(c)}


def candidate_to_dict(c: Candidate) -> dict:
    d = asdict(c)
    d.pop("mot_home", None)
    d.pop("mot_away", None)
    return d


_CAND_FIELDS = {f.name for f in fields(Candidate)}


def candidate_from_dict(d: dict) -> Candidate:
    return Candidate(**{k: v for k, v in d.items() if k in _CAND_FIELDS})


# ------------------------------------------------------------------------------------------- state


@dataclass
class ScanState:
    running: bool = False
    started_ms: int | None = None
    finished_ms: int | None = None
    stage: int = 0
    details: list[str] = field(default_factory=lambda: [""] * len(STAGES))
    progress: tuple[int, int] | None = None
    log: list[str] = field(default_factory=list)
    error: str | None = None
    cancelled: bool = False
    next_ms: int | None = None
    interval_min: int = 0
    cancel: threading.Event = field(default_factory=threading.Event)

    def to_dict(self) -> dict:
        return {"running": self.running, "startedMs": self.started_ms, "finishedMs": self.finished_ms,
                "stage": self.stage, "stages": [{"label": s, "detail": self.details[i]} for i, s in enumerate(STAGES)],
                "progress": list(self.progress) if self.progress else None, "log": self.log[-40:],
                "error": self.error, "cancelled": self.cancelled, "nextMs": self.next_ms,
                "intervalMin": self.interval_min}


STATE = ScanState()
_LOCK = threading.Lock()
_SNAPSHOT: dict | None = None


def _say(msg: str) -> None:
    STATE.log.append(f"{datetime.now().strftime('%H:%M:%S')} {msg}")


def _check_cancel() -> None:
    if STATE.cancel.is_set():
        raise Cancelled()


def latest() -> dict | None:
    """The last finished scan (from memory, else from disk)."""
    global _SNAPSHOT
    if db.hosted():
        if _SNAPSHOT is None:
            _STORED_MS[0] = 0
        if _SNAPSHOT is None or _stale_in_memory():
            try:
                newer = store.read_newer(snapshot_path(), _STORED_MS[0])
            except Exception:  # noqa: BLE001 - a database blip: the copy in memory is still the last scan
                if _SNAPSHOT is None:
                    raise
                newer = None
            _LOADED_AT[0] = time.time()
            if newer is not None:
                try:
                    _SNAPSHOT, _STORED_MS[0] = json.loads(newer[0]), newer[1]
                except ValueError:
                    pass
        return _SNAPSHOT
    if _SNAPSHOT is None:
        try:
            _SNAPSHOT = json.loads(store.read_text(snapshot_path()))
        except (ValueError, OSError):
            _SNAPSHOT = None
    return _SNAPSHOT


# Hosted, each function instance keeps its own copy while a cron call on another instance writes a new scan,
# so ask at most every RELOAD_S seconds whether there is a newer one, and download it only then. Locally the in-memory copy is always current.
RELOAD_S = 30
_LOADED_AT = [0.0]
_STORED_MS = [0]  # when the stored copy held in memory was written


def not_started(rows: list[dict]) -> list[dict]:
    """The picks still open for betting. Scans can be hours apart, so a match may kick off while its pick is
    still in the last one."""
    now = datetime.now(tz=timezone.utc)
    return [r for r in rows if not r.get("startTime") or datetime.fromisoformat(r["startTime"]) > now]


def _stale_in_memory() -> bool:
    return db.hosted() and time.time() - _LOADED_AT[0] > RELOAD_S


def _save(snap: dict) -> None:
    global _SNAPSHOT
    _SNAPSHOT = snap
    try:
        _STORED_MS[0] = store.write_text(snapshot_path(), json.dumps(snap))
        _LOADED_AT[0] = time.time()
    except Exception:  # noqa: BLE001 - the in-memory copy still serves this instance
        pass


ACCA_MIN_EDGE = 0.02


def acca_ok(c: Candidate) -> bool:
    """May this pick go on an accumulator? Smaller edges than the feed are fine (several legs average out),
    but every caution rule still applies."""
    if c.edge is None or c.model_prob is None or anomaly(c) or c.market_id in WEAK_MARKETS:
        return False
    need = min_edge_for_odds(ACCA_MIN_EDGE, c.odds)
    if is_outer_total(c):
        need += OUTER_TOTALS_EXTRA_EDGE
    return c.edge >= need


def pool() -> list[tuple[Candidate, int]]:
    """Accumulator-eligible picks from the last scan (several per match) with their confidence."""
    snap = latest()
    return [(candidate_from_dict(d["c"]), d["confidence"]) for d in (snap or {}).get("pool", []) if "c" in d]


def accumulators(target: float = 3.0, count: int = 1, min_confidence: int = 3, today_only: bool = False,
                 top5_only: bool = False, max_legs: int = 8, now_ms: int | None = None) -> dict:
    """Cut accumulators from the last scan's pool. count=1 is one ticket; more makes separate tickets that
    share no match."""
    import random

    from .tickets import generate, off_target

    now_ms = now_ms or int(time.time() * 1000)
    end_today = int(datetime.now().astimezone().replace(hour=23, minute=59, second=59).timestamp() * 1000)
    top5 = ("england premier league", "spain laliga", "italy serie a", "germany bundesliga", "france ligue 1")
    entries = pool()
    conf_of = {id(c): k for c, k in entries}
    picks = [c for c, conf in entries if conf >= min_confidence and c.start_ms > now_ms
             and (not today_only or c.start_ms <= end_today)
             and (not top5_only or any(t in f"{c.category} {c.tournament}".lower() for t in top5))]
    best = one_per_event(picks, "rollover", random.Random(0))  # per match, the pick most likely to win
    legs_cap = max(2, min(max_legs, len(best)))
    spec = OddsSpec(total_odds=target, tolerance=0.10, min_legs=1, max_legs=legs_cap, hours_ahead=None)
    score = lambda c: math.log(max(c.win_prob, 1e-9)) + 2.0 * (c.edge or 0)  # noqa: E731
    groups = generate(best, spec, count, max_uses=1, score_fn=score) if best else []
    tickets = []
    for i, g in enumerate(groups, 1):
        total = math.prod(c.odds for c in g)
        pm = math.prod(c.win_prob for c in g)
        pb = math.prod(c.market_prob or (1 / c.odds) for c in g)
        tickets.append({"number": i, "legs": len(g), "totalOdds": round(total, 2), "targetOdds": target,
                        "offTarget": off_target(g, spec), "modelWinProb": pm, "bookWinProb": pb,
                        "expectedReturn": pm * total - 1, "avgEdge": sum(c.edge for c in g) / len(g),
                        "selections": [{**pick_to_dict(c), "winProb": c.win_prob, "confidence": conf_of.get(id(c))}
                                       for c in g],
                        "booking": None, "region": "ng", "sport": SPORT})
    warnings = []
    if not best:
        warnings.append("No picks match these filters in the last scan. Loosen the confidence or date filters, "
                        "or run a new scan.")
    elif len(groups) < count:
        warnings.append(f"Only {len(groups)} of {count} tickets could be built from {len(best)} matches without "
                        f"repeating a match.")
    if tickets and tickets[0]["offTarget"]:
        warnings.append(f"Closest to {target:g}x the pool allows is {tickets[0]['totalOdds']:g}x.")
    snap = latest() or {}
    return {"tickets": tickets, "poolSize": len(best), "warnings": warnings, "scanMs": snap.get("finishedMs"),
            "targetOdds": target}


# -------------------------------------------------------------------------------------------- scan


def scan_spec(hours: float) -> OddsSpec:
    """What the published scan looks at. SCAN_TIER decides the leagues; everything else is fixed, because
    the feed's standards are not a per-scan choice."""
    leagues = resolve_leagues(None, SCAN_TIER)
    return OddsSpec(min_odds=MIN_ODDS, max_odds=MAX_ODDS, hours_ahead=hours,
                    leagues=tuple(leagues) if leagues else None,
                    excludes=tuple(resolve_excludes("default") or ()), strategy="edge")


def scan_scope() -> str:
    leagues = resolve_leagues(None, SCAN_TIER)
    return "every league" if leagues is None else f"{len(leagues)} top leagues"


def run_scan(client: SportyBetClient | None = None, stats: StatsClient | None = None,
             cache_dir: Path | None = CACHE_DIR, record: bool = True) -> dict:
    """One full scan. Updates STATE as it goes; returns (and saves) the new snapshot."""
    client = client or SportyBetClient(region="ng")
    stats = stats or StatsClient(cache_dir=cache_dir)
    started = int(time.time() * 1000)

    # 1. fixtures (SportyBet's list carries the odds, so stage 2 is counting what came back)
    STATE.stage = 0
    hours = scan_window()
    spec = scan_spec(hours)
    _say(f"reading fixtures for the next {hours:.0f} hours ({scan_scope()})")
    events: list[dict] = []
    for ev in client.iter_upcoming_events(SPORT, MARKETS, max_pages=MAX_PAGES):
        events.append(ev)
        if len(events) % 100 == 0:
            STATE.details[0] = f"{len(events)} matches read…"
            _check_cancel()
    cands = extract_candidates(events, spec)
    fixtures = {c.event_id for c in cands}
    leagues = {c.league_label for c in cands}
    STATE.details[0] = f"{len(fixtures)} matches · {len(leagues)} leagues"
    _say(f"fixtures {len(fixtures)} in window from {len(events)} listed, {len(leagues)} leagues")
    _check_cancel()

    STATE.stage = 1
    STATE.details[1] = f"{len(cands):,} prices"
    _say(f"odds {len(cands):,} prices from SportyBet")

    # 3. rate
    STATE.stage = 2
    calib_ab, calib_markets = calibration_for(cache_dir, "football")
    calib_meta = _calibration_meta(cache_dir)
    cfg = EdgeConfig(calibration=calib_ab, calibration_markets=calib_markets)
    n_rate = min(len(fixtures), MAX_MATCHES)
    STATE.progress = (0, n_rate)
    STATE.details[2] = f"0 / {n_rate}"

    def prog(done: int, total: int) -> None:
        STATE.progress = (done, total)
        STATE.details[2] = f"{done} / {total}"
        _check_cancel()

    info: dict[str, dict] = {}
    rated, summary = rate_candidates(cands, stats, cfg, max_matches=MAX_MATCHES, details=info, progress=prog)
    STATE.progress = (n_rate, n_rate)
    STATE.details[2] = f"{summary['rated']} rated · {summary['unrated']} without enough data"
    _say(f"rated {summary['rated']} matches ({summary['unrated']} without enough data)")
    asked, refused = getattr(stats, "requests", 0), getattr(stats, "refused", 0)
    if asked >= MIN_REQUESTS_TO_JUDGE and refused / asked > MAX_REFUSED:
        # Publishing now would replace a good set of predictions with a mostly empty one.
        raise RuntimeError(f"Sportradar refused {refused} of {asked} requests; keeping the previous predictions")
    if record:
        log_rated(rated, _say)
    _check_cancel()

    # 4. caution rules
    STATE.stage = 3
    # The learned layer gets a look before the rules do. In shadow it only writes down what it would have
    # done; live, the one half that passed its walk-forward can lower an edge and nothing else. Either
    # way the rules below are the ones that decide, and they are unchanged.
    advisor = _advisor(cache_dir)
    shadow: list[dict] = []
    if advisor is not None:
        for c in rated:
            if c.edge is None or c.edge < MIN_EDGE or c.model_prob is None:
                continue
            a = advisor.advise(c)
            if a.known:
                shadow.append({"eventId": c.event_id, "marketId": c.market_id, "outcomeId": c.outcome_id,
                               "specifier": c.specifier, "edge": c.edge, "score": a.score,
                               "trust": a.trust, "wouldHold": a.would_hold})
        rated = [replace(c, edge=advisor.adjusted_edge(c)) if c.edge is not None else c for c in rated]

    value = [c for c in rated if c.edge is not None and c.edge >= MIN_EDGE and c.model_prob is not None]
    distrusted = distrusted_matches(rated)
    held_by_event: dict[str, list[tuple[Candidate, str]]] = {}
    clean: list[Candidate] = []
    for c in value:
        why = distrusted.get(c.event_id) or held_reason(c, confidence(c, info.get(c.event_id)))
        if why:
            held_by_event.setdefault(c.event_id, []).append((c, why))
        else:
            clean.append(c)
    STATE.details[3] = f"{sum(len(v) for v in held_by_event.values())} picks failed a rule"
    for c, why in [hw for v in held_by_event.values() for hw in v][:6]:
        _say(f"held {c.home} v {c.away} · {c.outcome_desc} · {why.split(':')[0].lower()}")
    _check_cancel()

    # 5. choose: best clean pick per match by edge
    STATE.stage = 4
    import random

    best = one_per_event(clean, "edge", random.Random(0))
    published = sorted((pick_row(c, info.get(c.event_id), calib_meta, cfg) for c in best),
                       key=lambda r: -(r["edge"] or 0))
    published_events = {r["eventId"] for r in published}
    held = []
    for eid, items in held_by_event.items():
        if eid in published_events:
            continue
        c, why = max(items, key=lambda t: t[0].edge)
        held.append({**pick_to_dict(c), "winProb": c.win_prob, "reason": why, "confidence": confidence(c, info.get(eid))})
    held.sort(key=lambda r: -(r["edge"] or 0))
    STATE.details[4] = f"{len(published)} published · {len(held)} held back"
    _say(f"published {len(published)}, held back {len(held)}")

    from . import prices as prices_mod

    price_map = {prices_mod.key(c.event_id, c.market_id, c.specifier, c.outcome_id): c.odds for c in cands}
    # Stored next to the price so closing line value can be measured with the margin taken out later.
    # Only where the book actually gave a margin-free number: the 1/odds fallback would record a
    # perfectly flat zero edge, which looks like a measurement and is not one.
    novig_map = {prices_mod.key(c.event_id, c.market_id, c.specifier, c.outcome_id): devig
                 for c in cands if (devig := devigged_probability(c)) is not None}
    starts = {c.event_id: c.start_ms for c in cands}
    paused = _publishing_paused()
    if record:
        from . import history

        try:
            history.record_feed(([] if paused else [{**r, "status": "published"} for r in published])
                                + [{**r, "status": "held"} for r in held])
            prices_mod.record_prices(price_map, starts, novig_map=novig_map)
        except Exception as exc:  # noqa: BLE001 - never lose a scan to a logging problem
            _say(f"couldn't record the feed ({exc!r})")

    snap = {
        "startedMs": started,
        "finishedMs": int(time.time() * 1000),
        "hoursAhead": hours,
        "listed": len(events),
        "fixtures": len(fixtures),
        "leagues": sorted(leagues),
        "prices": len(cands),
        "rated": summary["rated"],
        "unrated": summary["unrated"],
        "published": published,
        "held": held,
        "pool": [{"c": candidate_to_dict(c), "confidence": confidence(c, info.get(c.event_id))}
                 for c in rated if acca_ok(c)],
        "calibration": calib_meta,
        # What the learned layer made of this scan. Kept whether or not it is live, so its calls settle
        # alongside everything else and the next walk-forward has them.
        "learned": {"live": bool(advisor and advisor.live_net), "picks": shadow,
                    "wouldHold": sum(1 for s in shadow if s["wouldHold"])},
        "priceMap": price_map,
        "fixtureList": _fixture_list(cands, rated),
    }
    previous = latest()
    _save(snap)
    if record:
        try:
            prices_mod.log_scan(snap, notes=_scan_notes(snap))
            from . import alerts

            alerts.for_everyone(alerts.after_scan, snap, previous)
        except Exception as exc:  # noqa: BLE001
            _say(f"couldn't log the scan or alerts ({exc!r})")
    return snap


def _scan_notes(snap: dict) -> str:
    notes = []
    if _publishing_paused():
        notes.append("publishing paused: held picks only")
    if snap.get("unrated"):
        notes.append(f"{snap['unrated']} matches without enough data")
    return "; ".join(notes)


def _publishing_paused() -> bool:
    try:
        from . import account

        return bool(account.get_settings().get("publishingPaused"))
    except Exception:  # noqa: BLE001
        return False


def _fixture_list(cands: list[Candidate], rated: list[Candidate]) -> list[dict]:
    """Every fixture in the scan, with the model's home/draw/away chance when it was rated (for team pages)."""
    out: dict[str, dict] = {}
    for c in cands:
        if c.event_id not in out:
            out[c.event_id] = {"eventId": c.event_id, "home": c.home, "away": c.away, "homeId": c.home_id,
                               "awayId": c.away_id, "startMs": c.start_ms, "league": c.league_label,
                               "country": c.category, "tournament": c.tournament, "model": None}
    for c in rated:
        if c.market_id == "1" and c.model_prob is not None:
            m = out[c.event_id].setdefault("model", None) or {}
            m[{"1": "home", "2": "draw", "3": "away"}.get(c.outcome_id, c.outcome_id)] = c.model_prob
            out[c.event_id]["model"] = m
    return sorted(out.values(), key=lambda f: f["startMs"])


def start(client_factory: Callable[[], SportyBetClient] | None = None, wait: bool = False) -> bool:
    """Run a scan in the background (or, with wait=True or when hosted, before returning) unless one is
    running. Returns False if one already was."""
    with _LOCK:
        if STATE.running:
            return False
        STATE.running, STATE.cancelled, STATE.error = True, False, None
        STATE.started_ms, STATE.finished_ms = int(time.time() * 1000), None
        STATE.stage, STATE.progress, STATE.log = 0, None, []
        STATE.details = [""] * len(STAGES)
        STATE.cancel.clear()

    def work() -> None:
        try:
            run_scan(client_factory() if client_factory else None)
        except Cancelled:
            STATE.cancelled = True
            _say("scan cancelled; the previous predictions stay up")
        except Exception as exc:  # noqa: BLE001 - surfaced to the page
            STATE.error = f"{type(exc).__name__}: {exc}"
            _say(f"scan failed: {STATE.error}")
            try:
                from . import prices as prices_mod

                prices_mod.log_scan({"startedMs": STATE.started_ms, "finishedMs": int(time.time() * 1000)},
                                    error=STATE.error)
            except Exception:  # noqa: BLE001
                pass
        finally:
            STATE.running = False
            STATE.finished_ms = int(time.time() * 1000)

    if wait or db.hosted():  # hosted: a serverless function stops once it answers, so scan inside the request
        work()
    else:
        threading.Thread(target=work, name="booker-scan", daemon=True).start()
    return True


def next_hosted_scan_ms(now_ms: int | None = None) -> int:
    """When the hosted schedule next runs."""
    now = datetime.fromtimestamp((now_ms or time.time() * 1000) / 1000, HOSTED_SCAN_TZ)
    runs = [(now + timedelta(days=d)).replace(hour=h, minute=0, second=0, microsecond=0)
            for d in (0, 1) for h in HOSTED_SCAN_HOURS]
    return int(next(r for r in runs if r > now).timestamp() * 1000)


def schedule_text() -> str | None:
    """How often the scan runs, for the pages to say. None when it only runs by hand."""
    if db.hosted():
        *first, last = [f"{h % 12 or 12}{'am' if h < 12 else 'pm'}" for h in HOSTED_SCAN_HOURS]
        return f"at {', '.join(first)} and {last} (Lagos time)"
    return f"every {STATE.interval_min} minutes" if STATE.interval_min else None


def cancel() -> bool:
    if not STATE.running:
        return False
    STATE.cancel.set()
    return True


def scheduler(interval_min: int = DEFAULT_INTERVAL_MIN) -> None:
    """Scan every `interval_min` minutes, starting now if the last scan is older than that. Runs forever."""
    STATE.interval_min = interval_min
    every_ms = interval_min * 60_000
    while True:
        snap = latest()
        last = (snap or {}).get("finishedMs") or 0
        now = int(time.time() * 1000)
        if now - last >= every_ms and not STATE.running:
            start()
            while STATE.running:
                time.sleep(2)
            last = int(time.time() * 1000)
        STATE.next_ms = last + every_ms
        time.sleep(max(5.0, min(60.0, (STATE.next_ms - int(time.time() * 1000)) / 1000)))
