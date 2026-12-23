"""Rate candidate picks against team stats and compute an edge over the bookmaker price.

Football: a recency-weighted Poisson goals model (attack/defence from each side's recent games,
home advantage, head-to-head nudge) prices 1X2, Double Chance, Draw No Bet, Over/Under and BTTS.
Other sports: a recency-weighted form model prices two-way Winner markets.

The model probability is blended with the bookmaker's de-vigged probability (the market is a strong
prior), and edge = blended_prob * odds - 1. Positive edge means the price looks generous.
"""

from __future__ import annotations

import json
import math
import time
import re
from collections.abc import Sequence
from dataclasses import dataclass, replace
from datetime import datetime
from pathlib import Path
from typing import TYPE_CHECKING, Callable, Iterable

from .selector import Candidate
from .stats import MatchResult, StatsClient, TeamStats, sr_numeric_id
from . import store

if TYPE_CHECKING:
    from .motivated.motivation import TeamMotivation

FOOTBALL_SPORTS = {"sr:sport:1", "sr:sport:137", "sr:sport:29"}  # football, eSoccer, futsal


@dataclass(frozen=True)
class EdgeConfig:
    form_games: int = 10
    model_weight: float = 0.40  # share of the stats model in the blended probability
    home_advantage: float = 1.10  # xG multiplier for the home side (divides the away side)
    decay: float = 0.85  # weight of each older match relative to the next newer one
    h2h_weight: float = 0.20  # how much head-to-head history nudges expected goals / win rate
    min_matches: int = 4  # below this many recent games a team is considered unrated
    max_goals: int = 10
    # Dixon-Coles low-score correction. Independent Poisson under-predicts 0-0 and 1-1 (the Dec 2026 backtest:
    # model 22.6% draws vs 27.0% actual); a negative rho moves mass onto those scores. -0.10 is the usual
    # literature value and the one E Correct holds fixed after a free rho overfit there. 0 = plain Poisson.
    dc_rho: float = -0.10
    # Opponent-adjusted league ratings (booker.ratings, from E Correct): share of their expected goals in the
    # model's, blended in log space with the form estimate. Only for fixtures inside one league season; cup
    # ties between leagues keep the form estimate. Backtest, Dec 2026, 524 matches over 45 days (Brier, lower
    # is better): 0 -> 0.2146, 0.3 -> 0.2092, 0.5 -> 0.2066, 0.7 -> 0.2049, 0.85 -> 0.2042, 1.0 -> 0.2038.
    # 0.7 takes ~90% of the gain and keeps recent form in play; past 0.85 the Home market starts to slip.
    ratings_weight: float = 0.7
    # League-table motivation (booker.motivated): xG shift per unit of motivation gap. 0 = off.
    motivation_boost: float = 0.0
    min_table_games: int = 2  # league games played before table motivation fully applies
    # Platt-scaling (a, b) fitted by `booker backtest`: p' = sigmoid(a * logit(p) + b). None = raw model.
    calibration: tuple[float, float] | None = None
    # Per-market Platt fits ({"Over 2.5": (a, b), ...}). The group-wide fit above is the fallback for any
    # market without one, so a market the backtest can't fit honestly is never left uncorrected.
    calibration_markets: dict[str, tuple[float, float]] | None = None

    def validate(self) -> None:
        if not (0 <= self.model_weight <= 1):
            raise ValueError("--model-weight must be between 0 and 1")
        if self.form_games < 3:
            raise ValueError("--form-games must be at least 3")

    def calibrate(self, p: float, market: str | None = None) -> float:
        """Shrink a model probability toward what actually happened in the backtest.

        A market with its own fit uses it; everything else uses the group-wide one.
        """
        ab = (self.calibration_markets or {}).get(market or "") or self.calibration
        if ab is None:
            return p
        a, b = ab
        p = _clamp(p, 1e-6, 1 - 1e-6)
        z = a * math.log(p / (1 - p)) + b
        return 1 / (1 + math.exp(-z))


CALIBRATION_FILE = "calibration.json"


