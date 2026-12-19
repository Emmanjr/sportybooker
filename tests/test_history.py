import tempfile
import unittest
from pathlib import Path

from booker import history
from booker.history import HALF_LOST, HALF_WON, LOST, VOID, WON, settle_leg
from booker.stats import MatchResult

T0 = 1_900_000_000_000  # kick-off, ms


def _slip(*legs, region="ng"):
    return {
        "region": region, "totalOdds": 2.0, "modelWinProb": 0.5, "bookWinProb": 0.45,
        "booking": {"shareCode": "ABC", "shareUrl": "u"},
        "selections": [
            {"eventId": f"sr:match:{i}", "fixture": f"H{i} vs A{i}", "league": "L", "startTime": "2030-03-17T17:46:40+00:00",
             "marketId": m, "market": m, "specifier": spec, "outcomeId": "1", "pick": pick, "odds": odds,
             "sportId": "sr:sport:1", "homeId": f"sr:competitor:{100 + i}", "awayId": f"sr:competitor:{200 + i}",
             "bookProb": 0.6, "modelProb": 0.65, "edge": 0.03}
            for i, (m, spec, pick, odds) in enumerate(legs)
        ],
    }


class FakeStats:
    def __init__(self, results):
        self.results = results  # home uid -> list[MatchResult]

    def last_matches(self, uid, n=10):
        return self.results.get(uid, [])


class SettleLegTests(unittest.TestCase):
    def test_1x2_dc_dnb(self):
        self.assertEqual(settle_leg("1", "", "Home", 2, 1), WON)
        self.assertEqual(settle_leg("1", "", "Draw", 2, 1), LOST)
        self.assertEqual(settle_leg("10", "", "Home or Draw", 1, 1), WON)
        self.assertEqual(settle_leg("10", "", "Draw or Away", 2, 0), LOST)
        self.assertEqual(settle_leg("10", "", "Home or Away", 0, 0), LOST)
        self.assertEqual(settle_leg("11", "", "Home", 0, 0), VOID)
        self.assertEqual(settle_leg("11", "", "Away", 0, 1), WON)

    def test_totals_including_whole_and_quarter_lines(self):
        self.assertEqual(settle_leg("18", "total=2.5", "Over 2.5", 2, 1), WON)
        self.assertEqual(settle_leg("18", "total=2.5", "Under 2.5", 2, 1), LOST)
        self.assertEqual(settle_leg("18", "total=3", "Under 3", 2, 1), VOID)
        self.assertEqual(settle_leg("18", "total=2.25", "Over 2.25", 1, 1), HALF_LOST)
        self.assertEqual(settle_leg("18", "total=2.75", "Over 2.75", 2, 1), HALF_WON)

    def test_btts_and_asian_handicap(self):
        self.assertEqual(settle_leg("29", "", "Yes", 1, 1), WON)
        self.assertEqual(settle_leg("29", "", "No", 1, 0), WON)
        self.assertEqual(settle_leg("16", "hcp=-1.5", "Home", 2, 0), WON)
        self.assertEqual(settle_leg("16", "hcp=-1", "Home", 1, 0), VOID)
        self.assertEqual(settle_leg("16", "hcp=-1", "Away", 3, 0), LOST)

    def test_unknown_market(self):
        self.assertIsNone(settle_leg("999", "", "Home", 1, 0))
        self.assertIsNone(settle_leg("1", "", "Something", 1, 0))


class HistoryDbTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db = Path(self.tmp.name) / "h.db"

    def tearDown(self):
        self.tmp.cleanup()

    def test_record_list_settle_summary(self):
        sid = history.record(_slip(("1", "", "Home", 1.5), ("18", "total=2.5", "Under 2.5", 1.4)), stake=1000, path=self.db)
        start = history.list_slips(path=self.db)[0]["legs"][0]["start_ms"]
        fake = FakeStats({
            100: [MatchResult(1, 100, 200, 2, 0, start // 1000)],
            # Sportradar lists this fixture with the sides swapped (neutral ground): score must be flipped back
            101: [MatchResult(2, 201, 101, 1, 0, start // 1000)],
        })
        # too early: nothing settles
        r = history.settle(fake, now_ms=start + 60_000, path=self.db)
        self.assertEqual(r["checked"], 0)

        r = history.settle(fake, now_ms=start + 3 * 3600_000, path=self.db)
        self.assertEqual(r, {"checked": 2, "legsSettled": 2, "slipsSettled": 1, "predictionsSettled": 0})
        slip = history.list_slips(path=self.db)[0]
        self.assertEqual(slip["id"], sid)
        self.assertEqual([l["result"] for l in slip["legs"]], [WON, WON])
        self.assertEqual(slip["legs"][1]["score"], "0-1")
        self.assertEqual(slip["status"], WON)
        self.assertAlmostEqual(slip["payout_factor"], 1.5 * 1.4)

        s = history.summary(path=self.db)
        self.assertEqual((s["slips"], s["slipsWon"], s["legsWon"]), (1, 1, 2))
        self.assertAlmostEqual(s["profit"], 1000 * (1.5 * 1.4 - 1))

    def test_all_void_slip_is_void_not_won(self):
        history.record(_slip(("11", "", "Home", 1.5)), stake=1000, path=self.db)  # draw no bet
        start = history.list_slips(path=self.db)[0]["legs"][0]["start_ms"]
        fake = FakeStats({100: [MatchResult(1, 100, 200, 1, 1, start // 1000)]})
        history.settle(fake, now_ms=start + 3 * 3600_000, path=self.db)
        slip = history.list_slips(path=self.db)[0]
        self.assertEqual((slip["status"], slip["payout_factor"]), (VOID, 1.0))
        self.assertEqual(history.summary(path=self.db)["slipsWon"], 0)

    def test_lost_leg_closes_slip_even_with_pending_ones(self):
        history.record(_slip(("1", "", "Home", 1.5), ("1", "", "Home", 1.5)), path=self.db)
        start = history.list_slips(path=self.db)[0]["legs"][0]["start_ms"]
        fake = FakeStats({100: [MatchResult(1, 100, 200, 0, 1, start // 1000)]})  # leg 2 has no result yet
        history.settle(fake, now_ms=start + 3 * 3600_000, path=self.db)
        slip = history.list_slips(path=self.db)[0]
        self.assertEqual(slip["status"], LOST)
        self.assertEqual(slip["legs"][1]["result"], "pending")

    def test_ignores_other_meetings_and_delete(self):
        sid = history.record(_slip(("1", "", "Home", 1.5)), path=self.db)
        start = history.list_slips(path=self.db)[0]["legs"][0]["start_ms"]
        fake = FakeStats({100: [MatchResult(1, 100, 200, 3, 0, start // 1000 - 30 * 86400)]})  # last month's game
        history.settle(fake, now_ms=start + 3 * 3600_000, path=self.db)
        self.assertEqual(history.list_slips(path=self.db)[0]["legs"][0]["result"], "pending")
        self.assertTrue(history.delete(sid, path=self.db))
        self.assertEqual(history.list_slips(path=self.db), [])

    def test_empty_slip_rejected(self):
        with self.assertRaises(ValueError):
            history.record({"selections": []}, path=self.db)


if __name__ == "__main__":
    unittest.main()


def _cand(market_id, spec, pick, outcome, model=0.6, edge=0.04, start_ms=T0, book=0.55):
    from booker.selector import Candidate

    return Candidate(
        event_id="sr:match:9", home="H", away="A", tournament="L", start_ms=start_ms, market_id=market_id,
        market_name="Over/Under" if market_id == "18" else "1X2", specifier=spec, outcome_id=outcome,
        outcome_desc=pick, odds=1.8, probability=book, sport_id="sr:sport:1", home_id="sr:competitor:100",
        away_id="sr:competitor:200", market_prob=book, model_prob=model, edge=edge,
    )


class PredictionLogTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db = Path(self.tmp.name) / "h.db"

    def tearDown(self):
        self.tmp.cleanup()

    def test_written_once_and_only_before_kickoff(self):
        now = T0 - 3600_000
        n = history.log_predictions([_cand("18", "total=2.5", "Over 2.5", "12"),
                                     _cand("1", "", "Home", "1"),
                                     _cand("1", "", "Away", "3", edge=None),  # unrated: not logged
                                     _cand("1", "", "Draw", "2", start_ms=now - 1)],  # already started
                                    path=self.db, now_ms=now)
        self.assertEqual(n, 2)
        # re-rated later with a different number: the first prediction stands
        n = history.log_predictions([_cand("18", "total=2.5", "Over 2.5", "12", model=0.9)], path=self.db, now_ms=now)
        self.assertEqual(n, 0)
        rows = history.list_predictions(settled_only=False, path=self.db)
        self.assertEqual(len(rows), 2)
        self.assertAlmostEqual(next(r for r in rows if r["market_id"] == "18")["model_prob"], 0.6)

    def test_anomaly_reason_is_kept(self):
        history.log_predictions([_cand("1", "", "Home", "1", model=0.95, book=0.55, edge=0.15)],
                                path=self.db, now_ms=T0 - 1)
        self.assertIn("gap", history.list_predictions(settled_only=False, path=self.db)[0]["anomaly"])

    def test_settled_with_the_slips(self):
        history.log_predictions([_cand("18", "total=2.5", "Over 2.5", "12"), _cand("1", "", "Home", "1")],
                                path=self.db, now_ms=T0 - 1)
        fake = FakeStats({100: [MatchResult(1, 100, 200, 1, 1, T0 // 1000)]})
        r = history.settle(fake, now_ms=T0 + 3 * 3600_000, path=self.db)
        self.assertEqual(r["predictionsSettled"], 2)
        res = {p["pick"]: (p["result"], p["score"]) for p in history.list_predictions(path=self.db)}
        self.assertEqual(res, {"Over 2.5": (LOST, "1-1"), "Home": (LOST, "1-1")})


class ModelReportTests(unittest.TestCase):
    def test_grades_logged_predictions_and_keeps_set_aside_apart(self):
        from booker import performance

        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "h.db"
            history.log_predictions([_cand("18", "total=2.5", "Over 2.5", "12", model=0.6),
                                     _cand("18", "total=2.5", "Under 2.5", "13", model=0.4, edge=-0.05),
                                     _cand("1", "", "Home", "1", model=0.95, book=0.55, edge=0.15)],
                                    path=db, now_ms=T0 - 1)
            m = performance.model_report(db)
            self.assertEqual((m["settled"], m["pending"]), (0, 3))
            history.settle(FakeStats({100: [MatchResult(1, 100, 200, 2, 1, T0 // 1000)]}),
                           now_ms=T0 + 3 * 3600_000, path=db)
            m = performance.model_report(db)
            self.assertEqual(m["settled"], 3)
            self.assertEqual(m["overall"]["n"], 2)  # the set-aside pick is graded separately
            self.assertEqual(m["setAside"]["n"], 1)
            self.assertEqual(m["setAside"]["won"], 1)
