"""The audit findings, each pinned by the thing that was actually wrong.

Every test here was red on af3a547 before its fix landed, and carries the value it was red at, because a
test that never failed on the broken code is not evidence of anything.

The ones still marked `expectedFailure` are findings whose fix has not landed yet. They are kept here,
failing on purpose, rather than left out and forgotten: drop the decorator when the fix arrives.
"""
import json
import math
import sys
import unittest
from pathlib import Path

def _find_repo():
    for start in (Path(__file__).resolve(), Path.cwd()):
        for cand in (start, *start.parents):
            if (cand / "booker" / "__init__.py").exists():
                return cand
    raise RuntimeError("run this from the sportybooker repo root")


REPO = _find_repo()
sys.path.insert(0, str(REPO))

CACHE = REPO / ".booker_cache"


# --------------------------------------------------------------------- P0-1: penalty shootouts

class PenaltyShootoutsSettleOnNinetyMinutes(unittest.TestCase):
    """Football markets settle on 90 minutes. A 1-1 won 6-5 on penalties is a 1-1 draw."""

    def _raw(self, result, ft):
        return {"_id": 1, "teams": {"home": {"uid": 10}, "away": {"uid": 20}},
                "result": result, "periods": {"ft": ft}, "time": {"uts": 1700000000},
                "_seasonid": 5, "_utid": 1, "_tid": 1}

    def test_penalties_use_the_full_time_score(self):
        from booker.stats import _parse_match
        m = _parse_match(self._raw({"home": 6, "away": 5, "period": "ap"}, {"home": 1, "away": 1}))
        self.assertIsNotNone(m)
        # red at af3a547: 6-5
        self.assertEqual((m.home_goals, m.away_goals), (1, 1))

    def test_extra_time_keeps_its_own_score(self):
        """'ot' is still a real football result for settlement of 90-minute markets: use ft."""
        from booker.stats import _parse_match
        m = _parse_match(self._raw({"home": 3, "away": 2, "period": "ot"}, {"home": 2, "away": 2}))
        self.assertEqual((m.home_goals, m.away_goals), (2, 2))

    def test_a_normal_result_is_untouched(self):
        from booker.stats import _parse_match
        m = _parse_match(self._raw({"home": 2, "away": 1, "period": "ft"}, {"home": 2, "away": 1}))
        self.assertEqual((m.home_goals, m.away_goals), (2, 1))

    def test_every_cached_shootout_parses_to_its_ninety_minute_score(self):
        """The raw feed is allowed to report 6-5 on penalties: that is what happened. What must never
        happen is booker reading it as six goals. This walks the real cache rather than a fixture."""
        from booker.stats import _parse_match
        if not CACHE.exists():
            self.skipTest("no cache locally")
        checked = wrong = 0

        def walk(o):
            nonlocal checked, wrong
            if isinstance(o, dict):
                r = o.get("result")
                if isinstance(r, dict) and r.get("home") is not None and o.get("_id") and o.get("teams"):
                    ft = (o.get("periods") or {}).get("ft") or {}
                    if ft and (ft.get("home") != r.get("home") or ft.get("away") != r.get("away")):
                        m = _parse_match(o)
                        if m is not None:
                            checked += 1
                            if (m.home_goals, m.away_goals) != (ft["home"], ft["away"]):
                                wrong += 1
                for v in o.values():
                    walk(v)
            elif isinstance(o, list):
                for v in o:
                    walk(v)

        for f in CACHE.rglob("*.json"):
            try:
                walk(json.loads(f.read_text()))
            except Exception:
                pass
        if not checked:
            self.skipTest("no shootouts in the cache to check")
        # red at af3a547: every one of them parsed to the shootout total
        self.assertEqual(wrong, 0, f"{wrong} of {checked} cached shootouts still parse to the wrong score")


# ------------------------------------------------------------------ P0-2: the network collapsed

def _feature_sensitivity(net, anchor=0.5):
    """How much the net's output moves when each feature is driven hard, one at a time."""
    base = [0.0] * len(net.w1[0])
    p0 = net.predict(base, anchor)
    worst = 0.0
    for i in range(len(base)):
        for v in (-3.0, 3.0):
            x = list(base)
            x[i] = v
            worst = max(worst, abs(net.predict(x, anchor) - p0))
    return worst