def load_calibration(cache_dir: Path | None, group: str) -> tuple[float, float] | None:
    """Read the (a, b) saved by `booker backtest --save` for a model group ('football' / 'two_way')."""
    if cache_dir is None:
        return None
    path = cache_dir / CALIBRATION_FILE
    try:
        data = json.loads(store.read_text(path))
        entry = data.get(group)
        return (float(entry["a"]), float(entry["b"])) if entry else None
    except (ValueError, KeyError, TypeError, OSError):
        return None


def load_calibration_markets(cache_dir: Path | None, group: str) -> dict[str, tuple[float, float]]:
    """Per-market (a, b) fits saved beside the group-wide one, or {} for an older file without them."""
    if cache_dir is None:
        return {}
    try:
        entry = json.loads(store.read_text(cache_dir / CALIBRATION_FILE)).get(group) or {}
        markets = entry.get("markets") or {}
        return {str(k): (float(v["a"]), float(v["b"])) for k, v in markets.items()
                if isinstance(v, dict) and "a" in v and "b" in v}
    except (ValueError, KeyError, TypeError, OSError):
        return {}


def calibration_for(cache_dir: Path | None, group: str) -> tuple[tuple[float, float] | None, dict[str, tuple[float, float]]]:
    """Both halves at once: the group-wide fit and any per-market fits."""
    return load_calibration(cache_dir, group), load_calibration_markets(cache_dir, group)


CALIBRATION_STALE_DAYS = 30  # the backtest looks back 30 days, so after that the fit describes old form


def calibration_staleness(cache_dir: Path | None, group: str, now: datetime | None = None) -> str | None:
    """A reminder to re-fit when the saved calibration is older than CALIBRATION_STALE_DAYS, else None."""
    if cache_dir is None:
        return None
    try:
        entry = json.loads(store.read_text(cache_dir / CALIBRATION_FILE)).get(group) or {}
        fitted = datetime.fromisoformat(entry["fitted"])
    except (ValueError, KeyError, TypeError, OSError):
        return None
    age = ((now or datetime.now()) - fitted).days
    if age < CALIBRATION_STALE_DAYS:
        return None
    return (f"Calibration is {age} days old; re-run 'python -m booker backtest --save' "
            f"(or tick Save on the Backtest tab) to refit it on recent matches")


# Sanity caps on a rated pick, borrowed from E Correct's `evaluatePickSafety`. A model built from ten recent
# games cannot know 20%+ more than a liquid market, and a 25-point disagreement with the bookmaker is far more
# often a data problem (form from a different division or competition, a rotated cup side) than value: the
# backtest already finds the model 4-6 points overconfident at the top. Such picks are kept out of slips and
# flagged on checked codes; they are still written to the prediction log, so the caps can be checked later.
MAX_CREDIBLE_EDGE = 0.20
MAX_MODEL_GAP = 0.25


def anomaly(c: Candidate) -> str | None:
    """Why this rated pick's numbers are too good to trust, or None if they look credible."""
    if c.edge is None:
        return None
    if c.edge > MAX_CREDIBLE_EDGE:
        return f"edge {c.edge:+.0%} is above the {MAX_CREDIBLE_EDGE:.0%} the model can credibly claim"
    if c.model_prob is not None and c.market_prob is not None and abs(c.model_prob - c.market_prob) > MAX_MODEL_GAP:
        return (f"model {c.model_prob:.0%} vs bookmaker {c.market_prob:.0%}: a gap this large is usually bad form "
                f"data, not value")
    return None


def drop_anomalies(cands: list[Candidate], log: Callable[[str], None]) -> list[Candidate]:
    kept = [c for c in cands if anomaly(c) is None]
    if len(kept) < len(cands):
        log(f"Set aside {len(cands) - len(kept)} pick(s) whose model numbers are too good to trust "
            f"(edge over {MAX_CREDIBLE_EDGE:.0%}, or {MAX_MODEL_GAP:.0%}+ away from the bookmaker)")
    return kept


# Winner's-curse guard (from E Correct's edgeDetection.js): the edge a pick must show rises with its odds.
# Longer odds mean thinner markets where ordinary model error passes for value, and scanning many markets
# for the biggest edge favours exactly those errors.
#
# It started at +3 points per point of odds above 2.0. Replaying the graded feed (see the prediction log)
# showed that bar rejecting picks that went on to break even - the ones that missed it by under 2 points -
# while the real losses sat further out: picks missing by 2+ points returned -52%, and anything above 4.0
# odds went 0 for 8. So the slope came down to +2 points and a hard odds ceiling took over at the far end,
# where the evidence says the model simply cannot price.
EDGE_PER_ODDS_POINT = 0.02  # same rule the feed publishes with (scanner.LONG_ODDS_EDGE_PER_POINT)


