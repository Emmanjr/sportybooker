import math
import random
import unittest

from booker.edge import EdgeConfig, fit_goal_model
from booker.ratings import MIN_SEASON_MATCHES, Ratings, RatingsBook, TeamRating, fit_ratings, season_for
from booker.stats import MatchResult, TeamStats

NOW = 1_800_000_000
DAY = 86400


def _poisson(rng: random.Random, lam: float) -> int:
    # Knuth: fine for the small rates football produces
    L, k, p = math.exp(-lam), 0, 1.0
    while True:
        p *= rng.random()
        if p <= L:
            return k
        k += 1


def synthetic_season(strength: dict[int, tuple[float, float]], home_adv=0.3, base=0.1, rounds=4, seed=1):
    """Double round-robin `rounds` times over, scored from known attack/defence."""
    rng = random.Random(seed)
    teams, out, mid, t = list(strength), [], 1, NOW - 200 * DAY
    for _ in range(rounds):
        for h in teams:
            for a in teams:
                if h == a:
                    continue
                lh = math.exp(base + strength[h][0] - strength[a][1] + home_adv)
                la = math.exp(base + strength[a][0] - strength[h][1])
                out.append(MatchResult(mid, h, a, _poisson(rng, lh), _poisson(rng, la), t, season_id=9))
                mid += 1
                t += 3600
    return out


class FitTests(unittest.TestCase):
    def test_recovers_known_strengths_and_home_advantage(self):
        truth = {1: (0.5, 0.3), 2: (0.2, 0.1), 3: (0.0, 0.0), 4: (-0.3, -0.1), 5: (-0.4, -0.3)}
        r = fit_ratings(synthetic_season(truth), NOW, half_life_days=10_000, reg=0.5)
        order = sorted(r.teams, key=lambda u: -(r.teams[u].attack + r.teams[u].defence))
        self.assertEqual(order, [1, 2, 3, 4, 5])
        self.assertAlmostEqual(r.home_advantage, 0.3, delta=0.1)
        self.assertAlmostEqual(r.teams[1].attack - r.teams[5].attack, 0.9, delta=0.25)

    def test_opponent_adjustment(self):
        # Team 7 scored 3 against the worst defence; team 8 scored 3 against the best one.
        # Raw goals are equal; the ratings must rate 8's attack higher.
        truth = {1: (0.0, 0.6), 2: (0.0, -0.6), 3: (0.0, 0.0), 4: (0.0, 0.0)}
        season = synthetic_season(truth, rounds=3)
        season += [MatchResult(900, 7, 2, 3, 1, NOW - DAY, season_id=9), MatchResult(901, 8, 1, 3, 1, NOW - DAY, season_id=9)]
        r = fit_ratings(season, NOW, reg=1.0)
        self.assertGreater(r.teams[8].attack, r.teams[7].attack)

    def test_thin_records_are_not_confident(self):
        truth = {1: (0.0, 0.0), 2: (0.0, 0.0), 3: (0.0, 0.0)}
        season = synthetic_season(truth, rounds=4) + [MatchResult(999, 50, 1, 9, 0, NOW - DAY, season_id=9)]
        r = fit_ratings(season, NOW)
        self.assertFalse(r.teams[50].confident)
        self.assertIsNone(r.expected_goals(50, 1))
        self.assertIsNotNone(r.expected_goals(1, 2))

    def test_empty(self):
        self.assertEqual(fit_ratings([], NOW).matches, 0)


class SeasonTests(unittest.TestCase):
    def _team(self, uid, seasons):
        return TeamStats(uid, tuple(MatchResult(i, uid, 99, 1, 0, NOW - i * DAY, season_id=s) for i, s in enumerate(seasons)), ())

    def test_same_league_and_cross_league(self):
        a = self._team(1, [10, 10, 10, 77])   # league 10 plus a cup game
        b = self._team(2, [10, 10, 55, 10])
        c = self._team(3, [20, 20, 20, 77])
        self.assertEqual(season_for(a, b), 10)
        self.assertIsNone(season_for(a, c))  # different leagues: ratings aren't comparable


class BookTests(unittest.TestCase):
    def test_backtest_never_sees_the_future(self):
        truth = {1: (0.4, 0.2), 2: (0.0, 0.0), 3: (-0.4, -0.2)}
        season = synthetic_season(truth, rounds=6)

        class FakeStats:
            workers = 2

            def season_results(self, sid):
                return season if sid == 9 else []

        book = RatingsBook(FakeStats())
        early = season[MIN_SEASON_MATCHES - 5].uts  # too few results before this point
        self.assertIsNone(book.ratings(9, early))
        self.assertIsNotNone(book.ratings(9, NOW))

    def test_same_day_results_never_leak_into_that_days_fit(self):
        truth = {1: (0.4, 0.2), 2: (0.0, 0.0), 3: (-0.4, -0.2)}
        season = synthetic_season(truth, rounds=6)
        late = max(m.uts for m in season)
        day_start = late // 86400 * 86400

        class FakeStats:
            workers = 2

            def season_results(self, sid):
                return season

        evening = RatingsBook(FakeStats()).ratings(9, late)
        morning = RatingsBook(FakeStats()).ratings(9, day_start + 1)
        self.assertEqual(evening, morning)  # the same fit whichever match of the day asks first


class BlendTests(unittest.TestCase):
    def _stats(self, uid, gf, ga):
        return TeamStats(uid, tuple(MatchResult(i, uid, 99, gf, ga, NOW - i * DAY) for i in range(10)), ())

    def test_weight_zero_ignores_ratings_and_one_uses_them(self):
        h, a = self._stats(1, 2, 1), self._stats(2, 1, 1)
        base = fit_goal_model(h, a, EdgeConfig())
        off = fit_goal_model(h, a, EdgeConfig(ratings_weight=0.0), ratings_xg=(3.0, 0.5))
        full = fit_goal_model(h, a, EdgeConfig(ratings_weight=1.0), ratings_xg=(3.0, 0.5))
        half = fit_goal_model(h, a, EdgeConfig(ratings_weight=0.5), ratings_xg=(3.0, 0.5))
        self.assertEqual((off.lam_home, off.lam_away), (base.lam_home, base.lam_away))
        self.assertAlmostEqual(full.lam_home, 3.0)
        # Arithmetic, not geometric: these are expected counts, and a geometric mean of two rates that
        # disagree always sits below their average, which shaded every match total downward.
        self.assertAlmostEqual(half.lam_home, (base.lam_home + 3.0) / 2)
        self.assertGreater(half.lam_home, math.sqrt(base.lam_home * 3.0))


if __name__ == "__main__":
    unittest.main()
