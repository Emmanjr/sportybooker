"""Risk appetite: one setting that says how booker picks and how much it suggests staking.

Five levels, from "short prices and big favourites" to "long shots for fun". A level only fills in what a
request left blank, so any knob the user sets by hand still wins. The model gates (edge, win chance,
bookmaker chance) are applied only to sports the stats model actually rates - everywhere else booker is
reading prices, not predicting, and pretending otherwise would be dishonest.

The staking numbers live here too so the site has one table rather than one per surface; the browser reads
them from /api/options.
"""

from __future__ import annotations

import argparse
from dataclasses import asdict, dataclass

DEFAULT_LEVEL = "balanced"


@dataclass(frozen=True)
class Level:
    key: str
    label: str
    blurb: str  # one line, shown under the chip
    parlay: float  # default total odds when the request doesn't name one
    min_odds: float  # per-pick odds band
    max_odds: float
    min_prob: float  # model's win chance for a pick (rated sports only)
    min_book_prob: float  # bookmaker's own chance for a pick
    min_edge: float  # how far the model must beat the price (rated sports only)
    kelly_fraction: float  # stake = this share of the Kelly bet...
    max_stake_pct: float  # ...capped at this share of the bankroll

    def as_dict(self) -> dict:
        return asdict(self)


LEVELS: dict[str, Level] = {
    lvl.key: lvl
    for lvl in (
        Level(
            key="extra_safe",
            label="Extra safe",
            blurb="Short prices and heavy favourites. Small wins that land often.",
            parlay=1.5, min_odds=1.05, max_odds=1.40,
            min_prob=0.70, min_book_prob=0.65, min_edge=0.07,
            kelly_fraction=0.05, max_stake_pct=0.01,
        ),
        Level(
            key="safe",
            label="Safe",
            blurb="Favourites only, with a clear edge. Modest targets.",
            parlay=2.0, min_odds=1.15, max_odds=1.70,
            min_prob=0.62, min_book_prob=0.58, min_edge=0.06,
            kelly_fraction=0.10, max_stake_pct=0.02,
        ),
        Level(
            key="balanced",
            label="Balanced",
            blurb="booker's published bar: 5% edge, better-than-even picks.",
            parlay=3.0, min_odds=1.20, max_odds=2.00,
            min_prob=0.55, min_book_prob=0.50, min_edge=0.05,
            kelly_fraction=0.25, max_stake_pct=0.05,
        ),
        Level(
            key="greed",
            label="Bold",
            blurb="Longer prices and thinner edges. Lands less often, pays more.",
            parlay=6.0, min_odds=1.30, max_odds=3.00,
            min_prob=0.45, min_book_prob=0.40, min_edge=0.04,
            kelly_fraction=0.40, max_stake_pct=0.07,
        ),
        Level(
            key="gluttony",
            label="Very bold",
            blurb="Long shots. Most of these lose, so stake only what you'd spend for fun.",
            parlay=15.0, min_odds=1.40, max_odds=5.00,
            min_prob=0.30, min_book_prob=0.25, min_edge=0.03,
            kelly_fraction=0.50, max_stake_pct=0.10,
        ),
    )
}

ORDER = ["extra_safe", "safe", "balanced", "greed", "gluttony"]
# The three levels the site shipped with, so saved settings keep working.
ALIASES = {"conservative": "safe", "aggressive": "greed"}
# Levels hidden when "hide risky options" is on in Play safe.
RISKY = {"greed", "gluttony"}


def resolve(name: str | None) -> Level:
    """A level by key, accepting the old three-level names. Unknown names fall back to balanced."""
    key = (name or "").strip().lower().replace(" ", "_").replace("-", "_")
    key = ALIASES.get(key, key)
    return LEVELS.get(key, LEVELS[DEFAULT_LEVEL])


def apply(args: argparse.Namespace, rated_sport: bool) -> Level:
    """Fill the blanks in `args` from the chosen level. Anything already set stays as the user set it.

    `rated_sport` is False for sports the stats model doesn't cover: those get the odds band and target
    only, never an edge or model-probability gate they could never satisfy.
    """
    level = resolve(getattr(args, "risk", None))
    if getattr(args, "parlay", None) is None and getattr(args, "total_odds", None) is None:
        args.parlay = level.parlay
    if getattr(args, "min_odds", None) is None and getattr(args, "leg", None) is None:
        args.min_odds = level.min_odds
    if getattr(args, "max_odds", None) is None and getattr(args, "leg", None) is None:
        args.max_odds = level.max_odds
    if getattr(args, "min_book_prob", None) is None:
        args.min_book_prob = level.min_book_prob
    if rated_sport:
        if getattr(args, "min_edge", None) is None:
            args.min_edge = level.min_edge
        if getattr(args, "min_prob", None) is None:
            args.min_prob = level.min_prob
    return level


# Limits that apply on top of whichever level the user chose. They lived only in the browser, where
# anything reading the levels straight from the API would miss them, so they belong here.
#
# A parlay compounds both the bookmaker's margin and booker's own estimation error across its legs: four
# legs on a book taking 7.5% is about a 27% house edge before any model error, and Kelly is famously
# unforgiving of an overstated edge. Anything the builder had to relax its own gates to produce has not
# cleared those gates, so it gets nothing.
PARLAY_KELLY_SCALE = 0.5
MAX_PARLAY_STAKE_PCT = 0.02
CONCURRENT_SINGLES_SCALE = 2.0
MAX_CONCURRENT_STAKE_PCT = 0.10


def stake_limits(level: Level, legs: int = 1, relaxed: bool = False) -> dict:
    """The Kelly fraction and bankroll cap that actually apply to this ticket.

    Every path here is downward: nothing below can raise what a level already allowed."""
    if relaxed:
        return {"kellyFraction": 0.0, "maxStakePct": 0.0, "reason": "relaxed"}
    if legs > 1:
        return {"kellyFraction": level.kelly_fraction * PARLAY_KELLY_SCALE,
                "maxStakePct": min(level.max_stake_pct * PARLAY_KELLY_SCALE, MAX_PARLAY_STAKE_PCT),
                "reason": "parlay"}
    return {"kellyFraction": level.kelly_fraction, "maxStakePct": level.max_stake_pct, "reason": "single"}


def concurrent_cap(level: Level, legs: int) -> float:
    """Share of the bankroll that may sit on several singles kicking off the same afternoon."""
    if legs <= 1:
        return level.max_stake_pct
    return min(level.max_stake_pct * CONCURRENT_SINGLES_SCALE, MAX_CONCURRENT_STAKE_PCT)


def public() -> list[dict]:
    """The table as the browser needs it, in order, with the limits that sit on top of every level."""
    return [{**LEVELS[k].as_dict(),
             "parlayKellyScale": PARLAY_KELLY_SCALE,
             "maxParlayStakePct": MAX_PARLAY_STAKE_PCT,
             "maxConcurrentStakePct": MAX_CONCURRENT_STAKE_PCT}
            for k in ORDER]