def min_edge_for_odds(base: float, odds: float) -> float:
    return base + EDGE_PER_ODDS_POINT * max(0.0, odds - 2.0)


def filter_long_odds(cands: list[Candidate], base: float, log: Callable[[str], None]) -> list[Candidate]:
    kept = [c for c in cands if c.edge is not None and c.edge >= min_edge_for_odds(base, c.odds)]
    if len(kept) < len(cands):
        log(f"Dropped {len(cands) - len(kept)} longer-odds pick(s) below their odds-scaled edge "
            f"(+{EDGE_PER_ODDS_POINT:.0%} per point of odds above 2.00)")
    return kept


def model_group(sport_id: str) -> str:
    return "football" if sport_id in FOOTBALL_SPORTS else "two_way"


# ---------------------------------------------------------------------------- helpers
def _weighted_mean(matches: Iterable[MatchResult], fn: Callable[[MatchResult], float], decay: float) -> float | None:
    num = den = 0.0
    w = 1.0
    for m in matches:  # newest first
        num += fn(m) * w
        den += w
        w *= decay
    return num / den if den else None


def _clamp(x: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, x))


def _pois(k: int, lam: float) -> float:
    return math.exp(-lam) * lam**k / math.factorial(k)


# ------------------------------------------------------------------- football model
@dataclass(frozen=True)
class GoalModel:
    lam_home: float
    lam_away: float
    max_goals: int = 10
    rho: float = 0.0  # Dixon-Coles dependence for the four low scores; 0 = independent Poisson

    def matrix(self) -> list[list[float]]:
        ph = [_pois(i, self.lam_home) for i in range(self.max_goals + 1)]
        pa = [_pois(j, self.lam_away) for j in range(self.max_goals + 1)]
        m = [[ph[i] * pa[j] for j in range(self.max_goals + 1)] for i in range(self.max_goals + 1)]
        if self.rho:
            # tau factors; their changes cancel exactly, so the grid still sums to the same total
            lh, la, r = self.lam_home, self.lam_away, self.rho
            m[0][0] *= 1 - lh * la * r
            m[0][1] *= 1 + lh * r
            m[1][0] *= 1 + la * r
            m[1][1] *= 1 - r
        return m

    def outcomes(self) -> dict[str, float]:
        m = self.matrix()
        n = self.max_goals + 1
        home = sum(m[i][j] for i in range(n) for j in range(n) if i > j)
        draw = sum(m[i][i] for i in range(n))
        away = sum(m[i][j] for i in range(n) for j in range(n) if i < j)
        total = home + draw + away  # truncation leaves a sliver of mass beyond max_goals
        p0h = sum(m[0][j] for j in range(n))
        p0a = sum(m[i][0] for i in range(n))
        return {
            "home": home / total,
            "draw": draw / total,
            "away": away / total,
            "btts": (1 - p0h - p0a + m[0][0]) / total,
        }

    def over_under(self, line: float) -> tuple[float, float]:
        """P(over), P(under) for a goals line; whole-number lines exclude the push (void) outcome."""
        m = self.matrix()
        n = self.max_goals + 1
        over = under = 0.0
        for i in range(n):
            for j in range(n):
                t = i + j
                if t > line:
                    over += m[i][j]
                elif t < line:
                    under += m[i][j]
        z = over + under
        return (over / z, under / z) if z else (0.5, 0.5)

    def double_chance(self, side: str) -> float:
        """Win-or-draw probability for 'home' (1X) or 'away' (X2)."""
        o = self.outcomes()
        return (o["home"] + o["draw"]) if side == "home" else (o["draw"] + o["away"])

    def euro_handicap(self, side: str, home_hcp: int, away_hcp: int) -> float:
        """3-way European handicap: P(`side` wins after adding home_hcp / away_hcp goals)."""
        m = self.matrix()
        n = self.max_goals + 1
        total = sum(m[i][j] for i in range(n) for j in range(n))
        if total <= 0:
            return 0.5
        if side == "home":
            won = sum(m[i][j] for i in range(n) for j in range(n) if (i + home_hcp) > (j + away_hcp))
        else:
            won = sum(m[i][j] for i in range(n) for j in range(n) if (j + away_hcp) > (i + home_hcp))
        return won / total

    def _asian_single_line(self, side: str, team_hcp: float) -> float:
        """Half- or whole-goal Asian handicap win probability; a whole-goal push is excluded."""
        m = self.matrix()
        n = self.max_goals + 1
        won = lost = 0.0
        for i in range(n):
            for j in range(n):
                diff = (i - j + team_hcp) if side == "home" else (j - i + team_hcp)
                if diff > 1e-9:
                    won += m[i][j]
                elif diff < -1e-9:
                    lost += m[i][j]
        z = won + lost
        return won / z if z > 0 else 0.5

    def asian_handicap(self, side: str, team_hcp: float) -> float:
        """Asian handicap win probability for `side` (.0 / .25 / .5 / .75 lines; quarter lines split)."""
        rem = abs(team_hcp) % 1.0
        if abs(rem - 0.25) < 1e-6 or abs(rem - 0.75) < 1e-6:
            return 0.5 * (self._asian_single_line(side, team_hcp - 0.25) + self._asian_single_line(side, team_hcp + 0.25))
        return self._asian_single_line(side, team_hcp)


