"""Slip-building pipeline with no printing: shared by the CLI (`booker.cli`) and the web UI (`booker.web`).

Every step returns data. Progress messages go to an optional `log` callback, and warnings / notes are
collected on the result so each front end can show them its own way.
"""

from __future__ import annotations

import argparse
import math
import random
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from typing import Any, Callable

from . import risk
from .client import Booking, Selection, SportyBetClient
from .edge import (EdgeConfig, calibration_staleness, drop_anomalies, filter_long_odds, calibration_for, model_group,
                   rate_candidates)
from .selector import (
    Candidate,
    OddsSpec,
    build_slip,
    event_in_window,
    event_league,
    extract_candidates,
    league_matches,
    one_per_event,
    total_odds,
)
from .sports import resolve_excludes, resolve_leagues, resolve_markets, resolve_sport
from .stats import StatsClient

# Real football only. eSoccer/futsal share the Poisson pricer but are too noisy for stats-first defaults.
STATS_FIRST_SPORTS = {"sr:sport:1"}
# --leg 1.20 keeps picks at that price, not 1.80s: allow this much room above the asked price.
LEG_HEADROOM = 0.20
MAX_AUTO_LEGS = 16
CACHE_DIR = Path(".booker_cache")

Log = Callable[[str], None]


def _noop(_msg: str) -> None:
    pass


# --------------------------------------------------------------------------- argument resolution


def configure_pick_mode(args: argparse.Namespace, sport_id: str) -> bool:
    """Apply football stats-first defaults. Returns whether the edge model will run.

    Football is no longer an odds-range filler: unless the user explicitly asks for
    `--strategy safest` or `random`, every pick must be rated and clear edge / probability gates.
    Other sports keep the old safest-by-price default.
    """
    stats_first = sport_id in STATS_FIRST_SPORTS and args.strategy not in ("safest", "random")
    # Football defaults to "rollover" below. Without remembering that the default was ours and not the
    # caller's, a chosen risk appetite could never reach the ranking.
    if getattr(args, "strategy_explicit", None) is None:
        args.strategy_explicit = args.strategy is not None
    if stats_first:
        if args.strategy is None:
            args.strategy = "rollover"
        if args.min_edge is None:
            args.min_edge = PUBLISHED_MIN_EDGE
        if args.min_prob is None:
            args.min_prob = 0.55
        if args.min_book_prob is None:
            args.min_book_prob = 0.50
        if args.exclude is None:
            args.exclude = "default"
        if args.tier is None and not args.league:
            args.tier = "top"
        if args.parlay is None and args.total_odds is None:
            args.parlay = 3.0
    elif args.strategy is None:
        args.strategy = "safest"

    use_edge = bool(args.edge or args.min_edge is not None or args.strategy in ("edge", "rollover"))
    if use_edge and args.strategy == "safest":
        args.strategy = "edge"
    return use_edge


def stats_first_markets(market_ids: list[str], sport_id: str, markets_arg: str | None, use_edge: bool) -> list[str]:
    """Drop BTTS unless the user asked for it: the football backtest prices GG/NG worse than the base rate."""
    if markets_arg is None and use_edge and sport_id in STATS_FIRST_SPORTS:
        return [m for m in market_ids if m != "29"]
    return market_ids


# Football backtest (Dec 2026, 267 matches): the model priced Over 1.5 and Under 4.5 worse than the base rate
# and Under 3.5 no better, while O/U 2.5 beat it. On those outer lines the model's "edge" is mostly noise, so
# by default they must clear the edge bar by this much more. Passing --markets explicitly turns this off.
OUTER_TOTALS_EXTRA_EDGE = 0.03


def is_outer_total(c: Any) -> bool:
    """Over/Under pick on a line the model doesn't beat the base rate on: Over <= 2, or Under >= 3.5."""
    if c.market_id != "18":
        return False
    from .history import _line

    line = _line(c.specifier, c.outcome_desc)
    if line is None:
        return False
    pick = (c.outcome_desc or "").strip().lower()
    if pick.startswith("over"):
        return line <= 2.0
    if pick.startswith("under"):
        return line >= 3.5
    return False


