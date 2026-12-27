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

from booker import db, quotes, scanner, stats, store, web
from booker.client import SportyBetError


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


class Schedule(unittest.TestCase):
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