def fit_goal_model(
    home: TeamStats,
    away: TeamStats,
    cfg: EdgeConfig,
    mot_home: TeamMotivation | None = None,
    mot_away: TeamMotivation | None = None,
    ratings_xg: tuple[float, float] | None = None,
) -> GoalModel | None:
    """Poisson expected goals from recent form and head-to-head, optionally blended with opponent-adjusted
    league ratings and shifted by table motivation."""
    if len(home.recent) < cfg.min_matches or len(away.recent) < cfg.min_matches:
        return None
    gf_h = _weighted_mean(home.recent, lambda m: m.goals_for(home.uid), cfg.decay)
    ga_h = _weighted_mean(home.recent, lambda m: m.goals_against(home.uid), cfg.decay)
    gf_a = _weighted_mean(away.recent, lambda m: m.goals_for(away.uid), cfg.decay)
    ga_a = _weighted_mean(away.recent, lambda m: m.goals_against(away.uid), cfg.decay)
    if None in (gf_h, ga_h, gf_a, ga_a):
        return None

    lam_h = ((gf_h + ga_a) / 2) * cfg.home_advantage
    lam_a = ((gf_a + ga_h) / 2) / cfg.home_advantage

    if len(home.h2h) >= 3:
        h2h_h = _weighted_mean(home.h2h, lambda m: m.goals_for(home.uid), cfg.decay)
        h2h_a = _weighted_mean(home.h2h, lambda m: m.goals_for(away.uid), cfg.decay)
        if h2h_h is not None and h2h_a is not None:
            lam_h = (1 - cfg.h2h_weight) * lam_h + cfg.h2h_weight * h2h_h
            lam_a = (1 - cfg.h2h_weight) * lam_a + cfg.h2h_weight * h2h_a

    if ratings_xg is not None and cfg.ratings_weight > 0:
        # Averaged in linear space, because these become Poisson means and a Poisson mean is an expected
        # count. Blending in log space takes a geometric mean, which by Jensen's inequality is never
        # larger than the arithmetic one and is strictly smaller whenever the two estimates disagree, so
        # every disagreement quietly shaded the total downward and tilted Over/Under toward Under.
        # Measured on 2,686 harvested matches that carry ratings: the log blend under-predicted the match
        # total by 0.025 goals, linear by 0.005, and linear had the lower Poisson deviance in four of six
        # time windows (1.17400 against 1.17494 overall). A small correction, but a free one.
        wr = _clamp(cfg.ratings_weight, 0.0, 1.0)
        lam_h = (1 - wr) * max(0.05, lam_h) + wr * max(0.05, ratings_xg[0])
        lam_a = (1 - wr) * max(0.05, lam_a) + wr * max(0.05, ratings_xg[1])

    if mot_home is not None and mot_away is not None and cfg.motivation_boost > 0:
        delta = mot_home.score - mot_away.score
        lam_h *= 1.0 + cfg.motivation_boost * delta
        lam_a *= 1.0 - cfg.motivation_boost * delta

    return GoalModel(_clamp(lam_h, 0.15, 5.0), _clamp(lam_a, 0.15, 5.0), cfg.max_goals, cfg.dc_rho)


