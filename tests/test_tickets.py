import os
import tempfile
import time
import unittest
from unittest import mock

from fastapi.testclient import TestClient

from booker import history, risk, service, tickets, web
from booker.client import Booking
from booker.selector import Candidate, OddsSpec


def _cand(n, odds, edge=0.05):
    return Candidate(
        event_id=f"sr:match:{n}", home=f"H{n}", away=f"A{n}", tournament="Premier League", start_ms=1_900_000_000_000 + n,
        market_id="1", market_name="1X2", specifier="", outcome_id="1", outcome_desc="Home", odds=odds,
        probability=0.6, category="England", sport_id="sr:sport:1", market_prob=0.6, model_prob=0.65, edge=edge,
    )


# 9 matches at ~1.44-1.75: three legs land near 3x, so the pool supports three disjoint tickets.
POOL = [_cand(i, o) for i, o in enumerate([1.44, 1.45, 1.46, 1.44, 1.45, 1.46, 1.44, 1.45, 1.46], 1)]
SPEC = OddsSpec(min_odds=1.2, max_odds=2.0, total_odds=3.0, tolerance=0.10, min_legs=2, max_legs=4)


class GenerateTests(unittest.TestCase):
    def test_tickets_never_share_a_match_by_default(self):
        ts = tickets.generate(POOL, SPEC, count=3)
        self.assertEqual(len(ts), 3)
        ids = [c.event_id for t in ts for c in t]
        self.assertEqual(len(ids), len(set(ids)))
        for t in ts:
            self.assertFalse(tickets.off_target(t, SPEC))

    def test_stops_when_leftovers_cannot_reach_the_target(self):
        ts = tickets.generate(POOL, SPEC, count=10)
        self.assertEqual(len(ts), 3)  # 9 matches -> three 3-leg tickets, nothing junk after that
        self.assertFalse(any(tickets.off_target(t, SPEC) for t in ts))
        ids = [c.event_id for t in ts for c in t]
        self.assertEqual(len(ids), len(set(ids)))

    def test_reuse_allowed_but_no_duplicate_tickets(self):
        small = POOL[:4]
        self.assertEqual(len(tickets.generate(small, SPEC, count=3, max_uses=1)), 1)
        ts = tickets.generate(small, SPEC, count=3, max_uses=3)
        self.assertGreater(len(ts), 1)
        keys = [frozenset(c.event_id for c in t) for t in ts]
        self.assertEqual(len(keys), len(set(keys)))
        uses = {}
        for t in ts:
            for c in t:
                uses[c.event_id] = uses.get(c.event_id, 0) + 1
        self.assertLessEqual(max(uses.values()), 3)

    def test_first_ticket_matches_a_normal_slip(self):
        from booker.selector import build_slip

        self.assertEqual(tickets.generate(POOL, SPEC, count=1)[0], build_slip(POOL, SPEC))

    def test_bad_arguments(self):
        with self.assertRaises(ValueError):
            tickets.generate(POOL, SPEC, count=0)
        with self.assertRaises(ValueError):
            tickets.generate(POOL, SPEC, count=2, max_uses=0)


class TicketsWebTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.env = mock.patch.dict(os.environ, {"BOOKER_HOME": self.tmp.name})
        self.env.start()
        self.client = TestClient(web.app)

    def tearDown(self):
        self.env.stop()
        self.tmp.cleanup()

    def _run(self, body):
        def fake_build(p, client, log):
            return service.SlipResult(p, 50, 20, list(POOL), [], False)

        with mock.patch.object(service, "build", side_effect=fake_build):
            r = self.client.post("/api/jobs/tickets", json=body)
            self.assertEqual(r.status_code, 200, r.text)
            for _ in range(300):
                j = self.client.get(f"/api/jobs/{r.json()['id']}").json()
                if j["status"] != "running":
                    return j
                time.sleep(0.01)
        self.fail("job did not finish")

    def test_generates_distinct_tickets(self):
        j = self._run({"count": 3, "parlay": 3, "min_odds": 1.2, "max_odds": 2.0, "legs": "2-4"})
        self.assertEqual(j["status"], "done", j.get("error"))
        res = j["result"]
        self.assertEqual([t["number"] for t in res["tickets"]], [1, 2, 3])
        self.assertNotIn("_picks", res)
        ids = [s["eventId"] for t in res["tickets"] for s in t["selections"]]
        self.assertEqual(len(ids), len(set(ids)))
        self.assertTrue(all(t["booking"] is None for t in res["tickets"]))

    def test_shortfall_is_explained(self):
        j = self._run({"count": 8, "parlay": 3, "min_odds": 1.2, "max_odds": 2.0, "legs": "2-4"})
        res = j["result"]
        self.assertLess(len(res["tickets"]), 8)
        self.assertTrue(any("could be built" in w for w in res["warnings"]))

    def test_book_all_gives_each_ticket_its_own_code_and_saves_history(self):
        codes = iter(["AAA111", "BBB222", "CCC333"])

        def fake_book(self_, selections):
            code = next(codes)
            return Booking(code, f"https://www.sportybet.com/ng/?shareCode={code}", None, {})

        with mock.patch.object(web.SportyBetClient, "book", fake_book):
            j = self._run({"count": 3, "parlay": 3, "min_odds": 1.2, "max_odds": 2.0, "legs": "2-4", "book": True})
        res = j["result"]
        self.assertEqual([t["booking"]["shareCode"] for t in res["tickets"]], ["AAA111", "BBB222", "CCC333"])
        saved = history.list_slips()
        self.assertEqual(sorted(s["share_code"] for s in saved), ["AAA111", "BBB222", "CCC333"])
        self.assertTrue(all(s["kind"] == "ticket" for s in saved))

    def test_target_odds_come_from_the_risk_level_when_not_given(self):
        # Football used to be the only sport with a default target; the risk appetite now gives every
        # sport one, so a bare request plans instead of failing.
        args = web.TicketParams(count=3, sport="basketball").slip_params().to_args()
        self.assertIsNone(args.parlay)
        self.assertEqual(service.plan(args).spec.total_odds, risk.LEVELS["balanced"].parlay)
        safe = web.TicketParams(count=3, sport="basketball", risk="extra_safe").slip_params().to_args()
        self.assertEqual(service.plan(safe).spec.total_odds, risk.LEVELS["extra_safe"].parlay)

    def test_qr_matrix(self):
        r = self.client.get("/api/qr", params={"data": "https://www.sportybet.com/ng/?shareCode=AAA111"})
        self.assertEqual(r.status_code, 200)
        m = r.json()
        self.assertEqual(len(m["rows"]), m["size"])
        self.assertTrue(all(len(row) == m["size"] and set(row) <= {"0", "1"} for row in m["rows"]))
        self.assertEqual(self.client.get("/api/qr", params={"data": "x" * 501}).status_code, 422)


if __name__ == "__main__":
    unittest.main()
