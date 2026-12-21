"""Play safe limits, My bets, alerts, price tracking, closing price, the Odds API matcher and the new endpoints."""

import os
import tempfile
import time
from datetime import datetime
import unittest
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from booker import account, alerts, history, oddsapi, prices, scanner, team, web

H = 3_600_000
DAY = 86_400_000


def _feed_row(eid="e1", odds=2.0, start_ms=None, status="published", win=0.55, **kw):
    return {"eventId": eid, "marketId": "18", "outcomeId": "13", "specifier": "total=2.5", "status": status,
            "startTime": None, "league": "Premier League", "fixture": "Brentford vs Nottingham Forest",
            "market": "Over/Under (2.5)", "pick": "Under 2.5", "odds": odds, "bookProb": 0.5, "modelProb": win,
            "winProb": win, "edge": win * odds - 1, "confidence": 3, **kw}


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db = Path(self.tmp.name) / "history.db"

    def tearDown(self):
        self.tmp.cleanup()


class LimitTests(Base):
    def test_lowering_applies_now_raising_waits(self):
        now = 1_800_000_000_000
        account.set_limits({"daily_stake": 5000}, self.db, now)  # first limit: applies at once
        self.assertEqual(account.get_limits(self.db, now)["limits"]["daily_stake"], 5000)
        account.set_limits({"daily_stake": 3000}, self.db, now)  # lower: at once
        self.assertEqual(account.get_limits(self.db, now)["limits"]["daily_stake"], 3000)
        out = account.set_limits({"daily_stake": 8000}, self.db, now)  # higher: waits 24 h
        self.assertEqual(out["limits"]["daily_stake"], 3000)
        self.assertEqual(out["pending"][0]["effective_ms"], now + DAY)
        self.assertEqual(account.get_limits(self.db, now + DAY + 1)["limits"]["daily_stake"], 8000)

    def test_removing_a_limit_waits_and_can_be_cancelled(self):
        now = 1_800_000_000_000
        account.set_limits({"max_slip": 2000}, self.db, now)
        out = account.set_limits({"max_slip": None}, self.db, now)
        self.assertEqual(out["limits"]["max_slip"], 2000)
        out = account.cancel_change(out["pending"][0]["id"], self.db)
        self.assertEqual(out["pending"], [])

    def test_booking_block(self):
        now = int(time.time() * 1000)
        self.assertIsNone(account.booking_block(1000, self.db, now))
        account.set_limits({"daily_stake": 5000, "max_slip": 2000}, self.db, now)
        self.assertIn("largest-stake", account.booking_block(2500, self.db, now))
        account.add_bet(4000, 2.0, label="x", path=self.db, now_ms=now)
        self.assertIn("past the daily limit", account.booking_block(1500, self.db, now))
        account.add_bet(1000, 2.0, label="y", path=self.db, now_ms=now)
        self.assertIn("today's stake limit", account.booking_block(None, self.db, now))

    def test_break_blocks_and_cannot_be_shortened(self):
        now = int(time.time() * 1000)
        account.take_break(7, self.db, now)
        self.assertIn("break", account.booking_block(100, self.db, now))
        account.take_break(1, self.db, now)  # shorter: keeps the 7 days
        self.assertGreater(account.on_break(self.db, now), now + 6 * DAY)
        with self.assertRaises(ValueError):
            account.update_settings({"breakUntil": None}, self.db)


