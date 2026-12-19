"""Performance dashboard, booking-code checker and live tracker."""

import os
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

from booker import checker, history, live, performance
from booker.client import SportyBetError
from booker.stats import MatchResult, TeamStats

FUTURE = int(time.time() * 1000) + 6 * 3600 * 1000


def _leg(eid, market_id="18", market="Over/Under (2.5)", spec="total=2.5", pick="Over 2.5", odds=1.8,
         model=0.6, edge=0.05, league="Premier League", start=1_700_000_000_000, outcome="12"):
    return {"eventId": eid, "fixture": f"H{eid} vs A{eid}", "league": league, "marketId": market_id,
            "market": market, "specifier": spec, "outcomeId": outcome, "pick": pick, "odds": odds,
            "sportId": "sr:sport:1", "homeId": "sr:competitor:1", "awayId": "sr:competitor:2",
            "bookProb": 0.5, "modelProb": model, "edge": edge,
            "startTime": __import__("datetime").datetime.fromtimestamp(start / 1000).isoformat()}


def _set_results(path, results):
    with history._db(path) as con:
        for eid, res in results.items():
            con.execute("UPDATE legs SET result = ? WHERE event_id = ?", (res, eid))


class PerformanceTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db = Path(self.tmp.name) / "h.db"

    def tearDown(self):
        self.tmp.cleanup()

    def test_empty_history(self):
        r = performance.report(self.db)
        self.assertEqual(r["overall"]["n"], 0)
        self.assertEqual(r["byMarket"], [])

    def test_breakdowns_and_flat_stake_roi(self):
        history.record({"selections": [_leg("e1"), _leg("e2", market_id="1", market="1X2", spec="", pick="Home",
                                                       odds=2.0, edge=None, model=None)]}, path=self.db)
        history.record({"selections": [_leg("e3", odds=1.5, edge=0.12)]}, path=self.db)
        _set_results(self.db, {"e1": "won", "e2": "lost", "e3": "won"})
        r = performance.report(self.db)
        o = r["overall"]
        self.assertEqual((o["n"], o["won"]), (3, 2))
        self.assertAlmostEqual(o["units"], 0.8 - 1.0 + 0.5)  # +0.8, -1, +0.5 at 1 unit each
        markets = {m["key"]: m for m in r["byMarket"]}
        self.assertEqual(markets["Over/Under"]["n"], 2)  # lines grouped into one market
        self.assertEqual(markets["1X2"]["hitRate"], 0.0)
        edges = {e["key"]: e["n"] for e in r["byEdge"]}
        self.assertEqual(edges["not rated"], 1)
        self.assertEqual(edges["+10% or more"], 1)
        self.assertEqual(len(r["timeline"]["legs"]), 3)

    def test_same_pick_on_two_slips_counts_once(self):
        history.record({"selections": [_leg("e1")]}, path=self.db)
        history.record({"selections": [_leg("e1")]}, path=self.db)
        _set_results(self.db, {"e1": "won"})
        self.assertEqual(performance.report(self.db)["overall"]["n"], 1)

    def test_single_lost_favourite_is_not_significant(self):
        # one lost 90% pick is a 3-standard-error gap, but it happens one time in ten
        history.record({"selections": [_leg("f1", model=0.9)]}, path=self.db)
        _set_results(self.db, {"f1": "lost"})
        self.assertFalse(performance.report(self.db)["overall"]["significant"])

    def test_two_sided_binomial(self):
        self.assertAlmostEqual(performance._binom_two_sided(0, 1, 0.9), 0.2)
        self.assertLess(performance._binom_two_sided(0, 2, 0.85), 0.05)
        self.assertEqual(performance._binom_two_sided(5, 10, 0.5), 1.0)
        # Big samples used to overflow a float (math.comb(n, n // 2) past n ≈ 1,030).
        self.assertEqual(performance._binom_two_sided(1500, 3000, 0.5), 1.0)
        self.assertLess(performance._binom_two_sided(1700, 3000, 0.5), 1e-10)

    def test_losing_market_flagged_only_with_enough_picks(self):
        for i in range(25):
            history.record({"selections": [_leg(f"b{i}", market_id="29", market="GG/NG", spec="", pick="Yes",
                                                model=0.6)]}, path=self.db)
        _set_results(self.db, {f"b{i}": ("won" if i < 5 else "lost") for i in range(25)})
        texts = [i["text"] for i in performance.report(self.db)["insights"]]
        self.assertTrue(any(t.startswith("GG/NG (market) is losing") for t in texts), texts)
        self.assertTrue(any("worse than the model expected" in t for t in texts), texts)


def _event(eid, markets, status=0, start=FUTURE):
    return {"eventId": eid, "estimateStartTime": start, "status": status, "matchStatus": "Not start",
            "homeTeamName": "Home FC", "awayTeamName": "Away FC",
            "homeTeamId": "sr:competitor:10", "awayTeamId": "sr:competitor:20",
            "sport": {"id": "sr:sport:1", "category": {"name": "England", "tournament": {"name": "Premier League"}}},
            "markets": markets}


def _ou(line, under, over, active=1):
    return {"id": "18", "specifier": f"total={line}", "desc": "Over/Under", "status": 0,
            "outcomes": [{"id": "12", "odds": str(over), "probability": str(1 / over * 0.95), "isActive": active,
                          "desc": f"Over {line}"},
                         {"id": "13", "odds": str(under), "probability": str(1 / under * 0.95), "isActive": active,
                          "desc": f"Under {line}"}]}


