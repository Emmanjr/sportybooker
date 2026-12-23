"""The learned layer: features, the network, the policy, and the promise that none of it can loosen a rule."""
import math
import unittest

from booker import features as F
from booker import learn, nn


def row(edge=0.07, odds=2.0, result="won", model=0.6, book=0.5, market_id="18",
        market="Over/Under (2.5)", start_ms=1_000, specifier="total=2.5"):
    return {"edge": edge, "odds": odds, "result": result, "model_prob": model, "book_prob": book,
            "market_id": market_id, "market": market, "start_ms": start_ms, "specifier": specifier}


class Features(unittest.TestCase):
    def test_a_candidate_and_a_logged_row_give_the_same_vector(self):
        """Train/serve skew would be invisible and fatal, so the two doors must agree exactly."""
        class C:
            model_prob, market_prob, odds = 0.6, 0.5, 2.0
            market_id, market_name, specifier = "18", "Over/Under (2.5)", "total=2.5"

        self.assertEqual(F.vector(F.Shot.from_row(row())), F.vector(F.Shot.from_candidate(C())))

    def test_a_row_without_a_model_price_has_no_vector(self):
        self.assertIsNone(F.Shot.from_row(row(model=None)))
        self.assertIsNone(F.Shot.from_row(row(book=None)))
        self.assertIsNone(F.Shot.from_row(row(odds=1.0)))

    def test_outer_goal_lines_are_marked(self):
        self.assertTrue(F.Shot.from_row(row(specifier="total=4.5")).outer_total)
        self.assertFalse(F.Shot.from_row(row(specifier="total=2.5")).outer_total)

    def test_a_void_leg_is_not_a_win_or_a_loss(self):
        self.assertIsNone(F.label("void"))
        self.assertEqual(F.units("void", 2.0), 0.0)

    def test_units_are_what_the_pick_actually_returned(self):
        self.assertAlmostEqual(F.units("won", 2.5), 1.5)
        self.assertEqual(F.units("lost", 2.5), -1.0)

    def test_the_dataset_comes_back_in_kick_off_order(self):
        """Every split downstream is a split in time; out of order they would all leak."""
        rows = [row(start_ms=300), row(start_ms=100), row(start_ms=200)]
        _, _, kept = F.dataset(rows)
        self.assertEqual([r["start_ms"] for r in kept], [100, 200, 300])


class Network(unittest.TestCase):
    def test_an_untrained_network_is_exactly_the_market(self):
        """It is a correction, so with no weights it must add nothing at all."""
        net = nn.Net.new(len(F.FEATURE_NAMES), 6, __import__("random").Random(1))
        x = F.vector(F.Shot.from_row(row()))
        for book in (0.2, 0.5, 0.85):
            self.assertAlmostEqual(net.predict(x, nn._logit_p(book)), book, places=6)

    def test_it_can_never_move_the_price_further_than_the_cap(self):
        net = nn.Net.new(len(F.FEATURE_NAMES), 4, __import__("random").Random(2))
        net.w2 = [1e6] * net.hidden  # a fit gone berserk
        net.b2 = 1e6
        x = F.vector(F.Shot.from_row(row()))
        p = net.predict(x, nn._logit_p(0.5))
        self.assertLessEqual(p, 1 / (1 + math.exp(-nn.MAX_SHIFT)) + 1e-9)

    def test_being_wrong_costs_more_than_being_right_pays(self):
        """The whole point of the loss: a confident miss has to hurt."""
        confident_right = nn.focal_loss(0.9, 1.0)
        confident_wrong = nn.focal_loss(0.9, 0.0)
        self.assertGreater(confident_wrong, confident_right * 10)

    def test_a_confident_mistake_costs_more_than_a_hesitant_one(self):
        self.assertGreater(nn.focal_loss(0.95, 0.0), nn.focal_loss(0.55, 0.0))

    def test_the_gradient_matches_the_loss(self):
        """Hand-written backprop, so it is checked against a numerical derivative."""
        for p, y in ((0.3, 1.0), (0.7, 0.0), (0.5, 1.0), (0.9, 0.0)):
            z = math.log(p / (1 - p))
            h = 1e-6
            up = nn.focal_loss(1 / (1 + math.exp(-(z + h))), y)
            down = nn.focal_loss(1 / (1 + math.exp(-(z - h))), y)
            self.assertAlmostEqual(nn._focal_grad(p, y), (up - down) / (2 * h), places=4)

    def test_a_longer_price_counts_for_more(self):
        self.assertGreater(nn.example_weight(4.0), nn.example_weight(1.3))

    def test_it_refuses_to_train_on_too_little(self):
        net, report = nn.train_net([row() for _ in range(20)])
        self.assertIsNone(net)
        self.assertIsNone(report)

    def test_it_learns_a_signal_that_is_really_there(self):
        """Outer goal lines lose, everything else wins. The fit has to find it."""
        rows = []
        for i in range(600):
            outer = i % 2 == 0
            rows.append(row(result="lost" if outer else "won", start_ms=i,
                            specifier="total=4.5" if outer else "total=2.5"))
        net, _ = nn.train_net(rows, epochs=60)
        self.assertIsNotNone(net)
        a = nn._logit_p(0.5)
        inner = net.predict(F.vector(F.Shot.from_row(row(specifier="total=2.5"))), a)
        outer = net.predict(F.vector(F.Shot.from_row(row(specifier="total=4.5"))), a)
        self.assertGreater(inner, outer)