def log_rated(cands: list, log: Callable[[str], None]) -> None:
    """Record every rated pick in the prediction log. Never lets a logging failure stop a slip being built."""
    from . import history

    try:
        n = history.log_predictions(cands)
    except Exception as exc:  # noqa: BLE001 - sqlite3 or Postgres errors alike
        log(f"Couldn't update the prediction log ({exc}); the slip is unaffected")
        return
    if n:
        log(f"Logged {n} new prediction(s) for grading the model")


def filter_outer_totals(cands: list, args: argparse.Namespace, sport_id: str, log: Callable[[str], None]) -> list:
    """Default football markets only: outer-line totals need OUTER_TOTALS_EXTRA_EDGE above --min-edge."""
    if args.markets is not None or args.min_edge is None or sport_id not in STATS_FIRST_SPORTS:
        return cands
    bar = args.min_edge + OUTER_TOTALS_EXTRA_EDGE
    kept = [c for c in cands if not is_outer_total(c) or (c.edge is not None and c.edge >= bar)]
    if len(kept) < len(cands):
        log(f"Dropped {len(cands) - len(kept)} outer-line totals (Over 1.5/2, Under 3.5+) below {bar:+.0%} edge: "
            f"the backtest rates the model weak on those lines")
    return kept


def auto_legs(min_odds: float, max_odds: float, total: float, tolerance: float) -> str:
    """Leg range that can actually hit `total` given the per-pick odds band."""
    lo_band = total * (1 - tolerance)
    hi_band = total * (1 + tolerance)
    n_min = max(1, math.ceil(math.log(lo_band) / math.log(max_odds)))
    n_max = max(n_min, math.floor(math.log(hi_band) / math.log(min_odds)))
    n_max = min(MAX_AUTO_LEGS, n_max)
    avg = math.exp(0.5 * (math.log(min_odds) + math.log(max_odds)))
    need = max(n_min, min(n_max, math.ceil(math.log(total) / math.log(avg))))
    lo = max(n_min, need - 2)
    hi = min(n_max, max(need + 1, lo))
    if lo > hi:
        lo, hi = n_min, max(n_min, n_max)
    return f"{lo}-{hi}"


def apply_odds_shortcuts(args: argparse.Namespace) -> None:
    """Fill min/max/total/legs from `--leg` and `--parlay` so the long flags are optional."""
    if args.parlay is not None and args.total_odds is not None and args.parlay != args.total_odds:
        raise ValueError("pass --parlay or --total-odds, not both")
    if args.parlay is not None:
        args.total_odds = args.parlay

    if args.leg is not None:
        if args.leg <= 1.0:
            raise ValueError("--leg must be > 1.0")
        if args.min_odds is None:
            args.min_odds = args.leg
        if args.max_odds is None:
            args.max_odds = max(args.min_odds + 0.01, args.leg * (1 + LEG_HEADROOM))

    if args.min_odds is None:
        args.min_odds = 1.20
    if args.max_odds is None:
        args.max_odds = 2.00

    if args.legs is None:
        if args.total_odds is not None:
            args.legs = auto_legs(args.min_odds, args.max_odds, args.total_odds, args.tolerance)
        else:
            args.legs = "1-8"


def parse_legs(value: str) -> tuple[int, int]:
    """'5' -> (5, 5); '3-6' -> (3, 6)."""
    if "-" in value:
        lo, hi = value.split("-", 1)
        return int(lo), int(hi)
    n = int(value)
    return n, n


def parse_time_range(spec: str) -> tuple[time, time]:
    """'12:00-23:59' -> (time(12, 0), time(23, 59)); '18:00' alone means from 18:00 to end of day.

    An end at or before the start (e.g. '23:00-02:00') runs past midnight into the next day.
    """
    lo, _, hi = spec.partition("-")
    start = time.fromisoformat(lo.strip())
    end = time.fromisoformat(hi.strip()) if hi.strip() else time(23, 59, 59)
    if end == start:
        raise ValueError(f"--time range {spec!r} is empty; give an end time after the start")
    return start, end


def day_window_ms(day: date, time_range: str | None = None) -> tuple[int, int]:
    """[start, end) of `day` in local time as epoch ms; `time_range` ('HH:MM-HH:MM') narrows it."""
    if time_range:
        t0, t1 = parse_time_range(time_range)
        end_day = day + timedelta(days=1) if t1 < t0 else day
        start = datetime.combine(day, t0).astimezone()
        end = datetime.combine(end_day, t1).astimezone() + timedelta(seconds=1)
    else:
        start = datetime.combine(day, datetime.min.time()).astimezone()
        end = datetime.combine(day + timedelta(days=1), datetime.min.time()).astimezone()
    return int(start.timestamp() * 1000), int(end.timestamp() * 1000)


