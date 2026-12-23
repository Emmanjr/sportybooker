"""One feature vector per rated pick, built the same way from a live candidate and from a logged one.

Training reads the prediction log; scoring reads a Candidate in the middle of a scan. If those two ever
drifted apart the learned model would be fed something it had never seen, and nothing would say so, so
both go through `vector()` here and the log row and the candidate are flattened to the same small shape
first.

Nothing is invented: every field comes from what the scanner already recorded. A pick missing a model or
a market probability has no feature vector at all, rather than one built from a guess.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any

# Market ids SportyBet uses, grouped the way the model's errors actually group. Anything else is "other".
MARKET_GROUPS: dict[str, str] = {
    "1": "1x2", "10": "dc", "11": "dnb", "18": "ou", "29": "btts",
}
GROUP_ORDER = ["1x2", "dc", "dnb", "ou", "btts", "other"]

# The goal lines the model prices well. Outside these the backtest has it no better than guessing, which
# is already a published rule; the learner sees it as a feature so it can find the same thing itself.
INNER_TOTALS = {1.5, 2.0, 2.5, 3.0, 3.5}

FEATURE_NAMES = [
    "model_logit",      # what the stats model said, in log-odds
    "book_logit",       # what the bookmaker's de-vigged price said, in log-odds
    "gap",              # model_logit - book_logit: the disagreement the edge is built from
    "abs_gap",          # how far apart they are, regardless of direction
    "log_odds",         # longer prices behave differently, and not linearly in decimal odds
    "outer_total",      # 1 when a goal line sits outside the ones the model prices well
    *[f"is_{g}" for g in GROUP_ORDER],
]


def _logit(p: float) -> float:
    """log-odds, clamped away from the asymptotes so one certain-looking price can't dominate a batch."""
    p = min(max(p, 1e-4), 1 - 1e-4)
    return math.log(p / (1 - p))


def market_group(market_id: str | None, market: str | None = None) -> str:
    """Which family of markets this pick belongs to."""
    g = MARKET_GROUPS.get(str(market_id or "").strip())
    if g:
        return g
    name = (market or "").lower()
    if "over" in name or "under" in name:
        return "ou"
    if "double chance" in name:
        return "dc"
    if "draw no bet" in name:
        return "dnb"
    if "gg" in name or "both teams" in name:
        return "btts"
    if "1x2" in name or "match result" in name:
        return "1x2"
    return "other"


def total_line(specifier: str | None, market: str | None = None) -> float | None:
    """The goals line a total is set at, from "total=2.5" or from "Over/Under (2.5)"."""
    for text, prefix in ((specifier or "", "total="), (market or "", "(")):
        if prefix in text:
            raw = text.split(prefix, 1)[1].split("&")[0].split(")")[0].strip()
            try:
                return float(raw)
            except ValueError:
                continue
    return None


@dataclass(frozen=True)
class Shot:
    """The handful of numbers a pick is judged on, pulled out of whatever carried them."""
    model_prob: float
    book_prob: float
    odds: float
    group: str
    outer_total: bool

    @classmethod
    def from_row(cls, row: dict[str, Any]) -> "Shot | None":
        """A row of the prediction log. Returns None when the row never carried enough to learn from."""
        model_p, book_p, odds = row.get("model_prob"), row.get("book_prob"), row.get("odds")
        if model_p is None or book_p is None or not odds or odds <= 1:
            return None
        group = market_group(row.get("market_id"), row.get("market"))
        line = total_line(row.get("specifier"), row.get("market"))
        return cls(float(model_p), float(book_p), float(odds), group,
                   group == "ou" and line is not None and line not in INNER_TOTALS)

    @classmethod
    def from_candidate(cls, c: Any) -> "Shot | None":
        """A Candidate mid-scan, read through the same door as a logged row."""
        model_p, book_p = getattr(c, "model_prob", None), getattr(c, "market_prob", None)
        odds = getattr(c, "odds", None)
        if model_p is None or book_p is None or not odds or odds <= 1:
            return None
        group = market_group(getattr(c, "market_id", None), getattr(c, "market_name", None))
        line = total_line(getattr(c, "specifier", None), getattr(c, "market_name", None))
        return cls(float(model_p), float(book_p), float(odds), group,
                   group == "ou" and line is not None and line not in INNER_TOTALS)


def vector(s: Shot) -> list[float]:
    """The feature vector, in FEATURE_NAMES order."""
    m, b = _logit(s.model_prob), _logit(s.book_prob)
    return [
        m, b, m - b, abs(m - b), math.log(s.odds), 1.0 if s.outer_total else 0.0,
        *[1.0 if s.group == g else 0.0 for g in GROUP_ORDER],
    ]


def label(result: str | None) -> float | None:
    """1 won, 0 lost, None for anything that did not settle into one or the other.

    A void leg returns the stake, so it is neither a win nor a loss and is left out of training rather
    than quietly counted as either. Half-won and half-lost are scored as what they paid."""
    r = (result or "").strip().lower()
    if r == "won":
        return 1.0
    if r == "lost":
        return 0.0
    if r == "half-won":
        return 0.75
    if r == "half-lost":
        return 0.25
    return None


def units(result: str | None, odds: float) -> float | None:
    """What one unit on this pick actually returned, which is what the bandit is scored on."""
    r = (result or "").strip().lower()
    if r == "won":
        return odds - 1
    if r == "lost":
        return -1.0
    if r == "half-won":
        return (odds - 1) / 2
    if r == "half-lost":
        return -0.5
    if r == "void":
        return 0.0
    return None


def dataset(rows: list[dict[str, Any]]) -> tuple[list[list[float]], list[float], list[dict[str, Any]]]:
    """Feature vectors, labels and the rows behind them, oldest kick-off first.

    Ordered by kick-off on purpose: every split downstream is a split in time, because a model validated
    on a random slice of its own weeks would be reading the future and would look better than it is."""
    keep = []
    for r in rows:
        s = Shot.from_row(r)
        y = label(r.get("result"))
        if s is not None and y is not None:
            keep.append((r.get("start_ms") or 0, s, y, r))
    keep.sort(key=lambda t: t[0])
    return [vector(s) for _, s, _, _ in keep], [y for _, _, y, _ in keep], [r for _, _, _, r in keep]