class TheNetworkMustActuallyUseItsFeatures(unittest.TestCase):

    @unittest.expectedFailure
    def test_a_saved_net_that_claims_to_help_is_not_a_constant(self):
        from booker import nn
        net, _meta = nn.load(CACHE)
        if net is None:
            self.skipTest("nothing fitted locally")
        state = json.loads((CACHE / "rl.json").read_text()) if (CACHE / "rl.json").exists() else {}
        if not ((state.get("net") or {}).get("helps")):
            self.skipTest("saved net is not flagged as helping, so it cannot be switched on")
        # red at af3a547: 4.18e-10
        self.assertGreater(_feature_sensitivity(net), 1e-3,
                           "trained net ignores all 12 features: it is sigmoid(book_logit + c)")

    @unittest.expectedFailure
    def test_input_weights_are_not_all_dead(self):
        from booker import nn
        net, _meta = nn.load(CACHE)
        if net is None:
            self.skipTest("nothing fitted locally")
        peak = max(abs(v) for row in net.w1 for v in row)
        # red at af3a547: 0.00375
        self.assertGreater(peak, 0.01, "every input weight has decayed to zero")

    @unittest.expectedFailure
    def test_hidden_units_are_not_all_saturated(self):
        from booker import nn
        net, _meta = nn.load(CACHE)
        if net is None:
            self.skipTest("nothing fitted locally")
        # A tanh unit only learns where 1 - tanh^2 is meaningfully non-zero.
        slopes = [1 - math.tanh(b) ** 2 for b in net.b1]
        live = [g for g in slopes if g > 0.05]
        # red at af3a547: biggest slope is 0.0036, so 0 of 8 can learn
        self.assertGreater(len(live), 0,
                           f"every hidden tanh is pinned flat (max slope {max(slopes):.5f})")

    @unittest.expectedFailure
    def test_the_threshold_is_not_just_an_odds_filter(self):
        """A constant logit shift turns the threshold into 'odds shorter than X', which is not a model."""
        from booker import nn
        net, _meta = nn.load(CACHE)
        if net is None:
            self.skipTest("nothing fitted locally")
        shifts = []
        for bp in (0.2, 0.4, 0.6, 0.8):
            anchor = math.log(bp / (1 - bp))
            for seed in range(6):
                x = [((seed * 7 + i * 3) % 11 - 5) / 2.0 for i in range(len(net.w1[0]))]
                p = net.predict(x, anchor)
                shifts.append(math.log(p / (1 - p)) - anchor)
        # red at af3a547: spread 1.03e-08
        self.assertGreater(max(shifts) - min(shifts), 1e-3,
                           "the net applies one constant shift to every market and price")


# ----------------------------------------------------------- P0-3: goals.py gradient and baseline

class GoalsGradientMatchesTheLoss(unittest.TestCase):
    """The same numerical check that caught the sign error in nn.py."""

    def _net(self, inputs=22, hidden=4):
        import random

        from booker.goals import GoalsNet
        rng = random.Random(3)
        net = GoalsNet.new(inputs, hidden, rng, (1.4, 1.2))
        net.mean, net.std = [0.0] * inputs, [1.0] * inputs
        return net

    def test_forward_reports_the_true_slope_of_the_rate(self):
        """d(rate)/d(raw) must match a numerical derivative taken through the real forward pass."""
        net = self._net()
        x = [0.3] * len(net.w1[0])
        x[15] = 0.0                      # no ratings, so form_rates takes the plain path
        _, _, _, _, slopes = net.forward(x)
        h = 1e-6
        for side in (0, 1):
            keep = net.b2[side]
            net.b2[side] = keep + h
            up = net.forward(x)[side]
            net.b2[side] = keep - h
            dn = net.forward(x)[side]
            net.b2[side] = keep
            numeric = (up - dn) / (2 * h)
            self.assertAlmostEqual(slopes[side], numeric, places=5,
                                   msg=f"side {side}: reported {slopes[side]:.6f} vs numeric {numeric:.6f}")

    def test_gradient_of_the_deviance_is_correct(self):
        """The full chain rule, taken through the shipped forward pass rather than a copy of it."""
        from booker.goals import poisson_deviance
        net = self._net()
        x = [0.3] * len(net.w1[0])
        x[15] = 0.0
        goals_seen = (2, 1)
        lh, la, _, _, slopes = net.forward(x)
        for side, (rate, k) in enumerate(((lh, goals_seen[0]), (la, goals_seen[1]))):
            coded = 2.0 * (1.0 - k / max(rate, 1e-9)) * slopes[side]
            h = 1e-6
            keep = net.b2[side]
            net.b2[side] = keep + h
            up = poisson_deviance(net.forward(x)[side], k)
            net.b2[side] = keep - h
            dn = poisson_deviance(net.forward(x)[side], k)
            net.b2[side] = keep
            numeric = (up - dn) / (2 * h)
            # red at af3a547: the coded gradient was numeric * rate
            self.assertAlmostEqual(coded, numeric, places=4,
                                   msg=f"side {side}: analytic {coded:.6f} vs numeric {numeric:.6f}")