def pick_day(args: argparse.Namespace) -> date | None:
    """The first local calendar day the user asked for, or None for a rolling --hours window.

    A kick-off clock (--time) no longer implies "today": it narrows whatever window is chosen, including a
    rolling one, so the two settings can't contradict each other.
    """
    if args.date:
        return date.fromisoformat(args.date)
    if getattr(args, "tomorrow", False):
        return date.today() + timedelta(days=1)
    if getattr(args, "today", False):
        return date.today()
    return None


def pick_last_day(args: argparse.Namespace, first: date | None) -> date | None:
    """The last day of a --date .. --date-to range; the same day for a single-day window."""
    to = getattr(args, "date_to", None)
    if not to or first is None:
        return first
    last = date.fromisoformat(to)
    return last if last >= first else first


def window_for(args: argparse.Namespace) -> tuple[date | None, date | None, tuple[int, int] | None]:
    """(first day, last day, [start, end) in epoch ms) for the chosen days, or Nones for a rolling window."""
    first = pick_day(args)
    if first is None:
        return None, None, None
    last = pick_last_day(args, first)
    start, _ = day_window_ms(first)
    _, end = day_window_ms(last or first)
    return first, last, (start, end)


def fmt_time(ms: int) -> str:
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc).astimezone().strftime("%a %d %b %H:%M")


PUBLISHED_MIN_EDGE = 0.05  # scanner.MIN_EDGE: builders start from the same bar as the public feed

# What was given up to find a slip at all, in the order it is given up.
RELAXED_NOTE = {
    1: "the minimum edge and win-chance bars were set aside.",
    2: "the edge and win-chance bars were set aside, and picks the model couldn't rate were allowed in.",
}


def rules_note(c: Candidate) -> str | None:
    """Why this leg wouldn't be published on the feed, or None. Builders let people go outside the rules, but
    the leg should say so."""
    if c.edge is None or c.model_prob is None:
        return "Not rated by the model: there isn't enough data on these teams"
    from .scanner import MIN_EDGE, held_reason  # late import: scanner imports this module

    if c.edge < MIN_EDGE:
        return f"Edge {c.edge * 100:+.1f}% is below the {MIN_EDGE:+.0%} booker publishes"
    why = held_reason(c)
    return why.replace("Weak market: ", "") if why else None


def pick_to_dict(c: Candidate) -> dict:
    return {
        "eventId": c.event_id,
        "fixture": c.fixture,
        "tournament": c.tournament,
        "country": c.category,
        "league": c.league_label,
        "startTime": datetime.fromtimestamp(c.start_ms / 1000, tz=timezone.utc).isoformat(),
        "marketId": c.market_id,
        "market": c.market_label,
        "specifier": c.specifier,
        "outcomeId": c.outcome_id,
        "pick": c.outcome_desc,
        "odds": c.odds,
        "bookProb": c.market_prob,
        "modelProb": c.model_prob,
        "edge": c.edge,
        "winProb": c.win_prob if c.blended_prob is not None else None,
        "rulesNote": rules_note(c),
        "formHome": c.form_home or None,
        "formAway": c.form_away or None,
        "sportId": c.sport_id or None,
        "homeId": c.home_id or None,  # sr:competitor ids, used to settle the pick later
        "awayId": c.away_id or None,
    }


def booking_to_dict(booking: Booking) -> dict:
    return {
        "shareCode": booking.share_code,
        "shareUrl": booking.share_url,
        "deadline": datetime.fromtimestamp(booking.deadline_ms / 1000, tz=timezone.utc).isoformat()
        if booking.deadline_ms else None,
        "unavailable": len((booking.raw or {}).get("unavailableOutcomes") or []),
        "raw": booking.raw,
    }


# --------------------------------------------------------------------------- pipeline


