"""The policy that decides whether a pick is worth publishing, learned from what the picks did next.

This is a contextual bandit, which is the simplest thing in reinforcement learning and the right shape
for the problem: every pick is one decision with one reward and no state carried to the next, so the
machinery of value functions and discounting would buy nothing here. The context is the kind of pick,
the arm is publish or hold, and the reward is units returned.

Booker gets its exploration for free, which is unusual and is the reason this can be trusted. Every pick
the scanner rates is written to the prediction log and settled from the final score whether it was
published or not, so the counterfactual - what the picks booker refused would have done - is already on
record. The policy never has to publish something it disbelieves in order to learn about it, and no user
is ever shown an exploratory pick.

It can only ever tighten. The trust it learns multiplies booker's claimed edge before the published
rules see it, and is capped at 1.0, so the worst it can do is hold back a pick that would have been
published. It cannot loosen a caution rule, raise a limit, or publish anything the rules refuse.
"""

from __future__ import annotations

import json
import math
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterable

from . import features as F
from . import store

POLICY_FILE = "policy.json"

# Edge bands, in the units booker quotes. The record shows the model's claimed edge turning against it
# somewhere around +5%, so the bands are tight where that happens and wide where nothing changes.
EDGE_BANDS: list[tuple[float, float, str]] = [
    (-9.9, 0.0, "below 0"),
    (0.0, 0.02, "0 to 2%"),
    (0.02, 0.05, "2 to 5%"),
    (0.05, 0.10, "5 to 10%"),
    (0.10, 0.20, "10 to 20%"),
    (0.20, 9.9, "over 20%"),
]

# A cell needs this many settled picks before its own record counts for anything. Below it the cell is
# almost entirely the prior, which is what shrinkage does anyway; the floor just makes it explicit.
MIN_CELL = 12
# How fast a cell earns its own opinion. Trust moves halfway from the prior to the cell's own number at
# this many picks, so 40 settled picks is worth as much as everything booker believed beforehand.
PRIOR_STRENGTH = 40.0
# A cell is never trusted less than this. Zero would mean a market could be switched off for good by one
# bad month, with no path back, because a silenced cell stops producing published picks to learn from.
MIN_TRUST = 0.25


def band_for(edge: float | None) -> str:
    if edge is None:
        return "unknown"
    for lo, hi, name in EDGE_BANDS:
        if lo <= edge < hi:
            return name
    return EDGE_BANDS[-1][2]


def cell_for(market_id: str | None, market: str | None, edge: float | None) -> str:
    """The context: what kind of market, and how big a claim booker made about it."""
    return f"{F.market_group(market_id, market)}|{band_for(edge)}"


@dataclass
class Cell:
    """One context's record, and what the policy makes of it."""
    key: str
    n: int = 0
    units: float = 0.0            # total units returned by picks in this cell
    claimed: float = 0.0          # total edge booker claimed on them, in the same units
    won: int = 0
    settled: int = 0

    @property
    def per_pick(self) -> float:
        return self.units / self.n if self.n else 0.0

    @property
    def claim(self) -> float:
        """The average edge booker claimed here. A claim of +0.07 says a unit should return 0.07."""
        return self.claimed / self.n if self.n else 0.0

    @property
    def hit_rate(self) -> float | None:
        return self.won / self.settled if self.settled else None

    def to_dict(self) -> dict[str, Any]:
        return {"key": self.key, "n": self.n, "units": round(self.units, 4),
                "claimed": round(self.claimed, 4), "won": self.won, "settled": self.settled}


@dataclass
class Policy:
    """What booker has learned about where its own edge is worth believing."""
    cells: dict[str, Cell] = field(default_factory=dict)
    prior: float = 0.0            # units per pick across everything, the fallback for a thin cell
    fitted_ms: int = 0
    rows: int = 0

    def trust(self, key: str) -> float:
        """How much of booker's claimed edge survives in this context, between MIN_TRUST and 1.

        An edge of +7% is a claim: a unit staked here returns 0.07. The cell knows what a unit actually
        returned, so trust is simply how much of that claim came true, clipped so the policy can never
        inflate a claim and never silence a cell outright.

        A cell claiming +7% and returning -0.13 kept none of its claim, so it falls to the floor and its
        picks drop below the publish bar. A cell that delivered what it said keeps all of it."""
        c = self.cells.get(key)
        if c is None or c.n < MIN_CELL or c.claim <= 0:
            return 1.0
        # Shrinkage: the cell's own record counts n / (n + PRIOR_STRENGTH) of the way, the rest is the
        # benefit of the doubt. 40 settled picks is worth as much as everything believed beforehand.
        w = c.n / (c.n + PRIOR_STRENGTH)
        kept = w * (c.per_pick / c.claim) + (1 - w) * 1.0
        return max(MIN_TRUST, min(1.0, kept))

    def adjust(self, edge: float | None, market_id: str | None, market: str | None) -> float | None:
        """The claimed edge after the policy has had its say."""
        if edge is None:
            return None
        t = self.trust(cell_for(market_id, market, edge))
        # Only a positive claim can be discounted. Shrinking a negative edge towards zero would make a
        # bad pick look better, which is the one thing this must never do.
        return edge * t if edge > 0 else edge

    def to_dict(self) -> dict[str, Any]:
        return {
            "fittedMs": self.fitted_ms, "rows": self.rows, "prior": round(self.prior, 5),
            "cells": [{**c.to_dict(), "trust": round(self.trust(c.key), 3),
                       "perPick": round(c.per_pick, 4), "claim": round(c.claim, 4)}
                      for c in sorted(self.cells.values(), key=lambda c: -c.n)],
        }

    @classmethod
    def from_dict(cls, d: dict[str, Any]) -> "Policy":
        cells = {}
        for raw in d.get("cells") or []:
            c = Cell(key=str(raw["key"]), n=int(raw.get("n", 0)), units=float(raw.get("units", 0.0)),
                     claimed=float(raw.get("claimed", 0.0)),
                     won=int(raw.get("won", 0)), settled=int(raw.get("settled", 0)))
            cells[c.key] = c
        return cls(cells=cells, prior=float(d.get("prior", 0.0)),
                   fitted_ms=int(d.get("fittedMs", 0)), rows=int(d.get("rows", 0)))


