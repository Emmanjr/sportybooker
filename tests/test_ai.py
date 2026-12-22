import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from booker import ai, history, performance
from booker.edge import filter_long_odds, min_edge_for_odds
from booker.selector import Candidate


class FakeResp:
    def __init__(self, data, status=200):
        self._data, self.status_code = data, status
        self.ok = status < 400

    def json(self):
        return self._data

    def raise_for_status(self):
        if not self.ok:
            raise ai.requests.HTTPError(str(self.status_code))


class FakeSession:
    """Routes POSTs by URL; records every call."""

    def __init__(self, tavily=None, groq=None, hf=None, jev=None):
        self.tavily, self.groq, self.hf, self.jev = tavily, groq, hf, jev
        self.calls = []

    def post(self, url, json=None, headers=None, timeout=None):
        self.calls.append(url)
        if url == ai.TAVILY_URL:
            return FakeResp({"results": self.tavily or []})
        if url == ai.GROQ_URL:
            return FakeResp({"choices": [{"message": {"content": self.groq}}]})
        if url == ai.HF_URL:
            return FakeResp(self.hf) if self.hf is not None else FakeResp({}, 503)
        if url == ai.JEV_URL:
            return FakeResp({"answers": self.jev}) if self.jev is not None else FakeResp({}, 500)
        raise AssertionError(url)


NEWS = [{"title": "Arsenal injury update", "url": "https://news.test/a", "content": "Saka ruled out with a hamstring injury."},
        {"title": "Chelsea team news", "url": "https://news.test/b", "content": "James doubtful."}]
ALL_KEYS = {k: "test" for k in ai.KEYS}


class AiTestCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.env = mock.patch.dict(os.environ, {"BOOKER_CACHE": self.tmp.name}, clear=False)
        self.env.start()
        for k in ai.KEYS:
            os.environ.pop(k, None)
        self.cwd = os.getcwd()
        os.chdir(self.tmp.name)  # so a real .env in the repo is never read

    def tearDown(self):
        os.chdir(self.cwd)
        self.env.stop()
        self.tmp.cleanup()

    def keys(self, **only):
        return mock.patch.dict(os.environ, only or ALL_KEYS)


class ConfigTests(AiTestCase):
    def test_dotenv_reads_values_and_ignores_comments(self):
        Path(".env").write_text("TAVILY_API_KEY=abc   # search\nGROQ_API_KEY=        # empty\n# HUGGINGFACE_API_KEY=x\n"
                                'TYPESAFE_API_KEY="q"\n')
        self.assertEqual(ai.key("TAVILY_API_KEY"), "abc")
        self.assertIsNone(ai.key("GROQ_API_KEY"))
        self.assertIsNone(ai.key("HUGGINGFACE_API_KEY"))
        self.assertEqual(ai.key("TYPESAFE_API_KEY"), "q")
        st = ai.status()
        self.assertTrue(st["research"])
        self.assertFalse(st["summary"])
        self.assertNotIn("abc", json.dumps(st))  # never echoes a key

    def test_drop_stale_keeps_undated_and_current(self):
        items = [{"title": "Preview", "url": "https://x.test/live-stream-1-16-2025"},
                 {"title": "Team news", "url": "https://x.test/news"},
                 {"title": "Brighton v Ipswich 2026 preview", "url": "https://x.test/2025/12/p"}]
        kept = ai.drop_stale(items, "2026-12-20T15:00:00Z")
        self.assertEqual([k["title"] for k in kept], ["Team news", "Brighton v Ipswich 2026 preview"])

    def test_split_fixture(self):
        self.assertEqual(ai.split_fixture("Arsenal vs Chelsea"), ("Arsenal", "Chelsea"))
        self.assertEqual(ai.split_fixture("Lecce v Inter"), ("Lecce", "Inter"))


class ExplainPickTests(AiTestCase):
    def test_without_search_key_it_explains_how_to_enable(self):
        out = ai.explain_pick("Arsenal vs Chelsea", "2099-01-01T15:00:00Z")
        self.assertFalse(out["configured"])
        self.assertIn("TAVILY_API_KEY", out["summary"])

    def test_full_flow_drops_invented_sources_and_caches(self):
        groq = json.dumps({"foundRecentNews": True, "summary": "Saka is out.",
                           "factors": [{"label": "Injury", "detail": "Saka out"}],
                           "sources": [{"title": "real", "url": "https://news.test/a"},
                                       {"title": "made up", "url": "https://invented.test/x"}]})
        s = FakeSession(tavily=NEWS, groq=groq, jev={"elevated_risk": {"noul": 0.81}})
        with self.keys():
            out = ai.explain_pick("Arsenal vs Chelsea", None, market="1X2", selection="Home", session=s)
            self.assertTrue(out["foundRecentNews"])
            self.assertEqual([x["url"] for x in out["sources"]], ["https://news.test/a"])
            self.assertEqual(out["newsRiskFlag"], {"flagged": True, "probability": 0.81})
            again = ai.explain_pick("Arsenal vs Chelsea", None, market="1X2", selection="Home", session=s)
        self.assertTrue(again["cached"])
        self.assertEqual(ai.status()["usedToday"], 1)  # the cached repeat didn't count

    def test_far_kickoff_skips_search(self):
        s = FakeSession(tavily=NEWS, groq=json.dumps({"foundRecentNews": False, "summary": "Too early."}))
        with self.keys():
            out = ai.explain_pick("Arsenal vs Chelsea", "2099-01-01T15:00:00Z", session=s)
        self.assertNotIn(ai.TAVILY_URL, s.calls)
        self.assertIn("team news doesn't exist yet", out["note"])
        self.assertIsNone(out["newsRiskFlag"])

    def test_search_only_lists_sources_without_groq(self):
        s = FakeSession(tavily=NEWS)
        with self.keys(TAVILY_API_KEY="t"):
            out = ai.explain_pick("Arsenal vs Chelsea", None, session=s)
        self.assertEqual(len(out["sources"]), 2)
        self.assertIn("GROQ_API_KEY", out["summary"])
        self.assertIsNone(out["newsRiskFlag"])

    def test_daily_limit(self):
        with self.keys(TAVILY_API_KEY="t"), mock.patch.object(ai, "DAILY_LIMIT", 1):
            ai.explain_pick("A vs B", None, session=FakeSession())
            out = ai.explain_pick("C vs D", None, session=FakeSession())
        self.assertIn("limit", out["summary"])