@dataclass
class Plan:
    """Resolved settings for one run, derived from CLI-style args."""

    args: argparse.Namespace
    sport_id: str
    use_edge: bool
    spec: OddsSpec
    day: date | None
    window: tuple[int, int] | None
    market_ids: list[str]
    last_day: date | None = None  # set for a --date .. --date-to range

    def when_text(self) -> str:
        if self.day is None:
            return f"next {self.args.hours:g}h"
        if self.last_day and self.last_day != self.day:
            return f"{self.day.isoformat()} to {self.last_day.isoformat()}"
        return f"on {self.day.isoformat()}"

    def describe(self) -> str:
        a, spec = self.args, self.spec
        return (
            f"Scanning {a.sport} ({self.sport_id}) on sportybet.com/{a.region} | markets {','.join(self.market_ids)} "
            f"| odds {spec.min_odds:.2f}-{spec.max_odds:.2f}"
            + (f" | target {spec.total_odds:.2f} +/-{spec.tolerance:.0%}" if spec.total_odds else "")
            + (f" | kick-offs {self.when_text()}" if self.window and self.day else "")
            + (f" | between {a.time}" if a.time else "")
            + (f" | leagues: {a.league or ''}{' tier=' + a.tier if a.tier else ''}" if (a.league or a.tier) else "")
            + (f" | exclude: {a.exclude}" if a.exclude else "")
            + (f" | book prob >= {a.min_book_prob:.0%}" if a.min_book_prob is not None else "")
            + (f" | min edge {a.min_edge:+.0%}" if a.min_edge is not None else "")
            + (f" | min model prob {a.min_prob:.0%}" if a.min_prob is not None else "")
        )


def plan(args: argparse.Namespace) -> Plan:
    """Resolve sport, defaults and odds shortcuts into an OddsSpec. Mutates `args` with the filled-in defaults."""
    sport_id = resolve_sport(args.sport)
    # The risk appetite fills blanks first, so the stats-first defaults below only apply where it left gaps.
    risk.apply(args, rated_sport=sport_id in STATS_FIRST_SPORTS)
    use_edge = configure_pick_mode(args, sport_id)
    apply_odds_shortcuts(args)

    day, last_day, window = window_for(args)
    clock = parse_time_range(args.time) if args.time else None

    min_legs, max_legs = parse_legs(args.legs)
    leagues = resolve_leagues(args.league, args.tier)
    excludes = resolve_excludes(args.exclude)
    spec = OddsSpec(
        min_odds=args.min_odds,
        max_odds=args.max_odds,
        total_odds=args.total_odds,
        tolerance=args.tolerance,
        min_legs=min_legs,
        max_legs=max_legs,
        outcome_filter=args.outcome,
        hours_ahead=None if args.hours <= 0 else args.hours,
        window_ms=window,
        clock=clock,
        leagues=tuple(leagues) if leagues else None,
        include_srl=args.include_srl,
        excludes=tuple(excludes) if excludes else None,
        min_book_prob=args.min_book_prob,
        strategy=args.strategy,
    )
    spec.validate()
    if args.min_prob is not None and not (0 <= args.min_prob < 1):
        raise ValueError("--min-prob must be between 0 and 1")

    market_ids = stats_first_markets(resolve_markets(args.markets, sport_id), sport_id, args.markets, use_edge)
    return Plan(args, sport_id, use_edge, spec, day, window, market_ids, last_day)


def list_leagues(p: Plan, client: SportyBetClient) -> list[dict]:
    """Leagues with events in the plan's time window, busiest first."""
    now_ms = int(datetime.now(tz=timezone.utc).timestamp() * 1000)
    counts: dict[tuple[str, str], int] = {}
    for ev in client.iter_upcoming_events(p.sport_id, p.market_ids[:1], max_pages=p.args.max_pages):
        if event_in_window(ev, p.spec, now_ms):
            key = event_league(ev)
            if league_matches(*key, p.spec.leagues, p.spec.include_srl):
                counts[key] = counts.get(key, 0) + 1
    return [
        {"country": cat, "tournament": tour, "events": n}
        for (cat, tour), n in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))
    ]