class PlaySafeLoopholes(Base):
    def test_deleting_or_reopening_bets_keeps_the_limits(self):
        now = int(time.time() * 1000)
        account.set_limits({"daily_stake": 5000, "weekly_loss": 1000}, self.db, now)
        b = account.add_bet(4000, 2.0, label="x", path=self.db, now_ms=now)
        account.settle_bet(b, "lost", path=self.db)
        self.assertEqual(account.usage(self.db, now)["lossWeek"], 4000)
        account.settle_bet(b, "open", path=self.db)  # changed back: still counts as the loss it was
        self.assertEqual(account.usage(self.db, now)["lossWeek"], 4000)
        self.assertTrue(account.delete_bet(b, self.db))
        u = account.usage(self.db, now)
        self.assertEqual((u["stakedToday"], u["lossWeek"]), (4000, 4000))
        self.assertEqual(account.bets_report(30, self.db, now)["placed"], 0)  # gone from My bets
        self.assertIn("loss limit", account.booking_block(100, self.db, now))

    def test_a_code_is_never_refused_for_want_of_a_stake(self):
        """A booking code reserves a betslip, it doesn't place a bet, so a limit can't block one outright.
        A stake you do give is still checked against the limit."""
        now = int(time.time() * 1000)
        account.set_limits({"max_slip": 2000}, self.db, now)
        self.assertIsNone(account.booking_block(None, self.db, now))
        self.assertIsNone(account.booking_block(1500, self.db, now))
        self.assertIn("largest-stake-per-slip", account.booking_block(2500, self.db, now))

    def test_a_limit_already_reached_still_stops_a_code(self):
        now = int(time.time() * 1000)
        account.set_limits({"daily_stake": 5000}, self.db, now)
        account.add_bet(5000, 2.0, label="x", path=self.db, now_ms=now)
        self.assertIn("today's stake limit", account.booking_block(None, self.db, now).lower())
        self.assertIn("today's stake limit", account.booking_block(100, self.db, now).lower())

    def test_deleting_local_data_keeps_break_and_limits(self):
        now = int(time.time() * 1000)
        account.set_limits({"daily_stake": 5000}, self.db, now)
        account.take_break(7, self.db, now)
        account.add_bet(3000, 2.0, label="x", path=self.db, now_ms=now)
        account.update_settings({"bankroll": 1000}, self.db)
        account.delete_personal_data(self.db, now)
        u = account.usage(self.db, now)
        self.assertIsNotNone(u["breakUntil"])
        self.assertEqual((u["limits"]["daily_stake"], u["stakedToday"]), (5000, 3000))
        self.assertIsNone(account.get_settings(self.db)["bankroll"])

    def test_day_starts_at_the_users_midnight(self):
        from zoneinfo import ZoneInfo

        lagos = ZoneInfo("Africa/Lagos")  # UTC+1: 23:30 UTC is already tomorrow in Lagos
        now = int(datetime(2026, 12, 18, 23, 30, tzinfo=ZoneInfo("UTC")).timestamp() * 1000)
        start = account._start_of_day_ms(now, lagos)
        self.assertEqual(datetime.fromtimestamp(start / 1000, lagos), datetime(2026, 12, 19, tzinfo=lagos))
        account.update_settings({"timeZone": "Africa/Lagos"}, self.db)
        with mock.patch.object(account.db, "hosted", return_value=False):
            self.assertEqual(str(account.zone(self.db)), "Africa/Lagos")


class BetTests(Base):
    def test_report_and_slip_sync(self):
        now = int(time.time() * 1000)
        sid = history.record({"totalOdds": 3.0, "booking": {"shareCode": "BK1"},
                              "selections": [{"eventId": "e", "fixture": "A vs B", "marketId": "1", "outcomeId": "1",
                                              "pick": "Home", "odds": 3.0}]}, kind="slip", path=self.db)
        account.add_bet(1000, None, slip_id=sid, suggested=800, path=self.db, now_ms=now)
        b2 = account.add_bet(500, 2.0, code="XYZ", label="own", path=self.db, now_ms=now)
        account.settle_bet(b2, "lost", path=self.db)
        with history._db(self.db) as con:
            con.execute("UPDATE slips SET status='won' WHERE id=?", (sid,))
        r = account.bets_report(30, self.db, now)
        self.assertEqual(r["placed"], 2)
        self.assertEqual(r["won"], 1)
        self.assertAlmostEqual(r["net"], 3000 - 1000 - 500)
        self.assertEqual(r["aboveSuggestion"], 1)
        self.assertEqual(r["bySource"]["booker"]["n"], 1)
        self.assertEqual(account.usage(self.db, now)["lossWeek"], 0)  # net positive week


class AlertTests(Base):
    def test_value_alert_once_per_scan_and_respects_leagues(self):
        snap = {"startedMs": 1, "published": [{**_feed_row(), "eventId": "e1"}, {**_feed_row(), "eventId": "e2", "league": "Serie A"}]}
        self.assertEqual(alerts.after_scan(snap, None, self.db), 1)
        self.assertEqual(alerts.after_scan(snap, None, self.db), 0)  # dedupe
        self.assertIn("2 new value picks", account.list_alerts(path=self.db)["alerts"][0]["title"])
        account.update_settings({"leagues": ["Serie A"]}, self.db)
        snap2 = {**snap, "startedMs": 2}
        alerts.after_scan(snap2, None, self.db)
        self.assertTrue(account.list_alerts(path=self.db)["alerts"][0]["title"].startswith("1 new value pick: "))
        account.mark_read(None, self.db)
        self.assertEqual(account.list_alerts(path=self.db)["unread"], 0)

    def test_price_move_on_saved_slip(self):
        now = int(time.time() * 1000)
        history.record({"totalOdds": 2.05, "selections": [{"eventId": "e1", "fixture": "A vs B", "marketId": "18",
                        "specifier": "total=2.5", "outcomeId": "13", "pick": "Under 2.5", "odds": 2.05, "modelProb": 0.54,
                        "startTime": "2099-01-01T15:00:00+00:00"}]}, kind="slip", path=self.db)
        snap = {"startedMs": 5, "published": [], "priceMap": {prices.key("e1", "18", "total=2.5", "13"): 1.80}}
        account.update_settings({"notify": {"value": False}}, self.db)
        self.assertEqual(alerts.after_scan(snap, None, self.db, now), 1)
        a = account.list_alerts(path=self.db)["alerts"][0]
        self.assertIn("2.05 → 1.80", a["body"])
        self.assertIn("no longer value", a["body"])


