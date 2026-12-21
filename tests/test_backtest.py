import random
import unittest

from booker.backtest import (
    Sample,
    baseline_brier,
    brier,
    calibration_table,
    evaluate,
    finished_matches,
    fit_platt,
    football_samples,
    prior,
)
from booker.edge import EdgeConfig
from booker.stats import MatchResult, TeamStats


def res(mid, h, a, hg, ag, uts):
    return MatchResult(match_id=mid, home_uid=h, away_uid=a, home_goals=hg, away_goals=ag, uts=uts)


class DataTest(unittest.TestCase):
    def test_prior_only_uses_matches_before_kickoff(self):
        hist = [res(3, 1, 2, 1, 0, 300), res(2, 1, 2, 1, 0, 200), res(1, 1, 2, 1, 0, 100)]
        self.assertEqual([m.match_id for m in prior(hist, 250, 10)], [2, 1])
        self.assertEqual([m.match_id for m in prior(hist, 250, 1)], [2])

    def test_finished_matches_dedupes_and_requires_both_histories(self):
        shared = res(10, 1, 2, 2, 2, 500)
        histories = {1: [shared, res(11, 1, 9, 1, 0, 400)], 2: [shared]}
        out = finished_matches(histories, 0, 1000)
        self.assertEqual([m.match_id for m in out], [10])  # 11 dropped: team 9 has no history


class EvalTest(unittest.TestCase):
    def test_football_samples_truth_labels(self):
        cfg = EdgeConfig()
        strong = TeamStats(1, tuple(res(i, 1, 9, 3, 0, 100 - i) for i in range(8)), ())
        weak = TeamStats(2, tuple(res(50 + i, 2, 9, 0, 3, 100 - i) for i in range(8)), ())
        m = res(99, 1, 2, 2, 1, 200)
        samples = football_samples(m, strong, weak, cfg)
        truth = {s.market: s.won for s in samples}
        self.assertTrue(truth["Home"] and truth["1X"] and truth["Over 2.5"] and truth["BTTS Yes"])
        self.assertFalse(truth["Draw"] or truth["Away"] or truth["Under 2.5"] or truth["X2"])
        p = {s.market: s.p for s in samples}
        self.assertGreater(p["Home"], 0.7)

    def test_evaluate_uses_pre_match_history(self):
        cfg = EdgeConfig(min_matches=2, form_games=5)
        # Team 1's later matches (after uts 500) are all heavy losses; only earlier wins should be used.
        hist1 = [res(200 + i, 1, 9, 0, 5, 900 - i) for i in range(5)] + [res(100 + i, 1, 9, 2, 0, 400 - i) for i in range(5)]
        hist2 = [res(300 + i, 2, 9, 1, 1, 400 - i) for i in range(5)]
        target = res(1, 1, 2, 1, 0, 500)
        samples = evaluate([target], {1: hist1, 2: hist2}, cfg, is_football=True)
        p_home = next(s.p for s in samples if s.market == "Home")
        self.assertGreater(p_home, 0.5)


class MetricsTest(unittest.TestCase):
    def test_brier_and_baseline(self):
        s = [Sample(1, 0, "Home", 0.9, True), Sample(2, 0, "Home", 0.9, False)]
        self.assertAlmostEqual(brier(s), (0.01 + 0.81) / 2)
        self.assertAlmostEqual(baseline_brier(s), 0.25)

    def test_calibration_table_buckets(self):
        s = [Sample(i, 0, "Home", 0.75, i % 2 == 0) for i in range(10)]
        rows = calibration_table(s)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["band"], "70%-80%")
        self.assertAlmostEqual(rows[0]["actual"], 0.5)

    def test_platt_shrinks_overconfident_model(self):
        rng = random.Random(1)
        # Model says 85% but the truth is a coin flip -> a should drop well below 1.
        s = [Sample(i, 0, "Home", 0.85, rng.random() < 0.5) for i in range(600)]
        a, b = fit_platt(s)
        cfg = EdgeConfig(calibration=(a, b))
        self.assertLess(cfg.calibrate(0.85), 0.65)

    def test_platt_leaves_calibrated_model_alone(self):
        rng = random.Random(2)
        s = [Sample(i, 0, "Home", p, rng.random() < p) for i, p in enumerate(rng.uniform(0.3, 0.9) for _ in range(2000))]
        a, b = fit_platt(s)
        self.assertAlmostEqual(a, 1.0, delta=0.15)
        self.assertAlmostEqual(b, 0.0, delta=0.15)


if __name__ == "__main__":
    unittest.main()


