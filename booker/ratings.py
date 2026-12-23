"""Opponent-adjusted team ratings, fitted to a whole league season of results.

Ported from the E Correct project (functions/lib/ratings.js). Booker's form model reads each team's last
ten scores at face value, so three goals against a relegation side count the same as three against the
champions. This fits every team in a league at once, so each result is judged against who it came against:

    home goals ~ Poisson(exp(base + attack_home - defence_away + home_adv))
    away goals ~ Poisson(exp(base + attack_away - defence_home))

by weighted maximum likelihood, with the three things that make it behave on a real, ragged season:

- Time decay: a result's weight halves every `half_life_days`, so the fit follows form without forgetting.
- Regularisation: an L2 prior worth `reg` average results pulls thin records toward league average.
- Identifiability: attack and defence are re-centred on zero each iteration (otherwise they drift).

Solved by coordinate Newton steps, which need no learning rate. E Correct tried gradient ascent first
and it collapsed every rating to zero.

Ratings only compare teams in the same league season. A cup tie between two leagues gets none, and
`season_for` returns None for it, rather than a confident number built on incomparable scales.
"""

from __future__ import annotations

import math
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Iterable

from .stats import MatchResult, StatsClient, TeamStats

HALF_LIFE_DAYS = 180
REGULARISATION = 3.0
ITERATIONS = 60
MIN_WEIGHTED_MATCHES = 6.0  # below this a rating isn't evidence
MIN_SEASON_MATCHES = 30     # a season this young can't rate anyone yet


@dataclass(frozen=True)
class TeamRating:
    attack: float
    defence: float
    weighted_matches: float

    @property
    def confident(self) -> bool:
        return self.weighted_matches >= MIN_WEIGHTED_MATCHES


@dataclass(frozen=True)
class Ratings:
    teams: dict[int, TeamRating] = field(default_factory=dict)
    home_advantage: float = 0.0
    base: float = math.log(1.35)
    matches: int = 0

    def expected_goals(self, home: int, away: int, neutral: bool = False) -> tuple[float, float] | None:
        """Expected goals from ratings alone; None when either side is unknown or thinly evidenced."""
        h, a = self.teams.get(home), self.teams.get(away)
        if not h or not a or not h.confident or not a.confident:
            return None
        adv = 0.0 if neutral else self.home_advantage
        return (math.exp(self.base + h.attack - a.defence + adv), math.exp(self.base + a.attack - h.defence))


def _decay(match_uts: int, now_uts: int, half_life_days: float) -> float:
    age_days = (now_uts - match_uts) / 86400
    return 1.0 if age_days < 0 else 0.5 ** (age_days / half_life_days)


def fit_ratings(matches: Iterable[MatchResult], now_uts: int, half_life_days: float = HALF_LIFE_DAYS,
                reg: float = REGULARISATION, iterations: int = ITERATIONS) -> Ratings:
    usable = [m for m in matches if m.uts <= now_uts]
    if not usable:
        return Ratings()
    names = sorted({m.home_uid for m in usable} | {m.away_uid for m in usable})
    idx = {u: i for i, u in enumerate(names)}
    n = len(names)
    attack, defence = [0.0] * n, [0.0] * n
    home_adv = 0.25  # ~1.3 home / 1.1 away goals, the long-run domestic split: start near the answer
    # The intercept is the log scoring rate of an average team away from home. It must be fitted, not fixed
    # at the overall mean, or the optimiser drains home advantage to compensate (E Correct measured this).
    total = sum(m.home_goals + m.away_goals for m in usable)
    base = math.log(max(0.2, total / (len(usable) * 2)))
    w = [_decay(m.uts, now_uts, half_life_days) for m in usable]
    played = [0.0] * n
    for m, wk in zip(usable, w):
        played[idx[m.home_uid]] += wk
        played[idx[m.away_uid]] += wk

    for _ in range(iterations):
        num_a, den_a, num_d, den_d = [0.0] * n, [0.0] * n, [0.0] * n, [0.0] * n
        num_h = den_h = num_b = den_b = 0.0
        for m, wk in zip(usable, w):
            i, j = idx[m.home_uid], idx[m.away_uid]
            adv = 0.0 if m.neutral else home_adv
            lh = math.exp(base + attack[i] - defence[j] + adv)
            la = math.exp(base + attack[j] - defence[i])
            rh, ra = wk * (m.home_goals - lh), wk * (m.away_goals - la)
            num_a[i] += rh; den_a[i] += wk * lh
            num_d[j] -= rh; den_d[j] += wk * lh
            num_a[j] += ra; den_a[j] += wk * la
            num_d[i] -= ra; den_d[i] += wk * la
            if not m.neutral:
                num_h += rh; den_h += wk * lh
            num_b += rh + ra; den_b += wk * (lh + la)
        for k in range(n):
            # Ridge-regularised Newton step: the prior adds curvature and a pull toward zero.
            attack[k] += (num_a[k] - reg * attack[k]) / (den_a[k] + reg)
            defence[k] += (num_d[k] - reg * defence[k]) / (den_d[k] + reg)
        if den_h > 0:
            home_adv = min(0.8, max(-0.2, home_adv + num_h / den_h))
        if den_b > 0:
            base += num_b / den_b
        mean_a, mean_d = sum(attack) / n, sum(defence) / n
        attack = [x - mean_a for x in attack]
        defence = [x - mean_d for x in defence]

    teams = {u: TeamRating(attack[idx[u]], defence[idx[u]], round(played[idx[u]], 2)) for u in names}
    return Ratings(teams, home_adv, base, len(usable))