class PriceTests(Base):
    def test_record_only_changes_and_closing(self):
        now = int(time.time() * 1000)
        start = now + 2 * H
        history.record_feed([_feed_row(odds=2.05)], self.db, now - H)
        with history._db(self.db) as con:
            con.execute("UPDATE feed SET start_ms=?", (start,))
        k = prices.key("e1", "18", "total=2.5", "13")
        self.assertEqual(prices.record_prices({k: 2.05}, {"e1": start}, self.db, now), 1)
        self.assertEqual(prices.record_prices({k: 2.05}, {"e1": start}, self.db, now + 1000), 0)
        self.assertEqual(prices.record_prices({k: 1.95}, {"e1": start}, self.db, now + 2000), 1)
        self.assertEqual([p["odds"] for p in prices.history_for("e1", "18", "total=2.5", "13", self.db)], [2.05, 1.95])
        rows = prices.closing_rows(0, self.db, start + 1)
        self.assertEqual(rows[0]["closing"], 1.95)
        self.assertAlmostEqual(rows[0]["gain"], 2.05 / 1.95 - 1)
        rep = prices.closing_report(0, self.db, start + 1)
        self.assertEqual(rep["n"], 1)
        self.assertEqual(rep["beat"], 1.0)
        self.assertEqual(rep["recent"][0]["read"], "Waiting for result")


class OddsApiTests(unittest.TestCase):
    EVENTS = [{"home_team": "Brentford", "away_team": "Nottingham Forest", "bookmakers": [
        {"key": "williamhill", "title": "William Hill", "markets": [
            {"key": "totals", "outcomes": [{"name": "Under", "price": 2.0, "point": 2.5}, {"name": "Over", "price": 1.8, "point": 2.5}]},
            {"key": "h2h", "outcomes": [{"name": "Brentford", "price": 2.3}, {"name": "Draw", "price": 3.3}]}]},
        {"key": "skybet", "title": "Sky Bet", "markets": [
            {"key": "totals", "outcomes": [{"name": "Under", "price": 1.9, "point": 2.5}]}]}]}]

    def test_team_matching(self):
        self.assertIsNotNone(oddsapi.find_event(self.EVENTS, "Brentford FC", "Nottingham Forest"))
        self.assertIsNone(oddsapi.find_event(self.EVENTS, "Arsenal", "Nottingham Forest"))
        for a, b, same in [("Manchester City", "Manchester United", False), ("Man Utd", "Manchester United", True),
                           ("Real Madrid", "Atletico Madrid", False), ("Atlético Madrid", "Atletico Madrid", True),
                           ("Sheffield United", "Sheffield Wednesday", False), ("Paris SG", "Paris Saint Germain", True)]:
            self.assertEqual(oddsapi._same_team(a, b), same, (a, b))
        self.assertEqual(oddsapi.sport_key("England", "Premier League"), "soccer_epl")

    def test_compare_same_line(self):
        pick = {"fixture": "Brentford vs Nottingham Forest", "country": "England", "tournament": "Premier League",
                "marketId": "18", "outcomeId": "13", "specifier": "total=2.5", "pick": "Under 2.5", "modelProb": 0.54}
        with mock.patch.object(oddsapi, "league_odds", return_value=(self.EVENTS, None)):
            out = oddsapi.compare(pick)
        self.assertEqual([b["book"] for b in out["books"]], ["William Hill", "Sky Bet"])
        self.assertAlmostEqual(out["books"][0]["edge"], 0.54 * 2.0 - 1)
        dc = oddsapi.compare({**pick, "marketId": "10"})
        self.assertEqual(dc["books"], [])
        self.assertIn("match result and goals", dc["note"])

    def test_budget_stops_calls(self):
        with mock.patch.object(oddsapi, "api_key", return_value="k"), \
                mock.patch.object(oddsapi, "_calls_today", return_value=oddsapi.DAILY_CALLS), \
                mock.patch.object(oddsapi, "_cache_dir", return_value=Path(tempfile.mkdtemp())):
            ev, why = oddsapi.league_odds("soccer_epl")
        self.assertIsNone(ev)
        self.assertIn("budget", why)


class EndpointTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.env = mock.patch.dict(os.environ, {"BOOKER_HOME": self.tmp.name})
        self.env.start()
        scanner._SNAPSHOT = {"published": [], "held": [], "pool": [], "finishedMs": 1, "priceMap": {},
                             "fixtureList": [{"eventId": "e1", "home": "Brentford", "away": "Nottingham Forest",
                                              "homeId": "sr:competitor:50", "awayId": "sr:competitor:14",
                                              "startMs": int(time.time() * 1000) - 60_000, "league": "Premier League",
                                              "model": {"home": 0.44, "draw": 0.29, "away": 0.27}}]}
        self.client = TestClient(web.app)

    def tearDown(self):
        scanner._SNAPSHOT = None
        self.env.stop()
        self.tmp.cleanup()

    def test_old_x_sign_off_is_replaced(self):
        from booker import account
        self.client.patch("/api/account/settings", json={"xFooter": account.OLD_X_FOOTER})
        self.assertEqual(self.client.get("/api/account").json()["settings"]["xFooter"], account.X_FOOTER)
        self.assertNotIn("BettingTips", account.X_FOOTER)
        self.client.patch("/api/account/settings", json={"xFooter": "my own words"})
        self.assertEqual(self.client.get("/api/account").json()["settings"]["xFooter"], "my own words")

    def test_news_risk_is_read_from_a_cached_briefing_only(self):
        from booker import ai
        fx = f"A vs B {time.time_ns()}"  # the AI cache can outlive one test run
        self.assertIsNone(ai.cached_news_risk(fx, "2026-12-20T15:00:00Z", "1X2", "Home"))
        ai._cache_put(ai._cache_name("pick", "football", "2026-12-20", fx, "1X2", "Home"),
                      {"newsRiskFlag": {"flagged": True, "probability": 0.98}})
        self.assertAlmostEqual(ai.cached_news_risk(fx, "2026-12-20T15:00:00Z", "1X2", "Home"), 0.98)

    def test_limits_block_booking(self):
        self.client.put("/api/account/limits", json={"max_slip": 1000})
        r = self.client.post("/api/book", json={"selections": [{"eventId": "e1", "marketId": "1", "outcomeId": "1"}],
                                                "stake": 5000})
        self.assertEqual(r.status_code, 403)
        self.assertIn("largest-stake", r.json()["detail"])

    def test_break_blocks_accumulators(self):
        self.assertEqual(self.client.post("/api/account/break", json={"days": 3}).status_code, 422)
        self.client.post("/api/account/break", json={"days": 1})
        self.assertEqual(self.client.post("/api/accumulators", json={"target": 3}).status_code, 403)

    def test_bets_alerts_search_slip_check(self):
        bid = self.client.post("/api/bets", json={"stake": 1000, "odds": 2.5, "code": "ABC"}).json()["id"]
        self.client.patch(f"/api/bets/{bid}", json={"status": "won"})
        self.assertEqual(self.client.get("/api/bets").json()["net"], 1500)
        self.assertEqual(self.client.get("/api/alerts").json()["unread"], 0)
        self.assertEqual(self.client.get("/api/search?q=brent").json()[0]["name"], "Brentford")
        chk = self.client.post("/api/slip/check", json={"legs": [{"eventId": "e1", "marketId": "1", "outcomeId": "1", "odds": 2}]}).json()
        self.assertTrue(chk["legs"][0]["started"])
        self.assertTrue(self.client.get("/api/account/export.csv").text.startswith("type,"))
        self.assertEqual(self.client.get("/api/record/closing").json()["n"], 0)

    def test_settings_and_pause(self):
        self.assertEqual(self.client.patch("/api/account/settings", json={"nope": 1}).status_code, 422)
        s = self.client.patch("/api/account/settings", json={"oddsFormat": "fractional"}).json()
        self.assertEqual(s["oddsFormat"], "fractional")
        with mock.patch.object(web, "_probe_sportybet", return_value={"status": "Healthy", "latencyMs": 1, "error": None, "okMs": 1}):
            ops = self.client.post("/api/ops/pause", json={"paused": True, "reason": "checking a data problem"}).json()
        self.assertTrue(ops["paused"])
        p = self.client.get("/api/predictions").json()
        self.assertEqual(p["paused"]["reason"], "checking a data problem")

    def test_watchlist(self):
        out = self.client.post("/api/watchlist", json={"teamId": "sr:competitor:50", "name": "Brentford"}).json()
        self.assertEqual(out[0]["next"]["opponent"], "Nottingham Forest")
        self.assertEqual(team.search("forest")[0]["type"], "team")


if __name__ == "__main__":
    unittest.main()