@dataclass
class SlipResult:
    plan: Plan
    events_scanned: int
    candidates: int
    pool: list[Candidate]
    picks: list[Candidate]
    off_target: bool
    model_summary: dict | None = None
    calibration: tuple[float, float] | None = None
    notes: list[str] = field(default_factory=list)  # informational, shown on stderr by the CLI
    warnings: list[str] = field(default_factory=list)  # things the user should act on
    relaxed: int = 0  # 0 = your settings were met in full; 1 and 2 = what had to be given up (RELAXED_NOTE)

    @property
    def total(self) -> float:
        return total_odds(self.picks) if self.picks else 0.0

    @property
    def model_win_prob(self) -> float | None:
        return math.prod(c.win_prob for c in self.picks) if self.picks else None

    @property
    def book_win_prob(self) -> float | None:
        if not self.picks:
            return None
        return math.prod((c.market_prob if c.market_prob is not None else c.probability) for c in self.picks)

    def to_dict(self) -> dict[str, Any]:
        picks, p_model = self.picks, self.model_win_prob
        return {
            "sport": self.plan.sport_id,
            "region": self.plan.args.region,
            "legs": len(picks),
            "totalOdds": round(self.total, 2) if picks else None,
            "targetOdds": self.plan.spec.total_odds,
            "offTarget": self.off_target,
            "avgEdge": (sum(c.edge for c in picks if c.edge is not None) / len(picks))
            if self.plan.use_edge and picks and all(c.edge is not None for c in picks) else None,
            "modelWinProb": p_model,
            "bookWinProb": self.book_win_prob,
            "expectedReturn": (p_model * self.total - 1) if p_model is not None else None,
            "selections": [pick_to_dict(c) for c in picks],
            "booking": None,
            "relaxed": self.relaxed,
        }


def fetch_events(client: SportyBetClient, sport_id: str, market_ids: list[str], max_pages: int, log: Log) -> list[dict]:
    """All upcoming events, logging a running count so the web loader can show progress."""
    events: list[dict] = []
    for ev in client.iter_upcoming_events(sport_id, market_ids, max_pages=max_pages):
        events.append(ev)
        if len(events) % 100 == 0:
            log(f"Read {len(events)} matches so far...")
    return events


def build(p: Plan, client: SportyBetClient, log: Log = _noop) -> SlipResult:
    """Fetch events, rate them with the stats model when enabled, and assemble the slip."""
    args, spec = p.args, p.spec
    events = fetch_events(client, p.sport_id, p.market_ids, args.max_pages, log)
    cands = extract_candidates(events, spec)
    n_cands = len(cands)
    n_matches = len({c.event_id for c in cands})
    log(f"{len(events)} events scanned, {n_cands} outcomes in range across {n_matches} matches")

    summary = calib = None
    rated, no_ratings = cands, set()
    if p.use_edge and cands:
        cache_dir = None if args.no_cache else CACHE_DIR
        calib, calib_markets = (None, {}) if args.no_calibration else calibration_for(cache_dir, model_group(p.sport_id))
        cfg = EdgeConfig(form_games=args.form_games, model_weight=args.model_weight, calibration=calib, calibration_markets=calib_markets)
        stats = StatsClient(cache_dir=cache_dir)
        if calib:
            log(f"Applying saved calibration (a={calib[0]:.2f}, b={calib[1]:+.2f}) from 'booker backtest --save'")
            stale = calibration_staleness(cache_dir, model_group(p.sport_id))
            if stale:
                log(stale)
        max_matches = None if args.max_matches <= 0 else args.max_matches
        log(f"Pulling form + head-to-head for {min(max_matches or n_matches, n_matches)} fixtures...")
        info: dict[str, dict] = {}
        cands, summary = rate_candidates(cands, stats, cfg, max_matches=max_matches, details=info)
        log(f"Model rated {summary['rated']} fixtures ({summary['unrated']} without enough stats)")
        log_rated(cands, log)
        no_ratings = {eid for eid, d in info.items() if d.get("ratings") is None}
        cands = drop_anomalies(cands, log)
        rated = cands

    rng = random.Random(args.seed)

    def gated(level: int) -> list[Candidate]:
        """The pool at a given level of strictness. 0 is what you asked for; 1 drops the edge and win-chance
        bars; 2 also keeps picks the model couldn't rate. The honesty guards - anomalies, weak markets,
        outer goal lines - are never relaxed, because those exist to stop booker fooling itself."""
        out = rated
        if level < 2 and not args.allow_unrated:
            out = [c for c in out if c.edge is not None]
            if no_ratings:
                out = [c for c in out if c.event_id not in no_ratings]
        if level < 1:
            if args.min_edge is not None:
                out = [c for c in out if c.edge is not None and c.edge >= args.min_edge]
                out = filter_long_odds(out, args.min_edge, log)
            if args.min_prob is not None:
                out = [c for c in out if c.win_prob >= args.min_prob]
        if args.min_edge is not None:
            out = filter_outer_totals(out, args, p.sport_id, log)
        return out

    # A builder that answers "no selection" when the fixtures are right there is useless. Try what was
    # asked for; if nothing survives, say so and show the closest booker can honestly get.
    relaxed = 0
    for level in (0, 1, 2):
        pool = one_per_event(gated(level), spec.strategy, rng)
        if args.prefer_early:
            pool.sort(key=lambda c: c.start_ms)
        picks = build_slip(pool, spec, score_fn=slip_score_fn(p))
        relaxed = level
        if picks:
            break

    result = SlipResult(p, len(events), n_cands, pool, picks, False, summary, calib)
    result.relaxed = relaxed
    if relaxed:
        level = RELAXED_NOTE[relaxed]
        result.warnings.append(
            f"Nothing in this window met your {getattr(args, 'risk', None) or 'chosen'} settings in full, so this is "
            f"the closest "
            f"booker could get: {level} Every leg below says how it falls short of the published rules."
        )

    note = f"{len(pool)} matches left in the pool after filters"
    if spec.total_odds is not None and pool:
        mean_log = sum(math.log(c.odds) for c in pool) / len(pool)
        note += (f"; at ~{math.exp(mean_log):.2f} avg odds you need "
                 f"~{math.ceil(math.log(spec.total_odds) / mean_log)} legs for {spec.total_odds:g}x")
    result.notes.append(note)
    result.notes.extend(_skipped_early_notes(events, pool, picks, p.window, args))

    if picks and spec.total_odds is not None:
        got = result.total
        result.off_target = abs(got / spec.total_odds - 1) > spec.tolerance
        if result.off_target:
            short = got < spec.total_odds
            fix = ("The pool is too small to multiply that high: widen the time window "
                   "(--hours / --today), lower --min-edge, or drop the target."
                   if short and len(pool) <= spec.max_legs else
                   "Widen the odds range, legs, tolerance, or --max-matches.")
            result.warnings.append(f"Closest achievable total was {got:.2f}, outside +/-{spec.tolerance:.0%} of "
                                   f"{spec.total_odds:.2f}. {fix}")

    p_model = result.model_win_prob
    if picks and p_model is not None and p_model < 0.25:
        result.warnings.append("This slip is a long shot, not a safe parlay. "
                               "For slips that actually land, keep the parlay target at 2-3 (not 8-10).")
    return result