_OU_RE = re.compile(r"^(over|under)\s+([\d.]+)$", re.I)
_TOTAL_RE = re.compile(r"total=([\d.]+)")


def football_market_key(c: Candidate) -> str | None:
    """The backtest's name for this pick ("Over 2.5", "BTTS Yes"...), or None when it doesn't fit one.

    Mirrors `football_outcome_prob` below: only the lines the backtest actually measures get a name, so a
    pick on any other line falls back to the group-wide calibration instead of borrowing someone else's.
    """
    desc = c.outcome_desc.strip().lower()
    if c.market_id == "1":
        return {"home": "Home", "1": "Home", "draw": "Draw", "x": "Draw", "away": "Away", "2": "Away"}.get(desc)
    if c.market_id == "10":
        if "home" in desc and "draw" in desc:
            return "1X"
        if "draw" in desc and "away" in desc:
            return "X2"
        return None
    if c.market_id == "18":
        m = _OU_RE.match(desc)
        spec = _TOTAL_RE.search(c.specifier or "")
        line = float(spec.group(1)) if spec else (float(m.group(2)) if m else None)
        if not m or line is None:
            return None
        return f"{'Over' if m.group(1).lower() == 'over' else 'Under'} {line:g}"
    if c.market_id == "29":
        return {"yes": "BTTS Yes", "no": "BTTS No"}.get(desc)
    return None


def _temper(ps: Sequence[float], a: float) -> list[float]:
    """Temperature scaling across a set of mutually exclusive outcomes: p_i ** a, renormalised.

    This is the coherent form of the shrinkage Platt was doing per outcome. Because it divides through by
    the total, the set always sums back to 1, and a two-outcome set stays exactly complementary. Applying
    a sigmoid to each outcome on its own cannot do either: it pulls every probability toward one half,
    which on a three-way market is not even the neutral point, and the mass it invents lands on the
    draw and the underdog as free edge."""
    if a == 1.0:
        return list(ps)
    powered = [max(pi, 1e-12) ** a for pi in ps]
    total = sum(powered)
    return [pi / total for pi in powered] if total > 0 else list(ps)


def _family_a(cfg: "EdgeConfig", keys: Sequence[str | None]) -> float:
    """The temperature for one family of outcomes, from whichever per-market fits it has."""
    per = cfg.calibration_markets or {}
    found = [per[k][0] for k in keys if k and k in per]
    if found:
        return sum(found) / len(found)
    return (cfg.calibration or (1.0, 0.0))[0]


def calibrated_outcome_prob(c: Candidate, model: GoalModel, cfg: "EdgeConfig") -> float | None:
    """This pick's model probability, calibrated with its whole market rather than on its own.

    Double Chance and Draw No Bet are composed from the calibrated 1X2 rather than calibrated separately,
    so P(1X) is always exactly P(Home) + P(Draw) and the two can never disagree."""
    desc = c.outcome_desc.strip().lower()
    o = model.outcomes()

    if c.market_id in ("1", "10", "11"):
        home, draw, away = _temper((o["home"], o["draw"], o["away"]), _family_a(cfg, ("Home", "Draw", "Away")))
        if c.market_id == "1":
            return {"home": home, "1": home, "draw": draw, "x": draw, "away": away, "2": away}.get(desc)
        if c.market_id == "10":
            if "home" in desc and "draw" in desc:
                return home + draw
            if "home" in desc and "away" in desc:
                return home + away
            if "draw" in desc and "away" in desc:
                return draw + away
            return None
        z = home + away
        return {"home": home / z, "away": away / z}.get(desc) if z > 0 else None

    if c.market_id == "18":
        m = _OU_RE.match(desc)
        spec = _TOTAL_RE.search(c.specifier or "")
        line = float(spec.group(1)) if spec else (float(m.group(2)) if m else None)
        if not m or line is None:
            return None
        over, under = model.over_under(line)
        side = m.group(1).lower()
        text = f"{line:g}".rstrip("0").rstrip(".") if line % 1 else f"{line:g}"
        over, under = _temper((over, under), _family_a(cfg, (f"Over {text}", f"Under {text}")))
        return over if side == "over" else under

    if c.market_id == "29":
        yes, no = _temper((o["btts"], 1 - o["btts"]), _family_a(cfg, ("BTTS Yes", "BTTS No")))
        return {"yes": yes, "no": no}.get(desc)
    return None