def season_for(home: TeamStats, away: TeamStats) -> int | None:
    """The league season both teams play in, read off their recent results; None for cross-league ties.

    A team's league is the season it appears in most often in its last games (cup runs are a minority).
    """
    def main_season(t: TeamStats) -> int | None:
        c = Counter(m.season_id for m in t.recent if m.season_id)
        return c.most_common(1)[0][0] if c else None
    sh, sa = main_season(home), main_season(away)
    return sh if sh is not None and sh == sa else None


class RatingsBook:
    """Fetches and fits league seasons on demand. `before_uts` lets the backtest use only earlier results."""

    def __init__(self, stats: StatsClient):
        self.stats = stats
        self._results: dict[int, list[MatchResult]] = {}
        self._fits: dict[tuple[int, int], Ratings] = {}

    def prefetch(self, season_ids: Iterable[int]) -> None:
        todo = [s for s in dict.fromkeys(season_ids) if s not in self._results]
        if not todo:
            return
        with ThreadPoolExecutor(max_workers=self.stats.workers) as pool:
            for sid, res in zip(todo, pool.map(self.stats.season_results, todo)):
                self._results[sid] = res

    def ratings(self, season_id: int, before_uts: int) -> Ratings | None:
        if season_id not in self._results:
            self.prefetch([season_id])
        day = before_uts // 86400  # one fit per season per day is plenty
        key = (season_id, day)
        if key not in self._fits:
            # Only results from before this UTC day: the fit is shared by every match that day, so using
            # "before this kick-off" would let a 12:30 result leak into the 17:30 fit and then into 12:30's.
            day_start = day * 86400
            prior = [m for m in self._results.get(season_id, []) if m.uts < day_start]
            self._fits[key] = fit_ratings(prior, day_start) if len(prior) >= MIN_SEASON_MATCHES else Ratings()
        r = self._fits[key]
        return r if r.matches else None

    def team_ratings(self, home: TeamStats, away: TeamStats, before_uts: int) -> tuple[TeamRating, TeamRating] | None:
        """Both sides' fitted ratings for a same-league fixture, or None."""
        sid = season_for(home, away)
        r = self.ratings(sid, before_uts) if sid is not None else None
        if not r:
            return None
        h, a = r.teams.get(home.uid), r.teams.get(away.uid)
        return (h, a) if h and a and h.confident and a.confident else None

    def expected_goals(self, home: TeamStats, away: TeamStats, before_uts: int,
                       neutral: bool = False) -> tuple[float, float] | None:
        """Expected goals from the league-season ratings. `neutral` drops the home advantage.

        A cup final or an international on neutral ground has no home side, and the fitted advantage is
        worth about a tenth of a goal, so handing it to whoever is listed first is simply wrong."""
        sid = season_for(home, away)
        if sid is None:
            return None
        r = self.ratings(sid, before_uts)
        return r.expected_goals(home.uid, away.uid, neutral=neutral) if r else None
