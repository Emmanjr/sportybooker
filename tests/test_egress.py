"""Hosted, every row read from the database is billed. These pin what may be read, and how often."""

import json
import os
import sqlite3
import tempfile
import time
import unittest
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from booker import db, history, live, performance, quotes, scanner, stats, store, team, web
from booker.client import SportyBetClient, SportyBetError


class Hosted(unittest.TestCase):
    """The hosted code paths, with an in-memory SQLite `files` table standing in for Postgres."""

    def setUp(self):
        self.con = sqlite3.connect(":memory:", check_same_thread=False)
        self.con.row_factory = sqlite3.Row
        self.con.executescript(store._SCHEMA)
        self.sql: list[str] = []
        self.con.set_trace_callback(self.sql.append)
        self.tmp = tempfile.TemporaryDirectory()

        @contextmanager
        def fake():
            yield self.con

        for p in (mock.patch.object(db, "hosted", return_value=True), mock.patch.object(store, "_db", fake),
                  mock.patch.dict(os.environ, {"BOOKER_HOME": self.tmp.name})):
            p.start()
            self.addCleanup(p.stop)
        self.addCleanup(self.tmp.cleanup)
        self.addCleanup(self.reset)
        self.reset()

    def reset(self):
        scanner._SNAPSHOT = None
        scanner._LOADED_AT[0], scanner._STORED_MS[0] = 0.0, 0
        quotes._CACHE.clear()
        store._MEMORY.clear()
        live.LiveClient._seen.clear()

    def put(self, path, body, at_ms):
        self.con.execute("INSERT OR REPLACE INTO files VALUES (?,?,?)", (store._key(path), body, at_ms))

    def test_sportradar_responses_never_touch_the_database(self):
        c = stats.StatsClient(cache_dir=Path(self.tmp.name) / "cache")
        resp = mock.Mock(json=lambda: {"doc": [{"event": "x", "data": {"matches": []}}]})
        with mock.patch.object(c.session, "get", return_value=resp) as get:
            for _ in range(3):
                self.assertEqual(c._get("stats_team_lastx/1/10"), {"matches": []})
        self.assertEqual(get.call_count, 1)  # still cached, on disk
        self.assertEqual(self.sql, [])

    def test_a_failed_cache_write_does_not_fail_the_fetch(self):
        c = stats.StatsClient(cache_dir=Path(self.tmp.name) / "cache")
        resp = mock.Mock(json=lambda: {"doc": [{"event": "x", "data": {"a": 1}}]})
        with mock.patch.object(c.session, "get", return_value=resp), \
                mock.patch.object(store, "write_scratch", side_effect=OSError("disk full")):
            self.assertEqual(c._get("p"), {"a": 1})

    def test_age_checks_do_not_download_the_body(self):
        self.put("a.json", "big", 5000)
        self.sql.clear()
        self.assertEqual(store.mtime("a.json"), 5.0)
        self.assertTrue(store.exists("a.json"))
        self.assertFalse(store.exists("missing.json"))
        self.assertFalse(any("body" in s for s in self.sql))

    def test_read_fresh_respects_age(self):
        now = int(time.time() * 1000)
        self.put("new.json", "n", now - 1000)
        self.put("old.json", "o", now - 100_000)
        self.assertEqual(store.read_fresh("new.json", 60), "n")
        self.assertIsNone(store.read_fresh("old.json", 60))

    def test_snapshot_is_downloaded_once_until_a_newer_scan(self):
        path = scanner.snapshot_path()
        self.put(path, json.dumps({"n": 1}), 1000)
        with mock.patch.object(scanner.json, "loads", wraps=json.loads) as loads:
            for _ in range(4):
                scanner._LOADED_AT[0] = 0.0  # RELOAD_S has passed
                self.assertEqual(scanner.latest(), {"n": 1})
            self.assertEqual(loads.call_count, 1)
            self.put(path, json.dumps({"n": 2}), 2000)
            scanner._LOADED_AT[0] = 0.0
            self.assertEqual(scanner.latest(), {"n": 2})

    def check(self, client, finished_ms):
        now = int(time.time() * 1000)
        snap = {"finishedMs": finished_ms, "priceMap": {"e1|1||1": 2.0, "e2|1||1": 3.0},
                "fixtureList": [{"eventId": "e1", "startMs": now + 3_600_000}, {"eventId": "e2", "startMs": now + 3_600_000}]}
        legs = [web.SlipLeg(eventId=e, marketId="1", outcomeId="1", odds=o) for e, o in (("e1", 2.0), ("e2", 3.0), ("zz", 2.0))]
        with mock.patch.object(scanner, "latest", return_value=snap), \
                mock.patch.object(quotes, "SportyBetClient", return_value=client):
            return web.slip_check(web.SlipCheck(legs=legs))

    def test_slip_check_asks_for_live_prices_when_the_scan_is_old(self):
        def detail(eid):
            if eid == "e2":
                raise SportyBetError("down")
            return {"eventId": eid, "markets": [{"id": "1", "outcomes": [{"id": "1", "isActive": 1, "odds": "1.70"}]}]}

        client = mock.Mock(event_detail=mock.Mock(side_effect=detail))
        old = int(time.time() * 1000) - 5 * 3_600_000
        r = self.check(client, old)
        a, b, unknown = r["legs"]
        self.assertEqual((a["now"], a["moved"]), (1.7, True))
        self.assertEqual((b["now"], b["checkedMs"]), (3.0, old))  # SportyBet didn't answer: the scan's price, dated
        self.assertIsNone(unknown["now"])
        self.assertEqual(r["checkedMs"], old)
        self.check(client, old)
        self.assertEqual(sorted(c.args[0] for c in client.event_detail.call_args_list), ["e1", "e2"])  # cached; no zz

    def test_a_price_no_longer_offered_is_unknown(self):
        client = mock.Mock(event_detail=mock.Mock(side_effect=lambda e: {"eventId": e, "markets": []}))
        self.assertIsNone(self.check(client, 1)["legs"][0]["now"])

    def test_slip_check_uses_a_recent_scan_as_is(self):
        client = mock.Mock()
        self.check(client, int(time.time() * 1000) - 60_000)
        client.event_detail.assert_not_called()

    def test_an_unchanged_file_is_downloaded_once(self):
        self.put("fx.json", "v1", int(time.time() * 1000) - 5000)
        with mock.patch.object(store, "_remember", wraps=store._remember) as fetched:
            self.assertEqual([store.read_fresh("fx.json", 60) for _ in range(3)], ["v1"] * 3)
            self.assertEqual(fetched.call_count, 1)
            self.put("fx.json", "v2", int(time.time() * 1000) - 1000)  # written by another instance
            self.assertEqual(store.read_fresh("fx.json", 60), "v2")
        self.assertIsNone(store.read_fresh("fx.json", 0.5))  # the kept copy ages out too

    def test_the_scanning_instance_does_not_download_its_own_snapshot(self):
        scanner._save({"n": 1})
        scanner._LOADED_AT[0] = 0.0
        with mock.patch.object(scanner.json, "loads") as loads:
            self.assertEqual(scanner.latest(), {"n": 1})
        loads.assert_not_called()

    def test_a_database_blip_keeps_the_last_snapshot(self):
        scanner._save({"n": 1})
        with mock.patch.object(store, "read_newer", side_effect=RuntimeError("connection lost")):
            scanner._LOADED_AT[0] = 0.0
            self.assertEqual(scanner.latest(), {"n": 1})
            scanner._SNAPSHOT = None
            self.assertRaises(RuntimeError, scanner.latest)

    def test_model_report_is_worked_out_once_per_change(self):
        with mock.patch.object(performance, "model_report", return_value={"settled": 1}) as work, \
                mock.patch.object(history, "grading_version", side_effect=[[1], [1], [2]]):
            for _ in range(3):
                self.assertEqual(performance.cached_model_report(), {"settled": 1})
        self.assertEqual(work.call_count, 2)

    def test_scratch_pruning_and_failed_writes_leave_no_files(self):
        d = Path(self.tmp.name) / "scratch"
        store.write_scratch(d / "old.json", "x")
        os.utime(d / "old.json", (1, 1))
        store.write_scratch(d / "new.json", "x")
        self.assertEqual(store.prune_scratch(d, 3600), 1)
        with mock.patch.object(Path, "replace", side_effect=OSError("disk full")):
            self.assertRaises(OSError, store.write_scratch, d / "bad.json", "x")
        self.assertEqual([p.name for p in d.iterdir()], ["new.json"])

    def test_local_caches_are_never_pruned(self):
        d = Path(self.tmp.name) / "scratch"
        store.write_scratch(d / "old.json", "x")
        os.utime(d / "old.json", (1, 1))
        with mock.patch.object(db, "hosted", return_value=False):
            self.assertEqual(store.prune_scratch(d, 3600), 0)
        self.assertTrue((d / "old.json").exists())


