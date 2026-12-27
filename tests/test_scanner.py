import dataclasses
import json
import os
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from booker import history, record, scanner, web
from booker.selector import Candidate

FUTURE = int(time.time() * 1000) + 6 * 3600 * 1000


def cand(eid, odds=1.8, model=0.62, book=0.53, mid="1", oid="1", desc="Home", spec="", start=FUTURE, tour="Premier League"):
    blended = 0.3 * book + 0.7 * model
    return Candidate(event_id=eid, home=f"Home {eid}", away=f"Away {eid}", tournament=tour, start_ms=start,
                     market_id=mid, market_name="1X2", specifier=spec, outcome_id=oid, outcome_desc=desc, odds=odds,
                     probability=book, category="England", sport_id="sr:sport:1", market_prob=book, model_prob=model,
                     blended_prob=blended, edge=blended * odds - 1, form_home="WWDLW", form_away="LLDWL")


class RulesTests(unittest.TestCase):
    def test_confidence_marks_down_thin_data_and_gaps(self):
        c = cand("1", odds=1.4, model=0.86, book=0.70)
        strong = {"strength": 1.0, "ratings": ("h", "a")}
        self.assertEqual(scanner.confidence(c, strong), 3)  # 81% win prob (High), minus a 16-point gap with the book
        self.assertEqual(scanner.confidence(c, {"strength": 0.5, "ratings": None}), 1)
        self.assertEqual(scanner.confidence(c, None), 2)
        self.assertEqual(scanner.confidence(cand("2", odds=1.3, model=0.88, book=0.76), strong), 5)

    def test_held_reasons(self):
        self.assertIn("Too good to trust", scanner.held_reason(cand("1", odds=2.0, model=0.95, book=0.48), 4))
        long_odds = cand("2", odds=3.4, model=0.325, book=0.29)  # +7.0% edge, needs 5% + 2x1.4 = 7.8%
        self.assertIn("Long odds need +7.8%", scanner.held_reason(long_odds, 4))
        # The same pick with a little more edge now publishes: at +8.1% it cleared 7.8%, where the old
        # +3-point bar (9.2% here) would have held it. That near-miss band broke even in the graded feed.
        self.assertIsNone(scanner.held_reason(cand("2b", odds=3.4, model=0.33, book=0.29), 4))
        btts = cand("3", mid="29", desc="Yes")
        self.assertIn("Weak market", scanner.held_reason(btts, 4))
        self.assertIn("Low confidence", scanner.held_reason(cand("4"), 2))
        self.assertIsNone(scanner.held_reason(cand("5"), 3))

    def test_match_with_mostly_untrustworthy_markets_is_held_whole(self):
        # Over 2.5 squeaks under the limits, but four other goal lines on the same match are far off the book.
        ok = cand("m", odds=1.44, model=0.80, book=0.68, mid="18", oid="12", desc="Over", spec="total=2.5")
        wild = [cand("m", odds=o, model=0.9, book=0.3, mid="18", oid="12", desc="Over", spec=f"total={t}")
                for o, t in ((3.0, 3.5), (5.0, 4.5), (8.0, 5.5))]
        reasons = scanner.distrusted_matches([ok, *wild, cand("n")])
        self.assertIn("3 of 4 markets", reasons["m"])
        self.assertNotIn("n", reasons)
        self.assertEqual(scanner.distrusted_matches([ok, wild[0]]), {})  # too few markets to judge

    def test_league_labels_always_carry_the_country(self):
        self.assertEqual(cand("1", tour="Championship").league_label, "England Championship")
        c = cand("2", tour="Premier League")
        self.assertEqual(c.league_label, "England Premier League")
        from dataclasses import replace
        self.assertEqual(replace(c, category="International Clubs", tournament="UEFA Champions League").league_label,
                         "UEFA Champions League")
        self.assertEqual(replace(c, category="Spain", tournament="Spain LaLiga").league_label, "Spain LaLiga")

    def test_scan_window_runs_to_sunday(self):
        from datetime import datetime

        fri = datetime(2026, 12, 18, 12, 0).astimezone()
        self.assertGreater(scanner.scan_window(fri), 48)  # Friday noon -> Sunday night is ~60h
        sun = datetime(2026, 12, 20, 22, 0).astimezone()
        self.assertEqual(scanner.scan_window(sun), 48.0)

    def test_short_names(self):
        self.assertEqual(scanner._short("FC Twente Enschede"), "Twente Enschede")
        self.assertEqual(scanner._short("Leeds United"), "Leeds United")


class SnapshotTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.env = mock.patch.dict(os.environ, {"BOOKER_HOME": self.tmp.name})
        self.env.start()
        scanner._SNAPSHOT = None

    def tearDown(self):
        scanner._SNAPSHOT = None
        self.env.stop()
        self.tmp.cleanup()

    def _snap(self, cands):
        snap = {"finishedMs": int(time.time() * 1000), "published": [], "held": [],
                "pool": [{"c": scanner.candidate_to_dict(c), "confidence": 3} for c in cands]}
        Path(self.tmp.name, "scan.json").write_text(json.dumps(snap))

    def test_accumulators_hit_target_without_repeating_matches(self):
        self._snap([cand(str(i), odds=1.25 + (i % 5) * 0.1) for i in range(12)])
        out = scanner.accumulators(target=3.0, count=2)
        self.assertEqual(len(out["tickets"]), 2)
        for t in out["tickets"]:
            self.assertLess(abs(t["totalOdds"] / 3.0 - 1), 0.1)
            self.assertGreater(t["modelWinProb"], t["bookWinProb"])
        ids = [s["eventId"] for t in out["tickets"] for s in t["selections"]]
        self.assertEqual(len(ids), len(set(ids)))

    def test_accumulator_filters(self):
        self._snap([cand("1", tour="Championship"), cand("2", start=int(time.time() * 1000) - 1000)])
        self.assertEqual(scanner.accumulators(top5_only=True)["tickets"], [])
        out = scanner.accumulators(min_confidence=4)
        self.assertEqual(out["tickets"], [])
        self.assertTrue(out["warnings"])

    def test_scan_end_to_end_with_fakes(self):
        events = [{"eventId": f"sr:match:{i}"} for i in range(3)]
        rated = [cand(f"sr:match:{i}", odds=1.7, model=0.70, book=0.56) for i in range(3)]
        rated.append(cand("sr:match:9", odds=2.0, model=0.97, book=0.47))  # anomaly -> held back
        client = mock.Mock()
        client.iter_upcoming_events.return_value = iter(events)
        info = {c.event_id: {"strength": 1.0, "ratings": ("h", "a")} for c in rated}

        def fake_rate(cands, stats, cfg, max_matches=None, details=None, progress=None):
            details.update(info)
            progress(3, 3)
            return rated, {"rated": 4, "unrated": 0}

        with mock.patch.object(scanner, "extract_candidates", return_value=rated), \
                mock.patch.object(scanner, "rate_candidates", side_effect=fake_rate):
            snap = scanner.run_scan(client=client, stats=mock.Mock(requests=0, refused=0), cache_dir=None, record=True)
        self.assertEqual(len(snap["held"]), 1)
        self.assertIn("Too good", snap["held"][0]["reason"])
        self.assertEqual(len(snap["published"]), 3)
        self.assertEqual(snap["published"][0]["confidenceLabel"], "Medium")
        self.assertTrue(Path(self.tmp.name, "scan.json").exists())
        feed = history.list_feed()
        self.assertEqual(len(feed), 4)
        self.assertEqual(sorted(r["status"] for r in feed), ["held", "published", "published", "published"])
        self.assertEqual(len(snap["pool"]), 3)  # the anomaly never reaches accumulators


class RecordTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db = Path(self.tmp.name) / "h.db"

    def tearDown(self):
        self.tmp.cleanup()

    def _row(self, eid, status, odds, win, start):
        return {"eventId": eid, "marketId": "1", "outcomeId": "1", "specifier": "", "status": status,
                "startTime": None, "odds": odds, "winProb": win, "edge": 0.06, "fixture": f"A v {eid}",
                "league": "England Premier League", "market": "1X2", "pick": "Home", "bookProb": 0.5,
                "modelProb": 0.6, "reason": "Too good to trust" if status == "held" else None}

    def test_report_profit_hit_rate_and_worst_stretch(self):
        now = int(time.time() * 1000)
        rows, results = [], ["won", "lost", "lost", "won", "won"]
        for i, res in enumerate(results):
            rows.append(self._row(f"e{i}", "published", 2.0, 0.55, now))
        rows.append(self._row("h1", "held", 1.5, 0.7, now))
        history.record_feed(rows, self.db)
        with history._db(self.db) as con:
            for i, (r, res) in enumerate(zip(rows, results + ["won"])):
                con.execute("UPDATE feed SET start_ms = ? WHERE event_id = ?", (now - (10 - i) * 3600_000, r["eventId"]))
                con.execute("INSERT INTO predictions (event_id, market_id, outcome_id, specifier, logged_ms, start_ms,"
                            " fixture, market, pick, odds, result) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                            (r["eventId"], "1", "1", "", now, now, r["fixture"], "1X2", "Home", 2.0, res))
        # record_feed keeps the first decision
        self.assertEqual(history.record_feed([self._row("e0", "held", 9.0, 0.1, now)], self.db), 0)
        rep = record.report("30", self.db)
        self.assertEqual(rep["published"]["won"], 3)
        self.assertEqual(rep["published"]["lost"], 2)
        self.assertAlmostEqual(rep["profit"], 1.0)  # 3 wins at 2.0 (+3) and 2 losses (-2)
        self.assertAlmostEqual(rep["worst"]["units"], -2.0)
        self.assertEqual(rep["losingRun"], 2)
        self.assertEqual(rep["held"]["won"], 1)
        self.assertEqual(len(rep["rows"]), 6)
        self.assertIn("Home", record.to_csv("30", self.db))
        s = record.summary(self.db)
        self.assertEqual(s["settled"], 5)


class EndpointTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.env = mock.patch.dict(os.environ, {"BOOKER_HOME": self.tmp.name})
        self.env.start()
        scanner._SNAPSHOT = None
        self.client = TestClient(web.app)

    def tearDown(self):
        scanner._SNAPSHOT = None
        self.env.stop()
        self.tmp.cleanup()

    def test_empty_state(self):
        p = self.client.get("/api/predictions").json()
        self.assertFalse(p["scan"]["running"])
        self.assertEqual(self.client.post("/api/accumulators", json={"target": 3}).status_code, 409)
        self.assertEqual(self.client.get("/api/record?period=90").json()["published"]["n"], 0)
        self.assertEqual(self.client.get("/api/record?period=7").status_code, 422)
        self.assertTrue(self.client.get("/api/record.csv").text.startswith("kickoff,"))
        st = self.client.get("/api/status").json()
        self.assertIsNone(st["lastScanMs"])
        self.assertFalse(self.client.post("/api/scan/cancel").json()["cancelled"])

    def test_scan_start_runs_once(self):
        gate = mock.Mock()
        with mock.patch.object(scanner, "run_scan", side_effect=lambda *a, **k: time.sleep(0.2) or {}):
            self.assertTrue(self.client.post("/api/scan").json()["started"])
            self.assertFalse(self.client.post("/api/scan").json()["started"])
            for _ in range(50):
                if not scanner.STATE.running:
                    break
                time.sleep(0.02)
        self.assertFalse(scanner.STATE.running)
        del gate


if __name__ == "__main__":
    unittest.main()


class LivePredictionsTests(unittest.TestCase):
    def test_in_play_prediction_shows_live_state(self):
        from booker import live

        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "h.db"
            now = int(time.time() * 1000)
            row = {"eventId": "sr:match:1", "marketId": "18", "outcomeId": "12", "specifier": "total=2.5",
                   "status": "published", "startTime": None, "odds": 1.8, "winProb": 0.6, "edge": 0.08,
                   "fixture": "A vs B", "league": "L", "market": "Over/Under (2.5)", "pick": "Over 2.5",
                   "bookProb": 0.5, "modelProb": 0.65}
            history.record_feed([row, {**row, "eventId": "sr:match:2"}], db)
            with history._db(db) as con:
                con.execute("UPDATE feed SET start_ms = ? WHERE event_id = 'sr:match:1'", (now - 3600_000,))
                con.execute("UPDATE feed SET start_ms = ? WHERE event_id = 'sr:match:2'", (now + 3600_000,))
            client = mock.Mock()
            client.event_detail.return_value = {"setScore": "2:1", "status": 1, "matchStatus": "H2", "playedSeconds": "63:10"}
            out = live.track_predictions(db, now, client)
        self.assertEqual([p["eventId"] for p in out], ["sr:match:1", "sr:match:2"])
        self.assertEqual(out[0]["live"]["phase"], "live")
        self.assertEqual(out[0]["live"]["state"], "won")  # three goals: Over 2.5 can't lose now
        self.assertEqual(out[0]["live"]["minute"], "63'")
        self.assertEqual(out[1]["live"]["phase"], "upcoming")


class PublishBarTests(unittest.TestCase):
    """The odds-scaled edge bar and the ceiling past which no edge is enough.

    Both come from replaying the graded feed: picks that missed the old +3-point bar by under 2 points broke
    even, while picks above 4.00 odds went 0 for 8. So the slope eased and a ceiling took the far end.
    """

    def test_the_bar_rises_two_points_per_point_of_odds(self):
        from booker.scanner import MIN_EDGE, publish_edge

        self.assertAlmostEqual(publish_edge(1.5), MIN_EDGE)   # no extra below 2.00
        self.assertAlmostEqual(publish_edge(2.0), MIN_EDGE)
        self.assertAlmostEqual(publish_edge(3.0), MIN_EDGE + 0.02)
        self.assertAlmostEqual(publish_edge(4.0), MIN_EDGE + 0.04)

    def test_the_feed_and_the_builders_use_the_same_slope(self):
        from booker.edge import min_edge_for_odds
        from booker.scanner import MIN_EDGE, publish_edge

        for odds in (2.0, 2.5, 3.2, 4.0):
            self.assertAlmostEqual(publish_edge(odds), min_edge_for_odds(MIN_EDGE, odds), msg=f"odds {odds}")

    def test_nothing_above_the_ceiling_is_published_however_big_the_edge(self):
        from booker.scanner import MAX_PUBLISH_ODDS, held_reason

        c = dataclasses.replace(cand("e1", odds=MAX_PUBLISH_ODDS + 0.01), edge=0.60)
        why = held_reason(c)
        self.assertIsNotNone(why)
        self.assertIn("above the", why)

    def test_a_pick_at_the_ceiling_is_judged_on_its_edge(self):
        from booker.scanner import MAX_PUBLISH_ODDS, held_reason, publish_edge

        bar = publish_edge(MAX_PUBLISH_ODDS)
        ok = dataclasses.replace(cand("e1", odds=MAX_PUBLISH_ODDS), edge=bar + 0.001)
        short = dataclasses.replace(cand("e2", odds=MAX_PUBLISH_ODDS), edge=bar - 0.001)
        self.assertIsNone(held_reason(ok))
        self.assertIn("Long odds need", held_reason(short) or "")


class HeldReasonTextTests(unittest.TestCase):
    """A held pick has to explain itself: every rule it broke, at a precision that doesn't read as a
    contradiction. Both came from a real scan - a pick reading "needs +6.4%, has +6.4%", and a 4.90 long
    shot that reported its price while saying nothing about its thin data."""

    def test_a_near_miss_shows_enough_decimals_to_make_sense(self):
        from booker.scanner import held_reason, publish_edge

        bar = publish_edge(2.70)
        why = held_reason(dataclasses.replace(cand("k", odds=2.70), edge=bar - 0.00005), 4) or ""
        self.assertIn("Long odds need", why)
        need, has = why.split("need ")[1].split(" edge")[0], why.split("has ")[1]
        self.assertNotEqual(need, has, f"a near miss must not read as needing what it has: {why}")

    def test_every_broken_rule_is_reported(self):
        from booker.scanner import held_reasons

        c = dataclasses.replace(cand("b", odds=4.90), edge=0.174)
        reasons = held_reasons(c, 1)
        self.assertEqual(len(reasons), 2, reasons)
        self.assertTrue(any("confidence" in r for r in reasons))
        self.assertTrue(any("above the" in r for r in reasons))

    def test_data_quality_is_reported_before_the_price(self):
        from booker.scanner import held_reasons

        reasons = held_reasons(dataclasses.replace(cand("b", odds=4.90), edge=0.174), 1)
        self.assertIn("confidence", reasons[0])

    def test_a_pick_breaking_nothing_has_no_reasons(self):
        from booker.scanner import held_reason, held_reasons

        self.assertEqual(held_reasons(cand("ok"), 4), [])
        self.assertIsNone(held_reason(cand("ok"), 4))

    def test_the_odds_ceiling_replaces_the_edge_bar_rather_than_doubling_up(self):
        from booker.scanner import held_reasons

        reasons = held_reasons(dataclasses.replace(cand("x", odds=4.90), edge=0.02), 4)
        self.assertEqual(len(reasons), 1, reasons)  # not "above 4.00" and "long odds need..." both


class ScanScopeTests(unittest.TestCase):
    """Which leagues the published feed looks at. Widening it does not lower the bar - the confidence,
    anomaly and edge rules still decide what is published - but it is a deliberate setting, not a default
    buried in the scan."""

    def _spec(self, tier):
        with mock.patch.object(scanner, "SCAN_TIER", tier):
            return scanner.scan_spec(48.0)

    def test_top_restricts_to_bookers_strongest_leagues(self):
        spec = self._spec("top")
        self.assertIsNotNone(spec.leagues)
        self.assertIn("england premier league", spec.leagues)
        self.assertNotIn("england national league", spec.leagues)

    def test_all_lifts_the_league_filter_entirely(self):
        self.assertIsNone(self._spec("all").leagues)

    def test_the_other_scan_standards_never_move_with_it(self):
        top, allx = self._spec("top"), self._spec("all")
        for field in ("min_odds", "max_odds", "strategy", "excludes"):
            self.assertEqual(getattr(top, field), getattr(allx, field), field)

    def test_the_scope_is_named_in_the_scan_log(self):
        with mock.patch.object(scanner, "SCAN_TIER", "all"):
            self.assertEqual(scanner.scan_scope(), "every league")
        with mock.patch.object(scanner, "SCAN_TIER", "top"):
            self.assertIn("top leagues", scanner.scan_scope())