class PublishTest(unittest.TestCase):
    """The public proof must describe the numbers the site actually shows."""

    def setUp(self):
        import tempfile
        from pathlib import Path

        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.cache = Path(self.dir.name)

    def _report(self):
        return {
            "matches": 537, "predictions": 6444, "from": "2026-10-23", "to": "2026-12-21", "group": "football",
            "overall": {"brier": 0.21, "logLoss": 0.61, "baselineBrier": 0.248},
            "platt": {"a": 0.877, "b": 0.018, "brierAfter": 0.2125},
            "calibration": [{"band": "80%-90%", "n": 643, "predicted": 0.847, "actual": 0.815}],
            "calibrationAfter": [{"band": "80%-90%", "n": 640, "predicted": 0.82, "actual": 0.815}],
            "markets": {"Home": {"n": 537, "hitRate": 0.44, "avgPredicted": 0.44, "verdict": "beats base rate",
                                 "brier": 0.2, "baselineBrier": 0.24}},
        }

    def test_both_calibration_tables_are_published(self):
        from booker import backtest

        backtest.publish(self._report(), self.cache)
        got = backtest.published(self.cache)
        self.assertEqual(got["calibration"][0]["actual"], 0.815)
        self.assertEqual(got["calibrationAfter"][0]["predicted"], 0.82)  # corrected, closer to what happened
        self.assertEqual(got["platt"], {"a": 0.877, "b": 0.018})

    def test_an_older_report_without_the_after_table_still_publishes(self):
        from booker import backtest

        report = self._report()
        del report["calibrationAfter"]
        backtest.publish(report, self.cache)
        self.assertEqual(backtest.published(self.cache)["calibrationAfter"], [])

    def test_republishing_can_keep_the_time_the_test_actually_ran(self):
        from booker import backtest

        backtest.publish(self._report(), self.cache, ran_ms=1_700_000_000_000)
        self.assertEqual(backtest.published(self.cache)["ranMs"], 1_700_000_000_000)


class PerMarketCalibrationTest(unittest.TestCase):
    """One correction for every market fixes the confident end and can spoil the middle. A market only gets
    its own fit when that fit beats both the raw model and the group-wide one on matches it wasn't fitted on."""

    def _samples(self, market, n, said, really, start=0):
        # Alternating wins so the hit rate lands on `really` while the model keeps claiming `said`.
        out = []
        for i in range(n):
            won = (i % 100) < round(really * 100)
            out.append(Sample(match_id=start + i, uts=1_700_000_000 + i, market=market, p=said, won=won))
        return out

    def test_an_overconfident_market_gets_its_own_fit(self):
        from booker.backtest import fit_per_market

        samples = self._samples("Over 2.5", 600, 0.80, 0.60)
        got = fit_per_market(samples, (1.0, 0.0))
        self.assertIn("Over 2.5", got)
        self.assertLess(got["Over 2.5"]["a"], 1.0)  # shrink toward 50%

    def test_a_market_with_too_little_data_is_left_to_the_group_fit(self):
        from booker.backtest import MARKET_MIN_SAMPLES, fit_per_market

        self.assertEqual(fit_per_market(self._samples("Draw", MARKET_MIN_SAMPLES - 1, 0.8, 0.6), (1.0, 0.0)), {})

    def test_an_already_honest_market_is_left_alone(self):
        from booker.backtest import fit_per_market

        # Says 60% and wins 60%: a fit of its own has nothing to gain.
        self.assertNotIn("Home", fit_per_market(self._samples("Home", 600, 0.60, 0.60), (1.0, 0.0)))

    def test_markets_are_fitted_independently(self):
        from booker.backtest import fit_per_market

        samples = self._samples("Over 2.5", 600, 0.80, 0.60) + self._samples("Home", 600, 0.60, 0.60, start=10_000)
        got = fit_per_market(samples, (1.0, 0.0))
        self.assertEqual(sorted(got), ["Over 2.5"])


class CalibrationLoadTest(unittest.TestCase):
    def setUp(self):
        import tempfile
        from pathlib import Path

        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.cache = Path(self.dir.name)

    def _write(self, entry):
        import json

        from booker.edge import CALIBRATION_FILE

        (self.cache / CALIBRATION_FILE).write_text(json.dumps({"football": entry}))

    def test_per_market_fits_are_read_back(self):
        from booker.edge import calibration_for

        self._write({"a": 0.9, "b": 0.01, "markets": {"Over 2.5": {"a": 0.8, "b": 0.02, "n": 500}}})
        ab, markets = calibration_for(self.cache, "football")
        self.assertEqual(ab, (0.9, 0.01))
        self.assertEqual(markets, {"Over 2.5": (0.8, 0.02)})

    def test_a_file_saved_before_per_market_still_loads(self):
        from booker.edge import calibration_for

        self._write({"a": 0.97, "b": 0.004, "matches": 524})
        self.assertEqual(calibration_for(self.cache, "football"), ((0.97, 0.004), {}))

    def test_a_market_without_a_fit_falls_back_to_the_group(self):
        from booker.edge import EdgeConfig

        cfg = EdgeConfig(calibration=(0.9, 0.0), calibration_markets={"Over 2.5": (0.5, 0.0)})
        self.assertAlmostEqual(cfg.calibrate(0.8, "Over 2.5"), cfg.calibrate(0.8, "Over 2.5"))
        self.assertNotAlmostEqual(cfg.calibrate(0.8, "Over 2.5"), cfg.calibrate(0.8, "Draw"))
        self.assertAlmostEqual(cfg.calibrate(0.8, "Draw"), cfg.calibrate(0.8, None))
        self.assertAlmostEqual(cfg.calibrate(0.8, "Over 1.25"), cfg.calibrate(0.8, None))
