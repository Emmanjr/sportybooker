"""A finished leg is reported, not re-priced.

The bug this pins: Check a code re-rated a match that had already been played, giving it a fresh "80%
win chance, -12% edge" and re-pricing the ticket from 3.02x to 1.81x, while Live showed the same match as
won. A played game keeps the price it was taken at and gets its result from the score, using the same
settlement rule as Live and Your tickets.
"""

import os
import tempfile
import unittest
from unittest import mock

from booker import checker, history
from booker.selector import Candidate


def _cand(event="sr:match:1", market="1", pick="Home", odds=3.02, specifier=""):
    return Candidate(
        event_id=event, home="Famalicao", away="Porto", tournament="Primeira Liga", start_ms=1_900_000_000_000,
        market_id=market, market_name="1X2", specifier=specifier, outcome_id="1", outcome_desc=pick, odds=odds,
        probability=0.33, category="Portugal", sport_id="sr:sport:1", market_prob=0.33, model_prob=0.8, edge=-0.12,
    )


class ResultFromScoreTests(unittest.TestCase):
    def test_a_played_match_settles_from_its_score(self):
        # Famalicao 3-4 Porto: a Home pick lost, an Away pick won.
        ev = {"setScore": "3:4"}
        self.assertEqual(checker._result_from_score(_cand(pick="Home"), ev), history.LOST)
        self.assertEqual(checker._result_from_score(_cand(pick="Away"), ev), history.WON)

    def test_it_agrees_with_the_settlement_live_and_your_tickets_use(self):
        ev = {"setScore": "3:4"}
        for market, spec, pick in [("1", "", "Home"), ("18", "total=4.5", "Over 4.5"), ("29", "", "Yes")]:
            with self.subTest(market=market):
                self.assertEqual(
                    checker._result_from_score(_cand(market=market, pick=pick, specifier=spec), ev),
                    history.settle_leg(market, spec, pick, 3, 4),
                )

    def test_no_score_means_no_claim(self):
        self.assertIsNone(checker._result_from_score(_cand(), {}))
        self.assertIsNone(checker._result_from_score(_cand(), {"setScore": "not a score"}))


class BookedOddsTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        os.environ["BOOKER_HOME"] = self.dir.name
        self.addCleanup(lambda: os.environ.pop("BOOKER_HOME", None))

    def test_a_code_booker_booked_keeps_its_prices(self):
        history.record({
            "region": "ng", "totalOdds": 3.02, "modelWinProb": 0.4, "bookWinProb": 0.33,
            "booking": {"shareCode": "XL57LR", "shareUrl": "u"},
            "selections": [{
                "eventId": "sr:match:1", "fixture": "Famalicao vs Porto", "league": "Primeira Liga",
                "startTime": "2030-03-17T17:46:40+00:00", "marketId": "1", "market": "1X2", "specifier": "",
                "outcomeId": "1", "pick": "Home", "odds": 3.02, "sportId": "sr:sport:1",
                "bookProb": 0.33, "modelProb": 0.4, "edge": 0.02,
            }],
        }, kind="ticket")
        got = checker._booked_odds("xl57lr")  # case doesn't matter
        self.assertEqual(got[("sr:match:1", "1", "", "1")], 3.02)

    def test_an_unknown_code_has_no_booked_prices(self):
        self.assertEqual(checker._booked_odds("NOPE12"), {})

    def test_an_unreadable_history_never_breaks_a_check(self):
        with mock.patch.object(history, "list_slips", side_effect=OSError("disk gone")):
            self.assertEqual(checker._booked_odds("XL57LR"), {})


if __name__ == "__main__":
    unittest.main()
