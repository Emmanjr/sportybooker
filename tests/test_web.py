import os
import tempfile
import time
import unittest
from unittest import mock

from fastapi.testclient import TestClient

from booker import rollover, service, web
from booker.client import Booking
from booker.selector import Candidate


def _cand(eid, odds, edge=0.05):
    return Candidate(
        event_id=eid, home=f"H{eid}", away=f"A{eid}", tournament="Premier League", start_ms=1_900_000_000_000,
        market_id="1", market_name="1X2", specifier="", outcome_id="1", outcome_desc="Home", odds=odds,
        probability=0.6, category="England", sport_id="sr:sport:1", market_prob=0.6, model_prob=0.65, edge=edge,
        form_home="WWDLW", form_away="LLDWL",
    )


class WebTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.env = mock.patch.dict(os.environ, {"BOOKER_HOME": self.tmp.name})
        self.env.start()
        self.client = TestClient(web.app)

    def tearDown(self):
        self.env.stop()
        self.tmp.cleanup()

    def _wait(self, job):
        for _ in range(200):
            j = self.client.get(f"/api/jobs/{job['id']}").json()
            if j["status"] != "running":
                return j
            time.sleep(0.01)
        self.fail("job did not finish")

    def test_index_and_options(self):
        self.assertIn("booker", self.client.get("/").text)
        self.assertEqual(self.client.get("/").headers.get("cache-control"), "no-cache")
        self.assertIn('id="f-build"', self.client.get("/classic").text)  # the original page, kept side by side
        if (web.APP / "index.html").exists():  # React build present: / serves it, and its assets load
            page = self.client.get("/").text
            self.assertIn('id="root"', page)
            asset = page.split('src="', 1)[1].split('"', 1)[0]
            self.assertEqual(self.client.get(asset).status_code, 200)
        o = self.client.get("/api/options").json()
        self.assertIn("ng", o["regions"])
        self.assertIn("football", [s["name"] for s in o["sports"]])

    def test_params_map_onto_cli_defaults(self):
        args = web.SlipParams(parlay=3, day="today", league="  ").to_args()
        self.assertEqual(args.parlay, 3)
        self.assertTrue(args.today)
        self.assertFalse(args.tomorrow)
        self.assertIsNone(args.league)  # blank strings become "not set"
        self.assertEqual(args.max_pages, 15)  # untouched CLI default

    def test_unknown_or_bad_params_rejected(self):
        self.assertEqual(self.client.post("/api/slip", json={"bogus": 1}).status_code, 422)
        self.assertEqual(self.client.post("/api/slip", json={"legs": "x"}).status_code, 422)
        r = self.client.post("/api/slip", json={"parlay": 3, "min_odds": 2.0, "max_odds": 1.5})
        self.assertEqual(r.status_code, 400)

    def test_slip_returns_picks_and_resolved_defaults(self):
        picks = [_cand("sr:match:1", 1.5), _cand("sr:match:2", 2.0)]

        def fake_build(p, client, log):
            log("scanned")
            return service.SlipResult(p, 10, 4, picks, picks, False)

        with mock.patch.object(service, "build", side_effect=fake_build):
            r = self.client.post("/api/slip", json={"parlay": 3})
        self.assertEqual(r.status_code, 200, r.text)
        body = r.json()
        self.assertEqual(body["legs"], 2)
        self.assertEqual(body["totalOdds"], 3.0)
        self.assertEqual(body["log"][-1], "scanned")
        self.assertEqual(body["resolved"]["strategy"], "rollover")  # football stats-first default
        self.assertEqual(body["selections"][0]["league"], "England Premier League")

    def test_book_posts_selections(self):
        fake = Booking("ABC123", "https://www.sportybet.com/ng/?shareCode=ABC123", None, {"unavailableOutcomes": [1]})
        with mock.patch.object(web.SportyBetClient, "book", return_value=fake) as m:
            r = self.client.post("/api/book", json={"region": "gh", "selections": [
                {"eventId": "sr:match:1", "marketId": "1", "outcomeId": "1"}]})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()["shareCode"], "ABC123")
        self.assertEqual(r.json()["unavailable"], 1)
        self.assertEqual(m.call_args[0][0][0].event_id, "sr:match:1")
        self.assertEqual(self.client.post("/api/book", json={"selections": []}).status_code, 422)
        # booked slips land in history with their extra fields
        h = self.client.get("/api/history").json()
        self.assertEqual(h["summary"]["slips"], 1)
        self.assertEqual(h["slips"][0]["share_code"], "ABC123")
        self.assertEqual(h["slips"][0]["region"], "gh")

    def test_slip_job_reports_progress_and_result(self):
        picks = [_cand("sr:match:1", 1.5)]

        def fake_build(p, client, log):
            log("halfway")
            return service.SlipResult(p, 3, 1, picks, picks, False)

        with mock.patch.object(service, "build", side_effect=fake_build):
            j = self._wait(self.client.post("/api/jobs/slip", json={"parlay": 1.5}).json())
        self.assertEqual(j["status"], "done", j)
        self.assertIn("halfway", j["log"])
        self.assertEqual(j["result"]["legs"], 1)
        self.assertEqual(self.client.get("/api/jobs/nope").status_code, 404)

    def test_job_errors_are_reported(self):
        with mock.patch.object(service, "build", side_effect=RuntimeError("boom")):
            j = self._wait(self.client.post("/api/jobs/slip", json={}).json())
        self.assertEqual(j["status"], "error")
        self.assertIn("boom", j["error"])

    def test_rollover_job_maps_params_and_ladder(self):
        seen = {}

        def fake_run(args, client, log):
            seen.update(vars(args))
            picks = [_cand("sr:match:1", 1.7), _cand("sr:match:2", 1.75)]
            result = {"totalOdds": 2.98, "modelWinProb": 0.4, "selections": [service.pick_to_dict(c) for c in picks],
                      "ladder": rollover.ladder(1000, 2.98, 0.4, 3)}
            return rollover.RolloverResult(picks, 5, False, result, "desc", ["5 qualify"])

        with mock.patch.object(rollover, "run", side_effect=fake_run):
            j = self._wait(self.client.post("/api/jobs/rollover", json={"stake": 1000, "days": 3, "day": "tomorrow",
                                                                         "league": "epl"}).json())
        self.assertEqual(j["status"], "done", j)
        self.assertTrue(seen["tomorrow"])
        self.assertEqual(seen["league"], "epl")
        self.assertEqual(seen["exclude"], "default")
        lad = j["result"]["ladder"]
        self.assertEqual(len(lad), 3)
        self.assertAlmostEqual(lad[2]["survive"], 0.4 ** 3)
        self.assertEqual(self.client.post("/api/jobs/rollover", json={"min_odds": 2, "max_odds": 1.5}).status_code, 400)

    def test_history_track_stake_delete(self):
        sel = service.pick_to_dict(_cand("sr:match:1", 1.5))
        r = self.client.post("/api/history", json={"selections": [sel], "totalOdds": 1.5, "stake": 500})
        sid = r.json()["id"]
        self.assertEqual(self.client.patch(f"/api/history/{sid}", json={"stake": 750}).status_code, 200)
        h = self.client.get("/api/history").json()
        self.assertEqual(h["slips"][0]["stake"], 750)
        self.assertEqual(h["slips"][0]["kind"], "tracked")
        self.assertEqual(h["slips"][0]["legs"][0]["home_id"], None)  # _cand has no team ids
        self.assertEqual(self.client.delete(f"/api/history/{sid}").status_code, 204)
        self.assertEqual(self.client.delete(f"/api/history/{sid}").status_code, 404)
        self.assertEqual(self.client.post("/api/history/settle").json()["checked"], 0)

    def test_published_backtest_is_public(self):
        from pathlib import Path
        from booker import backtest
        cache = Path(self.tmp.name) / "cache"
        cache.mkdir()
        patcher = mock.patch.object(service, "CACHE_DIR", cache)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.assertIsNone(self.client.get("/api/backtest").json()["backtest"])
        report = {"matches": 3, "predictions": 30, "from": "2026-11-01", "to": "2026-11-30",
                  "overall": {"brier": 0.2}, "calibration": [{"band": "70%-80%", "n": 9, "predicted": 0.75, "actual": 0.7}],
                  "markets": {"Home": {"n": 3, "hitRate": 0.5, "avgPredicted": 0.5, "verdict": "ok", "brier": 0.2}}}
        backtest.publish(report, service.CACHE_DIR)
        got = self.client.get("/api/backtest").json()["backtest"]
        self.assertEqual(got["matches"], 3)
        self.assertEqual(got["calibration"][0]["n"], 9)

    def test_placing_a_saved_slip_marks_it_and_counts_open_stakes(self):
        sel = service.pick_to_dict(_cand("sr:match:1", 1.5))
        sid = self.client.post("/api/history", json={"selections": [sel], "totalOdds": 1.5, "stake": 400}).json()["id"]
        h = self.client.get("/api/history").json()
        self.assertFalse(h["slips"][0]["placed"])
        self.assertEqual(h["summary"]["openStaked"], 400)  # still being played, so no profit yet
        self.assertEqual(self.client.post("/api/bets", json={"slipId": sid, "stake": 400}).status_code, 200)
        self.assertTrue(self.client.get("/api/history").json()["slips"][0]["placed"])
        self.assertIn("rulesNote", sel)
        self.assertIn("winProb", sel)


if __name__ == "__main__":
    unittest.main()