def football_outcome_prob(c: Candidate, model: GoalModel) -> float | None:
    desc = c.outcome_desc.strip().lower()
    o = model.outcomes()
    if c.market_id == "1":
        return {"home": o["home"], "1": o["home"], "draw": o["draw"], "x": o["draw"],
                "away": o["away"], "2": o["away"]}.get(desc)
    if c.market_id == "10":
        if "home" in desc and "draw" in desc:
            return o["home"] + o["draw"]
        if "home" in desc and "away" in desc:
            return o["home"] + o["away"]
        if "draw" in desc and "away" in desc:
            return o["draw"] + o["away"]
        return None
    if c.market_id == "11":
        z = o["home"] + o["away"]
        return {"home": o["home"] / z, "away": o["away"] / z}.get(desc)
    if c.market_id == "18":
        m = _OU_RE.match(desc)
        spec = _TOTAL_RE.search(c.specifier or "")
        line = float(spec.group(1)) if spec else (float(m.group(2)) if m else None)
        if not m or line is None:
            return None
        over, under = model.over_under(line)
        return over if m.group(1).lower() == "over" else under
    if c.market_id == "29":
        return {"yes": o["btts"], "no": 1 - o["btts"]}.get(desc)
    return None


# ------------------------------------------------------------------- two-way model
def form_win_prob(home: TeamStats, away: TeamStats, cfg: EdgeConfig) -> float | None:
    """P(home wins) for sports without draws, from recency-weighted form + head-to-head."""
    if len(home.recent) < cfg.min_matches or len(away.recent) < cfg.min_matches:
        return None
    pts = {"W": 1.0, "D": 0.5, "L": 0.0}
    f_h = _weighted_mean(home.recent, lambda m: pts[m.outcome_for(home.uid)], cfg.decay)
    f_a = _weighted_mean(away.recent, lambda m: pts[m.outcome_for(away.uid)], cfg.decay)
    if f_h is None or f_a is None:
        return None
    p = 0.5 + 0.5 * (f_h - f_a) + 0.04  # modest generic home-court edge
    if len(home.h2h) >= 3:
        h2h = _weighted_mean(home.h2h, lambda m: pts[m.outcome_for(home.uid)], cfg.decay)
        if h2h is not None:
            p = (1 - cfg.h2h_weight) * p + cfg.h2h_weight * h2h
    return _clamp(p, 0.05, 0.95)


def two_way_outcome_prob(c: Candidate, p_home: float) -> float | None:
    if c.market_id not in ("186", "219", "1", "11"):
        return None
    desc = c.outcome_desc.strip().lower()
    return {"home": p_home, "1": p_home, "away": 1 - p_home, "2": 1 - p_home}.get(desc)


# ------------------------------------------------------------------------ rating
# A de-vigged probability times its own offered odds lands just under 1: the shortfall is the margin.
# That margin genuinely widens with price (around 4.6% at 1.50, around 13% past 4.00), so the floor has
# to clear real long-shot pricing. Below it sits a different problem: every row in the record under 0.70
# is Double Chance between 3.10 and 4.90, reporting a 30-57% margin no book charges. The field is
# describing something other than the combination there, and trusting it invents an enormous edge.
MIN_OVERROUND, MAX_OVERROUND = 0.70, 1.05


def devigged_probability(c: Candidate) -> float | None:
    """SportyBet's margin-free probability for this outcome, or None when the field cannot be trusted."""
    p = c.probability
    if 0 < p < 1 and MIN_OVERROUND <= p * c.odds <= MAX_OVERROUND:
        return p
    return None