class GoalsBaselineIsTheLeagueAverage(unittest.TestCase):

    def test_reported_baseline_does_not_depend_on_shuffle_order(self):
        """`deviance_base` is 'predicting the league average every time', so the seed cannot change it."""
        from booker import goals, harvest
        path = CACHE / "matches.jsonl"
        if not path.exists():
            self.skipTest("no harvest locally")
        rows = harvest.load(CACHE)
        if not rows or len(rows) < 600:
            self.skipTest("harvest too small")
        a = goals.train(rows, epochs=5, seed=11)[1]
        b = goals.train(rows, epochs=5, seed=99)[1]
        if a is None or b is None:
            self.skipTest("train returned nothing")
        # red at af3a547: differs, because `base` is overwritten per-sample in the training loop
        self.assertAlmostEqual(a.deviance_base, b.deviance_base, places=6,
                               msg="the league-average baseline moved when only the shuffle changed")


# --------------------------------------------------------------- P0-4: cron prunes the artifacts

class LearnedArtifactsSurviveTheCron(unittest.TestCase):

    def test_every_model_artifact_is_kept(self):
        from booker.web import KEEP_FILES
        needed = [".booker_cache/nn.json", ".booker_cache/policy.json", ".booker_cache/rl.json",
                  ".booker_cache/goals.json", ".booker_cache/matches.jsonl",
                  ".booker_cache/backtest_published.json", ".booker_cache/motivated_calibration.json"]
        missing = [p for p in needed if p not in KEEP_FILES]
        # red at af3a547: all six missing, so /api/cron/tick deletes them after 24h
        self.assertEqual(missing, [], f"cron prunes these after 24h: {missing}")


# --------------------------------------------------- P0-5: risk appetite never reaches the ranking

class RiskAppetiteChangesTheRanking(unittest.TestCase):

    def test_payout_hunting_is_not_just_edge_ranking(self):
        """log(p) + log(odds) == log(p*odds) == log(1+edge). Two equal-edge picks must not tie."""
        from booker.service import risk_score_fn
        fn = risk_score_fn("gluttony") or risk_score_fn("greed")
        if fn is None:
            self.skipTest("no payout appetite exposed")

        class C:
            def __init__(self, p, o):
                self.win_prob, self.odds, self.score, self.start_ms = p, o, 0.0, 0

        short, long_ = C(0.80, 1.35), C(0.30, 3.60)   # both edge = +8%
        # red at af3a547: identical scores, so appetite cannot prefer the bigger payout
        self.assertGreater(fn(long_), fn(short),
                           "payout appetite ranks a 3.60 and a 1.35 of equal edge the same")


# ----------------------------------------------------------- P0/P1: calibration breaks the simplex

class CalibrationKeepsProbabilitiesCoherent(unittest.TestCase):

    def _cfg(self, ab=(0.877, 0.018)):
        import dataclasses

        from booker.edge import EdgeConfig
        return dataclasses.replace(EdgeConfig(), calibration=ab)

    def test_a_three_way_market_still_sums_to_one(self):
        from booker.edge import _temper
        for trip in ((0.60, 0.25, 0.15), (0.45, 0.27, 0.28), (0.75, 0.15, 0.10)):
            out = _temper(trip, 0.877)
            # red at af3a547: 1.054 / 1.067 / 1.038
            self.assertAlmostEqual(sum(out), 1.0, places=9,
                                   msg=f"{trip} calibrates to sum {sum(out):.6f}")

    def test_complementary_pairs_stay_complementary(self):
        from booker.edge import _temper
        for p in (0.35, 0.5, 0.62, 0.78):
            over, under = _temper((p, 1 - p), 0.877)
            self.assertAlmostEqual(over + under, 1.0, places=9,
                                   msg=f"P(Over)={over:.4f} + P(Under)={under:.4f}")

    def test_calibration_never_creates_probability(self):
        """Shrinking a three-way market toward its 1/3 neutral point is fine. Inventing mass is not.

        Under the old per-outcome sigmoid an underdog gained 3.2 points and nobody paid for it: the
        triple summed to 1.054. Tempering moves the same mass around without minting any."""
        from booker.edge import _temper
        before = (0.60, 0.25, 0.15)
        after = _temper(before, 0.877)
        self.assertAlmostEqual(sum(after), sum(before), places=9)
        # the underdog may rise, but only out of the favourite's pocket
        self.assertGreater(after[2], before[2])
        self.assertLess(after[0], before[0])
        self.assertAlmostEqual((after[1] - before[1]) + (after[2] - before[2]),
                               before[0] - after[0], places=9)