# What each risk appetite is actually hunting for, inside the odds band it already set. Gates alone made
# every level pick the same way and only differ in what it rejected; this is the difference between "find me
# the safest thing that qualifies" and "find me the biggest payout worth taking".
RISK_HUNT = {
    "extra_safe": "likeliest",
    "safe": "likeliest",
    "balanced": "value",
    "greed": "payout",
    "gluttony": "payout",
}


# How far a payout appetite leans toward price once expected value is accounted for. Big enough to break
# a tie between equal-edge picks, small enough that a bad price cannot buy its way to the top.
PAYOUT_TILT = 0.25


def risk_score_fn(level: str | None) -> Callable[[Candidate], float] | None:
    """How a risk appetite ranks the picks that cleared its gates, or None to leave the ordering alone."""
    hunt = RISK_HUNT.get((level or "").strip().lower())
    if hunt == "likeliest":  # the safest thing that qualifies, regardless of price
        return lambda c: math.log(max(c.win_prob, 1e-9))
    if hunt == "payout":  # the biggest payout the model still rates as worth taking
        # Expected value first, so a hopeless long shot is still refused, plus a deliberate tilt toward
        # price. Without the tilt this is log(1 + edge), which is booker's own value ordering again, and
        # two picks of equal edge tie however differently they pay.
        return lambda c: (math.log(max(c.win_prob * c.odds, 1e-9))
                          + PAYOUT_TILT * math.log(max(c.odds, 1.01)))
    return None  # balanced keeps booker's own value score


def slip_score_fn(p: Plan) -> Callable[[Candidate], float]:
    """What `build_slip` maximises inside the odds band for this plan's strategy."""
    if p.args.prefer_early:
        return lambda c: -c.start_ms / 3.6e6  # hours, so the ticket generator's reuse penalty still bites
    by_risk = risk_score_fn(getattr(p.args, "risk", None))
    if by_risk is not None and not getattr(p.args, "strategy_explicit", False):
        return by_risk
    if p.spec.strategy == "rollover":
        return lambda c: math.log(max(c.win_prob, 1e-9))
    if by_risk is not None:
        return by_risk
    return lambda c: c.score


