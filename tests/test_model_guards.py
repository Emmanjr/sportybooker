import unittest

from booker.edge import MAX_CREDIBLE_EDGE, MAX_MODEL_GAP, EdgeConfig, GoalModel, anomaly, drop_anomalies
from booker.selector import Candidate


def rated(edge, model, book):
    return Candidate(
        event_id="e", home="A", away="B", tournament="T", start_ms=0, market_id="10", market_name="Double Chance",
        specifier="", outcome_id="9", outcome_desc="Home or Draw", odds=1.5, probability=book,
        market_prob=book, model_prob=model, edge=edge,
    )


class DixonColesTest(unittest.TestCase):
    def test_grid_still_sums_to_one_and_draws_rise(self):
        plain, dc = GoalModel(1.4, 1.1, 10, 0.0), GoalModel(1.4, 1.1, 10, -0.10)
        self.assertAlmostEqual(sum(map(sum, dc.matrix())), sum(map(sum, plain.matrix())), places=12)
        self.assertGreater(dc.outcomes()["draw"], plain.outcomes()["draw"])
        # totals lines beyond the four corrected scores are untouched
        self.assertAlmostEqual(dc.over_under(2.5)[0], plain.over_under(2.5)[0], places=12)

    def test_default_config_uses_the_correction(self):
        self.assertEqual(EdgeConfig().dc_rho, -0.10)


class AnomalyTest(unittest.TestCase):
    def test_credible_pick_passes(self):
        self.assertIsNone(anomaly(rated(0.05, 0.75, 0.65)))
        self.assertIsNone(anomaly(rated(None, None, 0.65)))

    def test_edge_cap(self):
        self.assertIn("edge", anomaly(rated(MAX_CREDIBLE_EDGE + 0.01, 0.80, 0.70)))

    def test_model_gap_cap(self):
        self.assertIn("gap", anomaly(rated(0.12, 0.655 + MAX_MODEL_GAP + 0.01, 0.655)))

    def test_drop_anomalies_logs_once(self):
        logs = []
        kept = drop_anomalies([rated(0.05, 0.7, 0.65), rated(0.3, 0.9, 0.6)], logs.append)
        self.assertEqual(len(kept), 1)
        self.assertEqual(len(logs), 1)


if __name__ == "__main__":
    unittest.main()