# --------------------------------------------------------- P1: de-vigged price sanity has no floor

class MarketProbabilityIsSane(unittest.TestCase):

    class _C:
        def __init__(self, probability, odds):
            self.probability, self.odds = probability, odds

    def test_a_corrupted_probability_field_is_rejected(self):
        """p*odds near 1 is a sane book. 0.43 is corrupted, and trusting it fabricates a huge edge."""
        from booker.edge import market_probability
        # Seen in history.db on Double Chance: p*odds as low as 0.432.
        got = market_probability(self._C(0.0938, 4.60))   # the worst Double Chance row on record
        # red at af3a547: returns 0.30, implying +39 points of edge against a true 0.694
        self.assertAlmostEqual(got, 1 / 4.60, places=3,
                               msg=f"trusted a probability field with overround {0.0938 * 4.60:.3f}")

    def test_a_sane_probability_field_is_still_trusted(self):
        from booker.edge import market_probability
        self.assertAlmostEqual(market_probability(self._C(0.70, 1.44)), 0.70, places=6)

    def test_real_long_shot_margin_is_still_trusted(self):
        """Margin genuinely widens with price; a 13% margin at 4.00 is the book working normally."""
        from booker.edge import market_probability
        self.assertAlmostEqual(market_probability(self._C(0.2165, 4.00)), 0.2165, places=6)


if __name__ == "__main__":
    unittest.main(verbosity=2)


# ------------------------------------------------- P1: the yardstick, before trusting any measurement

class PooledBaselineIsNotACoinFlip(unittest.TestCase):

    def _samples(self):
        from booker.backtest import Sample
        out = []
        # Three markets whose base rates are nothing like each other, which is the real situation.
        for i in range(100):
            out.append(Sample(i, 1000 + i, "Draw", 0.26, i < 26))
            out.append(Sample(i, 1000 + i, "Over 1.5", 0.78, i < 78))
            out.append(Sample(i, 1000 + i, "Under 4.5", 0.85, i < 85))
        return out

    def test_pooling_markets_first_invents_a_fifty_fifty_market(self):
        from booker.backtest import baseline_brier, pooled_baseline_brier
        s = self._samples()
        flat, pooled = baseline_brier(s), pooled_baseline_brier(s)
        # Pooling gives a fictional market near a coin flip, whose baseline is close to 0.25
        self.assertGreater(flat, 0.22)
        # Each market against its own base rate is a far harder bar
        self.assertLess(pooled, 0.20)
        self.assertLess(pooled, flat)

    def test_skill_score_is_signed_against_the_pooled_baseline(self):
        from booker.backtest import Sample, skill_score
        perfect = [Sample(i, i, "Draw", 1.0 if i < 26 else 0.0, i < 26) for i in range(100)]
        self.assertAlmostEqual(skill_score(perfect), 1.0, places=6)
        useless = [Sample(i, i, "Draw", 0.26, i < 26) for i in range(100)]
        self.assertAlmostEqual(skill_score(useless), 0.0, places=6)


class SplitsNeverCutAMatchInHalf(unittest.TestCase):

    def test_no_match_appears_on_both_sides(self):
        from booker.backtest import Sample, split_by_match
        samples = [Sample(mid, 1000 + mid, f"m{k}", 0.5, k % 2 == 0)
                   for mid in range(40) for k in range(12)]
        train, test = split_by_match(samples)
        self.assertTrue(train and test)
        overlap = {s.match_id for s in train} & {s.match_id for s in test}
        # red before the fix: slicing the row list straddled every boundary match
        self.assertEqual(overlap, set(), f"{len(overlap)} matches span the split")

    def test_the_split_is_in_time_order(self):
        from booker.backtest import Sample, split_by_match
        samples = [Sample(mid, 1000 + mid, "m", 0.5, True) for mid in range(40) for _ in range(5)]
        train, test = split_by_match(samples)
        self.assertLessEqual(max(s.uts for s in train), min(s.uts for s in test))