class Policy(unittest.TestCase):
    def test_a_cell_that_delivered_keeps_all_its_trust(self):
        """Claimed +7% at even money and won 54 of 100, which is what +7% looks like when it comes true."""
        rows = [row(edge=0.07, odds=2.0, result="won" if i % 100 < 54 else "lost", start_ms=i)
                for i in range(100)]
        p = learn.fit(rows)
        self.assertEqual(p.trust(learn.cell_for("18", "Over/Under (2.5)", 0.07)), 1.0)

    def test_a_cell_that_broke_even_on_a_claim_loses_some_trust(self):
        """Breaking even is not delivering +7%, and the policy has to notice the difference."""
        rows = [row(edge=0.07, odds=2.0, result="won" if i % 2 else "lost", start_ms=i) for i in range(60)]
        p = learn.fit(rows)
        self.assertLess(p.trust(learn.cell_for("18", "Over/Under (2.5)", 0.07)), 1.0)

    def test_a_cell_that_claimed_and_lost_is_trusted_less(self):
        rows = [row(edge=0.10, odds=2.0, result="lost", start_ms=i) for i in range(60)]
        p = learn.fit(rows)
        self.assertLess(p.trust(learn.cell_for("18", "Over/Under (2.5)", 0.10)), 0.5)

    def test_a_thin_cell_keeps_the_benefit_of_the_doubt(self):
        rows = [row(edge=0.10, result="lost", start_ms=i) for i in range(learn.MIN_CELL - 1)]
        p = learn.fit(rows)
        self.assertEqual(p.trust(learn.cell_for("18", "Over/Under (2.5)", 0.10)), 1.0)

    def test_trust_never_rises_above_one(self):
        """The policy's only power is to hold a pick back; it must never talk one up."""
        rows = [row(edge=0.01, odds=5.0, result="won", start_ms=i) for i in range(80)]
        p = learn.fit(rows)
        for key in p.cells:
            self.assertLessEqual(p.trust(key), 1.0)

    def test_it_never_improves_a_negative_edge(self):
        rows = [row(edge=0.10, result="lost", start_ms=i) for i in range(60)]
        p = learn.fit(rows)
        self.assertEqual(p.adjust(-0.20, "18", "Over/Under (2.5)"), -0.20)

    def test_trust_never_falls_to_silence(self):
        """A cell at zero would stop producing picks and could never earn its way back."""
        rows = [row(edge=0.30, odds=6.0, result="lost", start_ms=i) for i in range(200)]
        p = learn.fit(rows)
        for key in p.cells:
            self.assertGreaterEqual(p.trust(key), learn.MIN_TRUST)


if __name__ == "__main__":
    unittest.main()


