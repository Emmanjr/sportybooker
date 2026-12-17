"""Motivation mode only bets Win or Draw (Double Chance 1X / X2) and handicaps (Asian 16, European 14)."""

from __future__ import annotations

import re

from ..sports import _split_tokens

ALLOWED_MARKET_IDS = ("10", "16", "14")
DEFAULT_MARKETS = ["10", "16", "14"]

MARKET_ALIASES: dict[str, list[str]] = {
    "dc": ["10"],
    "double chance": ["10"],
    "win or draw": ["10"],
    "windraw": ["10"],
    "1x": ["10"],
    "x2": ["10"],
    "ah": ["16"],
    "asian handicap": ["16"],
    "asian": ["16"],
    "eh": ["14"],
    "euro handicap": ["14"],
    "european handicap": ["14"],
    "3way handicap": ["14"],
    "handicap": ["16", "14"],
    "hcp": ["16", "14"],
    "all": ["10", "16", "14"],
}

# Friendlies and youth/reserve sides: real senior leagues are gated by the live league-table check.
DEFAULT_EXCLUDES = [
    "friendly", "club friendly", "reserve", "u17", "u18", "u19", "u20", "u21", "u23", "youth", "next pro",
]


def resolve_markets(spec: str | None, sport_id: str = "sr:sport:1") -> list[str]:
    """Resolve markets strictly within Double Chance (10), Asian Handicap (16) and Euro Handicap (14)."""
    if not spec:
        return list(DEFAULT_MARKETS)
    out: list[str] = []
    for raw in spec.split(","):
        token = " ".join(raw.strip().lower().split())
        if not token:
            continue
        if token in ALLOWED_MARKET_IDS:
            out.append(token)
        elif token in MARKET_ALIASES:
            out.extend(MARKET_ALIASES[token])
        else:
            raise ValueError(
                f"Market {raw.strip()!r} is not allowed. Motivation mode only supports Win or Draw (dc/10) "
                f"and Handicap (ah/16, eh/14, handicap) picks."
            )
    return list(dict.fromkeys(out))


def resolve_excludes(spec: str | None) -> list[str] | None:
    """Like booker.sports.resolve_excludes, but 'default' means this mode's lighter exclusion list."""
    if not spec:
        return None
    out: list[str] = []
    for token in _split_tokens(spec):
        out.extend(DEFAULT_EXCLUDES if token == "default" else [token])
    return list(dict.fromkeys(out)) or None


# ------------------------------------------------------------------------------- outcome rules

_HCP_PAIR_RE = re.compile(r"hcp=\s*(-?\d+)\s*:\s*(-?\d+)", re.I)
_HCP_FLOAT_RE = re.compile(r"hcp=\s*([+-]?\d+(?:\.\d+)?)", re.I)
_DESC_PAIR_RE = re.compile(r"\(\s*(-?\d+)\s*:\s*(-?\d+)\s*\)")
_DESC_FLOAT_RE = re.compile(r"\(\s*([+-]?\d+(?:\.\d+)?)\s*\)")


def classify_allowed_outcome(market_id: str, outcome_id: str, outcome_desc: str) -> str | None:
    """Backed side ('home' / 'away') if this outcome is a valid Win/Draw or handicap pick, else None.

    Passed to booker.selector.extract_candidates as its `classify` hook.
    """
    if market_id not in ALLOWED_MARKET_IDS:
        return None
    desc = outcome_desc.strip().lower()
    if market_id == "10":
        if outcome_id == "9" or desc in ("home or draw", "1x"):
            return "home"
        if outcome_id == "11" or desc in ("draw or away", "x2"):
            return "away"
        return None
    if market_id == "14":
        if outcome_id == "1711" or desc.startswith("home"):
            return "home"
        if outcome_id == "1713" or desc.startswith("away"):
            return "away"
        return None
    if market_id == "16":
        if outcome_id == "1714" or desc.startswith("home"):
            return "home"
        if outcome_id == "1715" or desc.startswith("away"):
            return "away"
        return None
    return None


def parse_euro_handicap(specifier: str, outcome_desc: str) -> tuple[int, int] | None:
    """(home_hcp, away_hcp) from 'hcp=0:1' or 'Home (0:1)'."""
    m = _HCP_PAIR_RE.search(specifier or "") or _DESC_PAIR_RE.search(outcome_desc or "")
    if not m:
        return None
    return int(m.group(1)), int(m.group(2))


def parse_asian_handicap(side: str, specifier: str, outcome_desc: str) -> float | None:
    """The handicap applied to `side` ('home' / 'away')."""
    m_desc = _DESC_FLOAT_RE.search(outcome_desc or "")
    if m_desc:
        return float(m_desc.group(1))
    m_spec = _HCP_FLOAT_RE.search(specifier or "")
    if not m_spec:
        return None
    h_home = float(m_spec.group(1))
    return h_home if side == "home" else -h_home


def market_label(market_id: str, specifier: str, default: str) -> str:
    """Short labels this mode prints: 'Win/Draw (DC)', 'Asian Hcp (-0.5)', 'Euro Hcp (0:1)'."""
    line = specifier.split("=", 1)[-1] if specifier else ""
    if market_id == "10":
        return "Win/Draw (DC)"
    if market_id == "16":
        return f"Asian Hcp ({line})" if line else "Asian Hcp"
    if market_id == "14":
        return f"Euro Hcp ({line})" if line else "Euro Hcp"
    return default