def build_tickets(p: Plan, client: SportyBetClient, count: int, max_uses: int = 1, log: Log = _noop) -> dict:
    """Scan once, then cut `count` different tickets from the pool (see booker.tickets).

    Returns the page/CLI payload; `_picks` holds each ticket's Candidates for booking and is not JSON.
    """
    from .tickets import generate
    from .tickets import off_target as is_off

    res = build(p, client, log=log)
    groups = generate(res.pool, p.spec, count, max_uses=max_uses, score_fn=slip_score_fn(p))
    log(f"Generated {len(groups)} ticket(s) from {len(res.pool)} matches")
    tickets = []
    for i, picks in enumerate(groups, 1):
        t = SlipResult(p, res.events_scanned, res.candidates, res.pool, picks, is_off(picks, p.spec)).to_dict()
        t["number"] = i
        tickets.append(t)

    warnings = [w for w in res.warnings if not w.startswith("Closest achievable")]
    if len(groups) < count:
        used = len({c.event_id for g in groups for c in g})
        warnings.append(
            f"Only {len(groups)} of {count} tickets could be built: {len(res.pool)} matches qualified and "
            f"{used} are already on tickets. Allow a match on more tickets (max uses), widen the time "
            f"window or odds range, or lower the legs per ticket."
        )
    missed = [t["number"] for t in tickets if t["offTarget"]]
    if missed and p.spec.total_odds is not None:
        warnings.append(f"Ticket(s) {', '.join(map(str, missed))} missed {p.spec.total_odds:g}x by more than "
                        f"{p.spec.tolerance:.0%}; the pool ran short of matches at the right odds.")
    return {
        "tickets": tickets,
        "_picks": groups,
        "requested": count,
        "maxUses": max_uses,
        "poolSize": len(res.pool),
        "eventsScanned": res.events_scanned,
        "targetOdds": p.spec.total_odds,
        "useEdge": p.use_edge,
        "region": p.args.region,
        "notes": res.notes,
        "warnings": warnings,
    }


def book(client: SportyBetClient, selections: list[Selection]) -> dict:
    """Create a SportyBet booking code for these selections. No login, no stake."""
    return booking_to_dict(client.book(selections))


def _skipped_early_notes(events, pool, picks, window, args) -> list[str]:
    """If the window starts at 1am but the slip is all 8pm games, say why the early slate was dropped."""
    if not window:
        return []
    out: list[str] = []
    earliest, horizon = window
    early_cut = earliest + 4 * 3600 * 1000
    now_ms = int(datetime.now(tz=timezone.utc).timestamp() * 1000)
    early_events = []
    for ev in events:
        start = int(ev.get("estimateStartTime") or 0)
        if ev.get("status") not in (0, None) or start <= now_ms:
            continue
        if earliest <= start < min(early_cut, horizon):
            early_events.append(ev)
    if not early_events:
        return out
    pool_ids = {c.event_id for c in pool}
    dropped = [ev for ev in early_events if ev.get("eventId") not in pool_ids]
    if dropped:
        names = ", ".join(
            f"{ev.get('homeTeamName', '?')} vs {ev.get('awayTeamName', '?')}" for ev in dropped[:4]
        )
        extra = f" (+{len(dropped) - 4} more)" if len(dropped) > 4 else ""
        why = []
        if getattr(args, "min_edge", None) is not None:
            why.append("--min-edge")
        if getattr(args, "min_book_prob", None) is not None:
            why.append("--min-book-prob")
        if getattr(args, "exclude", None):
            why.append("--exclude")
        why.append("odds range")
        out.append(f"{len(dropped)} kick-off(s) in the first hours of the window didn't make the pool "
                   f"({', '.join(why)}): {names}{extra}.")
        if getattr(args, "min_edge", None) is not None:
            out.append("Drop --min-edge (or use --min-edge 0) to keep those early games even if the model disagrees.")
    if picks and not getattr(args, "prefer_early", False):
        first = min(c.start_ms for c in picks)
        if first >= early_cut:
            out.append(f"Window starts {fmt_time(earliest)} but the slip's earliest pick is {fmt_time(first)}. "
                       f"The builder ranked later games higher on edge. Pass --prefer-early to fill from the "
                       f"early slate first.")
    return out