class Narrowed(unittest.TestCase):
    """Queries over tables that only grow ask for what they need."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.db = Path(tmp.name) / "h.db"
        row = {"eventId": "e1", "marketId": "1", "outcomeId": "1", "specifier": "", "status": "published", "startTime": None,
               "odds": 2.0, "fixture": "FC Köln vs Leeds", "winProb": 0.6}
        history.record_feed([row, {**row, "eventId": "e2", "status": "held"}, {**row, "eventId": "e3", "fixture": "A vs B"}],
                            self.db, now_ms=1000)

    def test_feed_filters(self):
        ids = lambda **k: [r["event_id"] for r in history.list_feed(0, self.db, **k)]  # noqa: E731
        self.assertEqual(ids(status="published"), ["e1", "e3"])
        self.assertEqual(ids(pick=("e2", "1", "", "1")), ["e2"])
        self.assertEqual(ids(status="published", fixture_has="FC Köln"), ["e1"])
        self.assertEqual(team._booker_on("FC Köln", self.db)["picks"], 1)
        self.assertEqual(history.feed_counts(1000, self.db), {"published": 2, "held": 1})
        self.assertEqual(history.feed_counts(1001, self.db), {})

    def test_code_counts_and_slip_status(self):
        sel = {"eventId": "e1", "marketId": "1", "outcomeId": "1", "odds": 2.0}
        a = history.record({"selections": [sel], "booking": {"shareCode": "ABC"}}, path=self.db)
        history.record({"selections": [sel]}, path=self.db)
        self.assertEqual(history.code_counts(0, self.db)[0], 1)
        self.assertEqual(history.code_counts(2**52, self.db)[0], 0)
        with history._db(self.db) as con:
            con.execute("UPDATE slips SET status = 'won' WHERE id = ?", (a,))
        self.assertEqual(len(history.list_slips(path=self.db, status="pending")), 1)
        self.assertEqual(len(history.list_slips(path=self.db)), 2)


class Upstream(unittest.TestCase):
    def test_live_matches_are_asked_for_once_between_viewers(self):
        live.LiveClient._seen.clear()
        self.addCleanup(live.LiveClient._seen.clear)
        with mock.patch.object(SportyBetClient, "event_detail", side_effect=[{"status": 1}, SportyBetError("429")]) as ask:
            self.assertEqual([live.LiveClient().event_detail("a", 1) for _ in range(3)], [{"status": 1}] * 3)
            self.assertEqual([live.LiveClient().event_detail("b", 1) for _ in range(3)], [{}] * 3)
        self.assertEqual(ask.call_count, 2)

    def scan(self, requests, refused):
        st = mock.Mock(requests=requests, refused=refused)
        client = mock.Mock(iter_upcoming_events=mock.Mock(return_value=[]))
        with mock.patch.object(scanner, "rate_candidates", return_value=([], {"rated": 0, "unrated": 0})), \
                mock.patch.object(scanner, "latest", return_value=None), mock.patch.object(scanner, "_save") as save:
            try:
                scanner.run_scan(client, st, cache_dir=None, record=False)
            finally:
                self.saved = save.call_count

    def test_a_throttled_scan_keeps_the_previous_predictions(self):
        with self.assertRaisesRegex(RuntimeError, "Sportradar refused 60 of 100"):
            self.scan(100, 60)
        self.assertEqual(self.saved, 0)
        self.scan(100, 5)
        self.assertEqual(self.saved, 1)

    def test_refusals_are_told_apart_from_missing_data(self):
        import requests

        with tempfile.TemporaryDirectory() as d:
            c = stats.StatsClient(cache_dir=Path(d))
            for code in (404, 429, 503):
                resp = requests.Response()
                resp.status_code = code
                with mock.patch.object(c.session, "get", return_value=resp):
                    c._get(f"x/{code}")
            with mock.patch.object(c.session, "get", side_effect=requests.ConnectionError()):
                c._get("x/down")
        self.assertEqual((c.requests, c.refused), (4, 3))


class Schedule(unittest.TestCase):
    def test_settle_only_cron_needs_the_secret_and_does_not_scan(self):
        with mock.patch.dict(os.environ, {"CRON_SECRET": "c"}), mock.patch.object(scanner, "start") as start, \
                mock.patch.object(web, "_settle_once", return_value={"last": None}) as settle:
            client = TestClient(web.app)
            self.assertEqual(client.post("/api/cron/settle").status_code, 401)
            settle.assert_not_called()
            self.assertEqual(client.post("/api/cron/settle", headers={"Authorization": "Bearer c"}).status_code, 200)
        settle.assert_called_once()
        start.assert_not_called()

    def test_next_run_is_8_12_or_18_in_lagos(self):
        def nxt(h, m=0):
            ms = int(datetime(2026, 12, 27, h, m, tzinfo=timezone.utc).timestamp() * 1000)
            return datetime.fromtimestamp(scanner.next_hosted_scan_ms(ms) / 1000, timezone.utc).strftime("%d %H:%M")

        self.assertEqual([nxt(0), nxt(7), nxt(10, 59), nxt(12), nxt(17)],
                         ["27 07:00", "27 11:00", "27 11:00", "27 17:00", "28 07:00"])

    def test_schedule_text(self):
        with mock.patch.object(db, "hosted", return_value=True):
            self.assertEqual(scanner.schedule_text(), "at 8am, 12pm and 6pm (Lagos time)")

    def test_failed_scan_is_tried_once_more(self):
        def start(wait):
            scanner.STATE.error = "boom"
            return True

        with mock.patch.dict(os.environ, {"CRON_SECRET": "c"}), \
                mock.patch.object(scanner, "STATE", scanner.ScanState()), \
                mock.patch.object(scanner, "start", side_effect=start) as s, \
                mock.patch.object(web, "RETRY_PAUSE_S", 0), \
                mock.patch.object(web, "_settle_once", return_value={}):
            TestClient(web.app).post("/api/cron/tick", headers={"Authorization": "Bearer c"})
        self.assertEqual(s.call_count, 2)

    def test_started_matches_leave_the_published_list(self):
        snap = {"published": [{"eventId": e, "marketId": "1", "outcomeId": "1", "odds": 2.0, "startTime": t}
                              for e, t in (("past", "2020-01-01T00:00:00+00:00"), ("next", "2999-01-01T00:00:00+00:00"))]}
        with tempfile.TemporaryDirectory() as d, mock.patch.dict(os.environ, {"BOOKER_HOME": d}), \
                mock.patch.object(scanner, "latest", return_value=snap):
            self.assertEqual([p["eventId"] for p in web._feed_payload()["published"]], ["next"])


if __name__ == "__main__":
    unittest.main()