def market_probability(c: Candidate) -> float:
    """SportyBet ships a de-vigged `probability` per outcome; fall back to 1/odds if it looks wrong.

    The fallback is the vigged implied probability, not a margin-free one. Anything measuring a margin
    should ask `devigged_probability` instead and treat None as not measured: 1/odds times the odds is
    exactly 1, so a fallback would otherwise report precisely zero edge rather than no answer."""
    p = devigged_probability(c)
    return p if p is not None else 1.0 / c.odds


def rate_candidates(
    cands: list[Candidate],
    stats: StatsClient,
    cfg: EdgeConfig,
    max_matches: int | None = 60,
    details: dict[str, dict] | None = None,
    progress: Callable[[int, int], None] | None = None,
) -> tuple[list[Candidate], dict[str, int]]:
    """Attach market/model probabilities and edge to candidates. Returns (rated, summary counts).

    `details`, if given, is filled per event id with what the model saw (team stats, goal model, ratings), so a
    caller can explain a pick. `progress(done, total)` is called as each fixture's stats arrive.
    """
    cfg.validate()
    by_event: dict[str, list[Candidate]] = {}
    for c in cands:
        by_event.setdefault(c.event_id, []).append(c)

    events = sorted(by_event.values(), key=lambda g: g[0].start_ms)
    if max_matches is not None:
        events = events[:max_matches]

    fixtures: dict[str, tuple[int, int]] = {}
    for group in events:
        h, a = sr_numeric_id(group[0].home_id), sr_numeric_id(group[0].away_id)
        if h and a:
            fixtures[group[0].event_id] = (h, a)

    fetched = (stats.fixtures_stats(list(fixtures.values()), n=cfg.form_games, progress=progress) if progress
               else stats.fixtures_stats(list(fixtures.values()), n=cfg.form_games))
    book = None
    if cfg.ratings_weight > 0:
        from .ratings import RatingsBook, season_for

        book = RatingsBook(stats)
        book.prefetch(s for s in (season_for(h, a) for h, a in fetched.values()) if s)
    now_uts = int(time.time())

    summary = {"events": len(events), "rated": 0, "unrated": 0, "no_model_market": 0}
    out: list[Candidate] = []
    rated_events: set[str] = set()
    for group in events:
        pair = fixtures.get(group[0].event_id)
        home_stats, away_stats = fetched.get(pair, (None, None)) if pair else (None, None)
        model: GoalModel | None = None
        p_home: float | None = None
        is_football = group[0].sport_id in FOOTBALL_SPORTS
        team_ratings = None
        if home_stats and away_stats:
            if is_football:
                xg = book.expected_goals(home_stats, away_stats, now_uts) if book else None
                model = fit_goal_model(home_stats, away_stats, cfg, ratings_xg=xg)
                team_ratings = book.team_ratings(home_stats, away_stats, now_uts) if (book and xg) else None
            else:
                p_home = form_win_prob(home_stats, away_stats, cfg)
        strength = 0.0
        if home_stats and away_stats:
            strength = min(len(home_stats.recent), len(away_stats.recent)) / cfg.form_games
        w = cfg.model_weight * _clamp(strength, 0.0, 1.0)
        if details is not None:
            details[group[0].event_id] = {"home": home_stats, "away": away_stats, "model": model,
                                          "ratings": team_ratings, "strength": strength, "weight": w}

        for c in group:
            p_mkt = market_probability(c)
            p_model: float | None = None
            if model is not None:
                # Calibrated as a whole market, so the probabilities still obey their own axioms.
                p_model = calibrated_outcome_prob(c, model, cfg)
            elif p_home is not None:
                p_model = two_way_outcome_prob(c, p_home)

            if p_model is None:
                if model is not None or p_home is not None:
                    summary["no_model_market"] += 1
                out.append(replace(c, market_prob=p_mkt,
                                   form_home=home_stats.form_string if home_stats else "",
                                   form_away=away_stats.form_string if away_stats else ""))
                continue

            if model is None:
                p_model = cfg.calibrate(p_model)
            blended = w * p_model + (1 - w) * p_mkt
            out.append(replace(
                c,
                market_prob=p_mkt,
                model_prob=p_model,
                edge=blended * c.odds - 1,
                form_home=home_stats.form_string,
                form_away=away_stats.form_string,
            ))
            rated_events.add(c.event_id)

    summary["rated"] = len(rated_events)
    summary["unrated"] = len(events) - len(rated_events)
    return out, summary