class SignificanceIsClusteredByMatch(unittest.TestCase):

    def _legs(self, matches, per_match, win_frac, expected):
        from booker.history import LOST, WON
        out = []
        for m in range(matches):
            won = m < int(matches * win_frac)      # every market in a match shares the result
            for _ in range(per_match):
                out.append({"event_id": f"e{m}", "result": WON if won else LOST,
                            "expected": expected, "odds": 2.0, "units": 0.0})
        return out

    def test_correlated_markets_do_not_count_as_separate_trials(self):
        from booker import performance
        c = performance._clustered(self._legs(158, 19, 0.20, 0.35))
        self.assertEqual(c["clusters"], 158)
        self.assertEqual(c["n"], 158 * 19)
        naive = math.sqrt(0.35 * 0.65 / c["n"])
        # red before the fix: the error bar was this many times too small
        self.assertGreater(c["se"] / naive, 3.0)

    def test_a_handful_of_matches_cannot_prove_anything(self):
        from booker import performance
        row = performance._row("x", self._legs(8, 19, 0.20, 0.35))
        self.assertEqual(row["clusters"], 8)
        # 152 rows looks like plenty until you notice it is eight games
        self.assertFalse(row["significant"])

    def test_enough_matches_can_still_prove_something(self):
        from booker import performance
        row = performance._row("x", self._legs(200, 3, 0.20, 0.60))
        self.assertEqual(row["clusters"], 200)
        self.assertTrue(row["significant"])


class ClosingLineValueTakesTheMarginOut(unittest.TestCase):
    """Beating a vigged close by two points on a book taking seven is still a losing bet."""

    def _db(self):
        import tempfile
        import time

        from booker import prices
        path = Path(tempfile.mkdtemp()) / "t.db"
        return prices, path, int(time.time() * 1000)

    def test_a_margin_free_probability_is_stored_with_the_price(self):
        prices, path, now = self._db()
        with prices._db(path) as con:
            con.execute("INSERT INTO feed (event_id, market_id, outcome_id, specifier, at_ms, status, start_ms)"
                        " VALUES ('e1','1','1','',?, 'published', ?)", (now, now + 3_600_000))
        k = prices.key("e1", "1", "", "1")
        prices.record_prices({k: 2.0}, {"e1": now + 3_600_000}, path=path, now_ms=now, novig_map={k: 0.4543})
        with prices._db(path) as con:
            row = con.execute("SELECT odds, novig FROM prices").fetchone()
        self.assertAlmostEqual(row["novig"], 0.4543, places=6)

    def test_not_measured_is_null_rather_than_zero_edge(self):
        """1/odds times the odds is exactly 1, so a fallback would report a flat zero edge forever."""
        prices, path, now = self._db()
        with prices._db(path) as con:
            con.execute("INSERT INTO feed (event_id, market_id, outcome_id, specifier, at_ms, status, start_ms)"
                        " VALUES ('e1','1','1','',?, 'published', ?)", (now, now + 3_600_000))
        k = prices.key("e1", "1", "", "1")
        prices.record_prices({k: 2.0}, {"e1": now + 3_600_000}, path=path, now_ms=now)
        with prices._db(path) as con:
            row = con.execute("SELECT novig FROM prices").fetchone()
        self.assertIsNone(row["novig"])

    def test_the_fallback_never_reaches_the_margin_free_field(self):
        from booker.edge import devigged_probability, market_probability

        class C:
            def __init__(self, probability, odds):
                self.probability, self.odds = probability, odds

        bad = C(0.0938, 4.60)                       # the worst Double Chance row on record
        self.assertIsNone(devigged_probability(bad))
        self.assertAlmostEqual(market_probability(bad), 1 / 4.60, places=6)
        good = C(0.4543, 2.00)
        self.assertAlmostEqual(devigged_probability(good), 0.4543, places=6)