class RelevanceTests(AiTestCase):
    def test_ranks_by_similarity_and_applies_floor(self):
        items = [{"title": str(i), "url": f"u{i}", "content": ""} for i in range(6)]
        vecs = [[1, 0]] + [[1, 0], [0, 1], [0.9, 0.1], [0, 1], [0.5, 0.5], [0, 1]]
        with self.keys(HUGGINGFACE_API_KEY="h"):
            kept = ai.rank_by_relevance(items, session=FakeSession(hf=vecs))
        self.assertEqual([k["url"] for k in kept], ["u0", "u2", "u4"])

    def test_failure_keeps_results_unranked(self):
        items = [{"title": str(i), "url": f"u{i}", "content": ""} for i in range(6)]
        with self.keys(HUGGINGFACE_API_KEY="h"):
            kept = ai.rank_by_relevance(items, session=FakeSession(hf=None))
        self.assertEqual(len(kept), ai.KEEP_RESULTS)


class ExplainOutcomeTests(AiTestCase):
    def test_reason_must_be_one_of_the_choices(self):
        with self.keys():
            ok = ai.explain_outcome("A vs B", None, "1X2", "Home", "lost", 0.7, "0-2",
                                    session=FakeSession(tavily=NEWS, jev={"outcome_reason": {"choice": "disrupted", "confidence": 0.66}}))
            bad = ai.explain_outcome("C vs D", None, "1X2", "Home", "lost", 0.7, "0-2",
                                     session=FakeSession(tavily=NEWS, jev={"outcome_reason": {"choice": "bad luck"}}))
        self.assertEqual(ok["reason"], "disrupted")
        self.assertEqual(ok["confidence"], 0.66)
        self.assertIsNone(bad["reason"])


class LongOddsTests(unittest.TestCase):
    def test_required_edge_rises_with_odds(self):
        self.assertEqual(min_edge_for_odds(0.02, 1.5), 0.02)
        self.assertAlmostEqual(min_edge_for_odds(0.02, 4.0), 0.06)  # +2 points per point of odds, as published

    def test_filter(self):
        def cand(odds, edge):
            return Candidate("e", "A", "B", "L", 0, "1", "1X2", "", "1", "Home", odds, 1 / odds, edge=edge)
        logs = []
        kept = filter_long_odds([cand(1.8, 0.021), cand(4.0, 0.05), cand(4.0, 0.09)], 0.02, logs.append)
        self.assertEqual([c.edge for c in kept], [0.021, 0.09])
        self.assertTrue(logs)


class NewsRiskGradingTests(unittest.TestCase):
    def test_settled_picks_split_by_flag(self):
        with tempfile.TemporaryDirectory() as d:
            db = Path(d) / "h.db"
            cases = [("won", 0), ("lost", 1), ("lost", 1), ("won", None)]
            with history._db(db) as con:
                for i, (result, flagged) in enumerate(cases):
                    con.execute("INSERT INTO predictions (event_id, market_id, outcome_id, specifier, logged_ms, "
                                "market, pick, odds, book_prob, model_prob, win_prob, edge, result) "
                                "VALUES (?, '1', '1', '', 0, '1X2', 'Home', 1.8, 0.5, 0.6, 0.56, 0.05, ?)",
                                (f"e{i}", result))
            for i, (result, flagged) in enumerate(cases):
                if flagged is not None:
                    history.record_research(f"e{i}", "1", "1", "", True, {"flagged": bool(flagged), "probability": 0.9}, path=db)
            rows = {r["key"]: r for r in performance.model_report(db)["newsRisk"]}
        self.assertEqual(rows["Flagged: news risk"]["n"], 2)
        self.assertEqual(rows["Flagged: news risk"]["won"], 0)
        self.assertEqual(rows["Not flagged"]["won"], 1)


if __name__ == "__main__":
    unittest.main()