class Harvest(unittest.TestCase):
    """Match-level rows: one match, one example, built only from what came before it."""

    def _match(self, mid, h, a, hg, ag, uts):
        from booker.stats import MatchResult
        return MatchResult(match_id=mid, home_uid=h, away_uid=a, home_goals=hg, away_goals=ag, uts=uts)

    def test_a_row_only_ever_sees_earlier_matches(self):
        """The whole guarantee. If this slips, every score the models report is a lie."""
        from booker import harvest
        hist = {1: [self._match(i, 1, 2, 9, 0, 5000 + i) for i in range(12)],
                2: [self._match(100 + i, 2, 1, 0, 0, 1000 + i) for i in range(12)]}
        target = self._match(999, 1, 2, 1, 1, 1500)
        rows = harvest.harvest([target], hist)
        self.assertEqual(len(rows), 0,
                         "home side's only history is after the kick-off, so there is nothing to build on")

    def test_a_side_without_enough_history_is_dropped_not_padded(self):
        from booker import harvest
        hist = {1: [self._match(i, 1, 3, 2, 1, 100 + i) for i in range(2)],
                2: [self._match(50 + i, 2, 3, 1, 1, 100 + i) for i in range(12)]}
        self.assertEqual(harvest.harvest([self._match(9, 1, 2, 1, 0, 9000)], hist), [])

    def test_a_cup_tie_without_ratings_says_so_rather_than_inventing_them(self):
        """rat_known is 0 and the rating slots are empty, so no model reads a made-up strength."""
        from booker import harvest
        hist = {1: [self._match(i, 1, 3, 2, 1, 100 + i) for i in range(12)],
                2: [self._match(50 + i, 2, 3, 1, 1, 100 + i) for i in range(12)]}
        rows = harvest.harvest([self._match(9, 1, 2, 1, 0, 9000)], hist)
        x = rows[0].x
        self.assertEqual(x[harvest.FEATURE_NAMES.index("rat_known")], 0.0)
        self.assertEqual(x[harvest.FEATURE_NAMES.index("rat_h_xg")], 0.0)

    def test_one_match_makes_one_row(self):
        from booker import harvest
        hist = {1: [self._match(i, 1, 3, 2, 1, 100 + i) for i in range(12)],
                2: [self._match(50 + i, 2, 3, 1, 1, 100 + i) for i in range(12)]}
        rows = harvest.harvest([self._match(9, 1, 2, 1, 0, 9000)], hist)
        self.assertEqual(len(rows), 1)
        self.assertEqual(len(rows[0].x), len(harvest.FEATURE_NAMES))
        self.assertEqual((rows[0].home_goals, rows[0].away_goals), (1, 0))

    def test_merging_keeps_one_row_per_match(self):
        from booker.harvest import Row, merge
        a = [Row(1, 100, [0.0], 1, 0), Row(2, 200, [0.0], 2, 2)]
        b = [Row(2, 200, [1.0], 3, 3), Row(3, 300, [0.0], 0, 0)]
        out = merge(a, b)
        self.assertEqual([r.match_id for r in out], [1, 2, 3])
        self.assertEqual((out[1].home_goals, out[1].away_goals), (3, 3), "the newer harvest wins")


class Goals(unittest.TestCase):
    def test_the_baseline_uses_the_ratings_when_a_fixture_has_them(self):
        """Comparing a learned model against the form half alone would be a straw man."""
        from booker import goals
        form_only = [1.6, 1.1, 10, 1.2, 1.4, 10, 1.7, 1.0, 1.1, 1.5, 1.6, 1.3, 2.5, 4, 0.0,
                     0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]
        with_ratings = list(form_only)
        with_ratings[15], with_ratings[16], with_ratings[17] = 1.0, 2.6, 0.6
        self.assertNotEqual(goals.form_rates(form_only), goals.form_rates(with_ratings))
        # 0.7 of the way to the ratings, so the blend lands nearer them than the form estimate.
        self.assertGreater(goals.form_rates(with_ratings)[0], goals.form_rates(form_only)[0])

    def test_an_untrained_model_is_bookers_own_estimate(self):
        """It is a correction, so with no weights it must reproduce what booker already does."""
        import random

        from booker import goals
        from booker.harvest import FEATURE_NAMES
        net = goals.GoalsNet.new(len(FEATURE_NAMES), 6, random.Random(3), (1.4, 1.1))
        x = [1.6, 1.1, 10, 1.2, 1.4, 10, 1.7, 1.0, 1.1, 1.5, 1.6, 1.3, 2.5, 4, 0.0,
             1.0, 1.5, 1.0, 0.2, -0.1, 0.0, 0.1]
        self.assertAlmostEqual(net.rates(x)[0], goals.form_rates(x)[0], places=6)
        self.assertAlmostEqual(net.rates(x)[1], goals.form_rates(x)[1], places=6)

    def test_a_rate_can_never_leave_the_range_football_lives_in(self):
        import random

        from booker import goals
        from booker.harvest import FEATURE_NAMES
        net = goals.GoalsNet.new(len(FEATURE_NAMES), 4, random.Random(4), (1.4, 1.1))
        net.w2 = [[1e6] * net.hidden, [-1e6] * net.hidden]
        x = [1.6, 1.1, 10, 1.2, 1.4, 10, 1.7, 1.0, 1.1, 1.5, 1.6, 1.3, 2.5, 4, 0.0,
             1.0, 1.5, 1.0, 0.2, -0.1, 0.0, 0.1]
        for r in net.rates(x):
            self.assertGreaterEqual(r, goals.MIN_RATE)
            self.assertLessEqual(r, goals.MAX_RATE)

    def test_the_deviance_is_zero_when_the_rate_is_the_score(self):
        from booker.goals import poisson_deviance
        self.assertAlmostEqual(poisson_deviance(2.0, 2), 0.0, places=6)
        self.assertGreater(poisson_deviance(0.5, 3), poisson_deviance(2.5, 3))

    def test_it_refuses_to_train_on_too_few_matches(self):
        from booker.goals import train
        from booker.harvest import Row
        net, rep = train([Row(i, i, [0.0] * 22, 1, 1) for i in range(50)])
        self.assertIsNone(net)