class StakingLimitsLiveInOnePlace(unittest.TestCase):
    """The browser applies these too; they must agree, or the API tells one story and the UI another."""

    def test_a_relaxed_slip_is_staked_at_nothing(self):
        from booker import risk
        limits = risk.stake_limits(risk.resolve("gluttony"), legs=1, relaxed=True)
        self.assertEqual(limits["kellyFraction"], 0.0)
        self.assertEqual(limits["maxStakePct"], 0.0)

    def test_a_parlay_is_halved_and_capped_at_two_percent(self):
        from booker import risk
        level = risk.resolve("gluttony")                 # the most aggressive level there is
        single = risk.stake_limits(level, legs=1)
        parlay = risk.stake_limits(level, legs=4)
        self.assertEqual(parlay["kellyFraction"], single["kellyFraction"] * 0.5)
        self.assertLessEqual(parlay["maxStakePct"], 0.02)
        self.assertLess(parlay["maxStakePct"], single["maxStakePct"])

    def test_every_level_is_only_ever_reduced(self):
        from booker import risk
        for key in risk.LEVELS:
            level = risk.resolve(key)
            for legs in (1, 2, 5):
                limits = risk.stake_limits(level, legs=legs)
                self.assertLessEqual(limits["kellyFraction"], level.kelly_fraction, key)
                self.assertLessEqual(limits["maxStakePct"], level.max_stake_pct, key)

    def test_concurrent_singles_are_held_to_ten_percent(self):
        from booker import risk
        level = risk.resolve("gluttony")
        self.assertLessEqual(risk.concurrent_cap(level, 6), 0.10)
        self.assertEqual(risk.concurrent_cap(level, 1), level.max_stake_pct)


class TheHarvestDescribesWhatTheScannerSees(unittest.TestCase):

    def test_recency_decay_matches_the_live_model(self):
        """Training on a different decay describes the same team two ways: train/serve skew by another name."""
        from booker.edge import EdgeConfig
        from booker.harvest import DECAY
        self.assertAlmostEqual(DECAY, EdgeConfig().decay, places=9)

    def test_head_to_head_columns_are_not_dead(self):
        """h2h_goals and h2h_n were zero for all 4,308 rows, so two of twenty-two features carried nothing."""
        from booker.harvest import FEATURE_NAMES, harvest
        from booker.stats import MatchResult

        def m(mid, h, a, hg, ag, uts):
            return MatchResult(match_id=mid, home_uid=h, away_uid=a, home_goals=hg, away_goals=ag, uts=uts)

        past = [m(i, 1, 2, 2, 1, 1000 + i * 100) for i in range(6)]
        target = m(99, 1, 2, 0, 0, 9000)
        histories = {1: past + [target], 2: past + [target]}
        rows = harvest([target], histories, h2h_lookup=lambda h, a: past)
        self.assertTrue(rows)
        n_idx = FEATURE_NAMES.index("h2h_n")
        goals_idx = FEATURE_NAMES.index("h2h_goals")
        self.assertGreater(rows[0].x[n_idx], 0.0, "h2h_n is still zero")
        self.assertGreater(rows[0].x[goals_idx], 0.0, "h2h_goals is still zero")


class TeamNewsLooksAtBothTeams(unittest.TestCase):

    def test_both_sides_get_their_own_search(self):
        """It used to search the fixture plus the away team, so a home injury was found only by luck."""
        import inspect

        from booker import ai
        src = inspect.getsource(ai)
        self.assertIn("{home} team news injuries lineup vs {away}", src)
        self.assertIn("{away} team news injuries lineup vs {home}", src)

    def test_the_relevance_model_gets_time_to_wake_up(self):
        from booker.ai import RELEVANCE_TIMEOUT
        self.assertGreaterEqual(RELEVANCE_TIMEOUT, 3.0)


class NeutralGroundHasNoHomeTeam(unittest.TestCase):

    def test_the_ratings_book_passes_neutral_through(self):
        """A cup final on neutral ground was handing a tenth of a goal to whoever was listed first."""
        import inspect

        from booker.ratings import RatingsBook
        sig = inspect.signature(RatingsBook.expected_goals)
        self.assertIn("neutral", sig.parameters)
        src = inspect.getsource(RatingsBook.expected_goals)
        self.assertIn("neutral=neutral", src)

    def test_an_unvalidated_motivation_boost_is_off_by_default(self):
        from booker.edge import EdgeConfig as LiveConfig
        from booker.motivated.model import EdgeConfig as MotivatedConfig
        self.assertEqual(LiveConfig().motivation_boost, 0.0)
        self.assertEqual(MotivatedConfig().motivation_boost, 0.0)