class FakeClient:
    region, site = "ng", "https://www.sportybet.com/ng"

    def __init__(self, booking, details):
        self.booking, self.details = booking, details

    def load_booking(self, code):
        return self.booking

    def event_detail(self, eid, product_id=3):
        if eid not in self.details:
            raise SportyBetError("gone")
        return self.details[eid]


class FakeStats:
    def __init__(self, goals_for=1, goals_against=1):
        self.recent = tuple(MatchResult(i, 10, 99, goals_for, goals_against, 1_700_000_000 - i) for i in range(10))

    def fixtures_stats(self, fixtures, n=10):
        return {f: (TeamStats(f[0], self.recent, ()), TeamStats(f[1], self.recent, ())) for f in fixtures}


class CheckerTests(unittest.TestCase):
    def test_rates_picks_and_suggests_alternatives(self):
        booked = _event("sr:match:1", [{**_ou(2.5, 1.8, 2.0), "outcomes": [_ou(2.5, 1.8, 2.0)["outcomes"][0]]}])
        detail = _event("sr:match:1", [_ou(1.5, 3.0, 1.3), _ou(2.5, 1.8, 2.0), _ou(3.5, 1.25, 3.6)])
        client = FakeClient({"shareURL": "u", "outcomes": [booked]}, {"sr:match:1": detail})
        r = checker.check("ABC123", client=client, stats=FakeStats(1, 1), no_cache=True, no_calibration=True)
        self.assertEqual(len(r["legs"]), 1)
        leg = r["legs"][0]
        self.assertEqual(leg["pick"]["pick"], "Over 2.5")
        self.assertIsNotNone(leg["pick"]["edge"])
        self.assertIn(leg["verdict"], ("value", "fair", "weak"))
        for a in leg["alternatives"]:  # never suggests the booked pick itself, only rated, better-or-safer ones
            self.assertNotEqual((a["marketId"], a["specifier"], a["outcomeId"]), ("18", "total=2.5", "12"))
            self.assertIsNotNone(a["edge"])
        self.assertAlmostEqual(r["totalOdds"], 2.0)

    def test_started_games_are_not_rerated_or_swapped(self):
        booked = _event("sr:match:2", [_ou(2.5, 1.8, 2.0, active=0)], status=1, start=FUTURE - 10 * 3600 * 1000)
        client = FakeClient({"outcomes": [booked]}, {})
        r = checker.check("ABC123", client=client, stats=FakeStats(), no_cache=True, no_calibration=True)
        self.assertTrue(all(l["verdict"] == "started" and not l["alternatives"] for l in r["legs"]))
        self.assertTrue(any("kicked off" in n for n in r["notes"]))

    def test_empty_code(self):
        with self.assertRaises(ValueError):
            checker.check("ABC123", client=FakeClient({"outcomes": []}, {}), stats=FakeStats(), no_cache=True)


class LiveTests(unittest.TestCase):
    def test_locked_results(self):
        self.assertEqual(live.locked("18", "total=2.5", "Over 2.5", 2, 1), "won")
        self.assertEqual(live.locked("18", "total=2.5", "Under 2.5", 2, 1), "lost")
        self.assertIsNone(live.locked("18", "total=2.5", "Over 2.5", 1, 1))
        self.assertEqual(live.locked("29", "", "Yes", 1, 1), "won")
        self.assertEqual(live.locked("29", "", "No", 1, 1), "lost")
        self.assertIsNone(live.locked("1", "", "Home", 3, 0))  # a lead can still be lost

    def _leg(self, **kw):
        return {"result": "pending", "start_ms": 1000, "market_id": "1", "specifier": "", "pick": "Home",
                "score": None, **kw}

    def test_leg_states(self):
        now = 10_000
        self.assertEqual(live.leg_state(self._leg(start_ms=20_000), None, now)["phase"], "upcoming")
        s = live.leg_state(self._leg(), {"status": 1, "setScore": "1:0", "matchStatus": "H2", "playedSeconds": "67:12"}, now)
        self.assertEqual((s["phase"], s["state"], s["minute"], s["score"]), ("live", "winning", "67'", "1-0"))
        s = live.leg_state(self._leg(), {"status": 1, "setScore": "0:2", "matchStatus": "H1"}, now)
        self.assertEqual(s["state"], "losing")
        s = live.leg_state(self._leg(), {"status": 3, "setScore": "2:0", "matchStatus": "Ended"}, now)
        self.assertEqual((s["phase"], s["state"], s["provisional"]), ("ended", "won", True))
        self.assertEqual(live.leg_state(self._leg(result="lost", score="0-1"), None, now)["state"], "lost")

    def test_track_reads_open_slips(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        with mock.patch.dict(os.environ, {"BOOKER_HOME": tmp.name}):
            past = int(time.time() * 1000) - 3600 * 1000
            history.record({"region": "ng", "selections": [_leg("e1", start=past), _leg("e2", start=past)]})
            evs = {"e1": {"status": 1, "setScore": "2:1", "matchStatus": "H2", "playedSeconds": "70:00"},
                   "e2": {"status": 1, "setScore": "0:0", "matchStatus": "H1", "playedSeconds": "20:00"}}

            class C:
                def event_detail(self, eid, product_id=3):
                    return evs[eid]

            r = live.track(client_factory=lambda region: C())
        s = r["slips"][0]
        self.assertEqual(s["liveStatus"], "live")
        states = {l["event_id"]: l["live"]["state"] for l in s["legs"]}
        self.assertEqual(states, {"e1": "won", "e2": "losing"})  # Over 2.5 at 2-1 is already through
        self.assertEqual(s["legsWon"], 1)


if __name__ == "__main__":
    unittest.main()