def fit(rows: Iterable[dict[str, Any]], now_ms: int | None = None) -> Policy:
    """Count what every context actually returned. One pass, because that is all this needs."""
    cells: dict[str, Cell] = {}
    total_units = 0.0
    total_n = 0
    for r in rows:
        odds = r.get("odds")
        if not odds:
            continue
        u = F.units(r.get("result"), float(odds))
        if u is None:
            continue
        key = cell_for(r.get("market_id"), r.get("market"), r.get("edge"))
        c = cells.setdefault(key, Cell(key=key))
        c.n += 1
        c.units += u
        c.claimed += float(r.get("edge") or 0.0)
        y = F.label(r.get("result"))
        if y is not None:
            c.settled += 1
            c.won += 1 if y >= 0.5 else 0
        total_units += u
        total_n += 1
    return Policy(cells=cells, prior=total_units / total_n if total_n else 0.0,
                  fitted_ms=now_ms if now_ms is not None else int(time.time() * 1000), rows=total_n)


def evaluate(policy: Policy, rows: list[dict[str, Any]], min_edge: float = 0.05) -> dict[str, Any]:
    """What the policy would have changed, on rows it was not fitted on.

    Only ever reports picks it would have held back, because holding back is the only thing it can do."""
    kept_u, kept_n, dropped_u, dropped_n = 0.0, 0, 0.0, 0
    for r in rows:
        edge = r.get("edge")
        odds = r.get("odds")
        if edge is None or not odds or edge < min_edge:
            continue
        u = F.units(r.get("result"), float(odds))
        if u is None:
            continue
        adjusted = policy.adjust(edge, r.get("market_id"), r.get("market"))
        if adjusted is not None and adjusted >= min_edge:
            kept_u += u
            kept_n += 1
        else:
            dropped_u += u
            dropped_n += 1
    published = kept_n + dropped_n
    return {
        "published": published,
        "kept": kept_n, "dropped": dropped_n,
        "unitsBefore": (kept_u + dropped_u) / published if published else 0.0,
        "unitsAfter": kept_u / kept_n if kept_n else 0.0,
        "unitsDropped": dropped_u / dropped_n if dropped_n else 0.0,
        # The whole claim, in one number: what a unit on every published pick would have returned instead.
        "gain": (kept_u / kept_n if kept_n else 0.0) - ((kept_u + dropped_u) / published if published else 0.0),
    }


def walk_forward(rows: list[dict[str, Any]], folds: int = 6, min_train: int = 400,
                 min_edge: float = 0.05) -> dict[str, Any]:
    """Refit and re-test across the whole history, the way the policy would actually have been used.

    One split answers one question badly: whichever weeks land in the test slice decide the verdict. So
    the history is walked instead. Fit on everything up to a point, judge on the window that follows,
    move the point forward, and add up every decision made that way. Each pick is judged by a policy
    that could not have seen it, and the totals come from the whole record rather than its last quarter.
    """
    rows = [r for r in rows if r.get("start_ms")]
    rows.sort(key=lambda r: r["start_ms"])
    if len(rows) < min_train + 100:
        return {"folds": 0, "published": 0, "note": "not enough settled picks to walk forward yet"}

    span = len(rows) - min_train
    step = max(1, span // folds)
    kept_u, kept_n, dropped_u, dropped_n = 0.0, 0, 0.0, 0
    done = 0
    for start in range(min_train, len(rows), step):
        train, test = rows[:start], rows[start:start + step]
        if len(test) < 10:
            break
        ev = evaluate(fit(train), test, min_edge)
        kept_u += ev["unitsAfter"] * ev["kept"]
        kept_n += ev["kept"]
        dropped_u += ev["unitsDropped"] * ev["dropped"]
        dropped_n += ev["dropped"]
        done += 1

    published = kept_n + dropped_n
    before = (kept_u + dropped_u) / published if published else 0.0
    after = kept_u / kept_n if kept_n else 0.0
    return {
        "folds": done, "published": published, "kept": kept_n, "dropped": dropped_n,
        "unitsBefore": before, "unitsAfter": after,
        "unitsDropped": dropped_u / dropped_n if dropped_n else 0.0,
        "gain": after - before,
        # The policy is only worth running if it would have helped across the whole walk, not one window.
        "helps": kept_n >= 25 and after > before,
    }


def save(cache_dir: Path, policy: Policy) -> None:
    store.write_text(cache_dir / POLICY_FILE, json.dumps(policy.to_dict(), indent=1))


def load(cache_dir: Path | None) -> Policy | None:
    if cache_dir is None:
        return None
    try:
        return Policy.from_dict(json.loads(store.read_text(cache_dir / POLICY_FILE)))
    except (ValueError, KeyError, TypeError, OSError):
        return None
