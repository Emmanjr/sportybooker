"""Hosting pieces: the Postgres adapter's SQL translation, the admin login gate and the cron endpoint."""

import os
import unittest
from unittest import mock

from booker import db


class SqlTranslation(unittest.TestCase):
    def test_placeholders_skip_string_literals_and_escape_percent(self):
        self.assertEqual(db._placeholders("SELECT * FROM t WHERE a = ? AND b = '?' AND c LIKE 'x%'"),
                         "SELECT * FROM t WHERE a = %s AND b = '?' AND c LIKE 'x%%'")

    def test_schema_widens_types_and_drops_comments(self):
        stmts = db.schema_to_pg("""
            -- a comment; with a semicolon
            CREATE TABLE IF NOT EXISTS slips (id INTEGER PRIMARY KEY AUTOINCREMENT, created_ms INTEGER, p REAL);
            CREATE TABLE IF NOT EXISTS bets (id INTEGER PRIMARY KEY, stake REAL NOT NULL);
            CREATE TABLE IF NOT EXISTS watchlist (team_id INTEGER PRIMARY KEY, name TEXT);
        """)
        self.assertEqual(len(stmts), 3)
        self.assertIn("id BIGSERIAL PRIMARY KEY, created_ms BIGINT, p DOUBLE PRECISION", stmts[0])
        self.assertIn("id BIGSERIAL PRIMARY KEY, stake DOUBLE PRECISION NOT NULL", stmts[1])
        self.assertIn("team_id BIGINT PRIMARY KEY", stmts[2])  # not auto-numbered: the app supplies it

    def test_row_reads_like_sqlite_row(self):
        from decimal import Decimal

        r = db.Row((1, Decimal("2.5"), "x"), ("id", "avg", "name"))
        self.assertEqual((r[0], r["avg"], r["name"]), (1, 2.5, "x"))
        self.assertIsInstance(r["avg"], float)
        self.assertEqual(dict(r), {"id": 1, "avg": 2.5, "name": "x"})

    def test_url_drops_params_libpq_rejects(self):
        url = db._libpq_url("postgres://u:p@h:6543/postgres?sslmode=require&supa=base-pooler.x&pgbouncer=true")
        self.assertEqual(url, "postgres://u:p@h:6543/postgres?sslmode=require")

    def test_sqlite_unless_a_database_url_is_set(self):
        with mock.patch.dict(os.environ, {}, clear=True):
            self.assertFalse(db.hosted())
        with mock.patch.dict(os.environ, {"POSTGRES_URL": "postgres://h/db"}, clear=True):
            self.assertTrue(db.hosted())
        with mock.patch.dict(os.environ, {"POSTGRES_URL": "postgres://h/db", "BOOKER_DATABASE_URL": "sqlite"},
                             clear=True):
            self.assertFalse(db.hosted())


class AuthGate(unittest.TestCase):
    """Supabase sign-in: tokens are ES256 JWTs checked against the project's JWKS (faked here with a local key)."""

    URL = "https://proj.supabase.co"

    def setUp(self):
        import tempfile

        import jwt
        from cryptography.hazmat.primitives.asymmetric import ec
        from fastapi.testclient import TestClient

        from booker import users, web

        self.jwt, self.users, self.web = jwt, users, web
        self.key = ec.generate_private_key(ec.SECP256R1())
        self.tmp = tempfile.TemporaryDirectory()
        self.patches = [
            mock.patch.dict(os.environ, {"BOOKER_HOME": self.tmp.name, "SUPABASE_URL": self.URL,
                                         "BOOKER_ADMIN_EMAILS": "boss@example.com"}),
            mock.patch.object(users, "auth_enabled", return_value=True),
            mock.patch.object(users, "_jwks_client", return_value=mock.Mock(
                get_signing_key_from_jwt=lambda t: mock.Mock(key=self.key.public_key()))),
        ]
        for p in self.patches:
            p.start()
        users._SEEN.clear()
        self.client = TestClient(web.app)

    def tearDown(self):
        for p in reversed(self.patches):
            p.stop()
        self.tmp.cleanup()

    def token(self, sub: str, email: str, **over) -> dict:
        import time

        claims = {"sub": sub, "email": email, "role": "authenticated", "aud": "authenticated",
                  "iss": f"{self.URL}/auth/v1", "exp": int(time.time()) + 3600, **over}
        t = self.jwt.encode(claims, self.key, algorithm="ES256", headers={"kid": "k1"})
        return {"Authorization": f"Bearer {t}"}

    def test_local_machine_has_no_sign_in(self):
        with mock.patch.object(self.users, "auth_enabled", return_value=False):
            self.assertEqual(self.client.get("/api/alerts").status_code, 200)
            self.assertTrue(self.client.get("/api/session").json()["user"]["local"])

    def test_hosted_without_supabase_stays_closed(self):
        with mock.patch.object(self.users, "auth_enabled", return_value=False), \
                mock.patch.dict(os.environ, {"BOOKER_DATABASE_URL": "postgres://h/db"}):
            self.assertEqual(self.client.get("/api/options").status_code, 503)

    def test_visitor_reads_public_pages_but_not_personal_ones(self):
        self.assertEqual(self.client.get("/api/options").status_code, 200)
        s = self.client.get("/api/session").json()
        self.assertEqual((s["auth"]["url"], s["user"]), (self.URL, None))
        self.assertEqual(self.client.get("/api/alerts").status_code, 401)
        self.assertEqual(self.client.post("/api/bets", json={"stake": 100, "odds": 2.0}).status_code, 401)

    def test_bad_tokens_are_visitors(self):
        expired = self.token("u1", "a@example.com", exp=1)
        wrong_aud = self.token("u1", "a@example.com", aud="other")
        for h in (expired, wrong_aud, {"Authorization": "Bearer junk"}):
            self.assertEqual(self.client.get("/api/alerts", headers=h).status_code, 401)

    def test_users_only_see_their_own_data(self):
        a, b = self.token("user-a", "a@example.com"), self.token("user-b", "b@example.com")
        r = self.client.post("/api/bets", json={"stake": 100, "odds": 2.0, "label": "A's bet"}, headers=a)
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual([x["label"] for x in self.client.get("/api/bets", headers=a).json()["bets"]], ["A's bet"])
        self.assertEqual(self.client.get("/api/bets", headers=b).json()["bets"], [])
        self.client.patch("/api/account/settings", json={"bankroll": 5000}, headers=a)
        self.assertEqual(self.client.get("/api/account", headers=a).json()["settings"]["bankroll"], 5000)
        self.assertIsNone(self.client.get("/api/account", headers=b).json()["settings"]["bankroll"])
        self.assertEqual(self.client.get("/api/session", headers=b).json()["user"]["email"], "b@example.com")

    def test_admin_only_parts(self):
        user, boss = self.token("u1", "a@example.com"), self.token("u2", "boss@example.com")
        self.assertEqual(self.client.get("/api/ops", headers=user).status_code, 403)
        self.assertEqual(self.client.post("/api/scan", headers=user).status_code, 403)
        r = self.client.patch("/api/account/settings", json={"publishingPaused": True}, headers=user)
        self.assertEqual(r.status_code, 403)
        self.assertTrue(self.client.get("/api/session", headers=boss).json()["user"]["admin"])

    def test_admin_inherits_the_data_from_before_accounts(self):
        from booker import account, users

        with users.acting_as(users.LOCAL):
            account.add_bet(50, 1.8, label="from before accounts")
        boss, other = self.token("u2", "boss@example.com"), self.token("u3", "c@example.com")
        self.assertEqual(self.client.get("/api/bets", headers=other).json()["bets"], [])
        self.assertEqual([x["label"] for x in self.client.get("/api/bets", headers=boss).json()["bets"]],
                         ["from before accounts"])

class AccountSafeguards(AuthGate):
    """Deleting a hosted account keeps Play safe in force for the same email."""

    def test_break_and_limits_survive_account_deletion(self):
        from booker import account

        old = self.token("u-old", "Jane.Doe+bets@gmail.com")
        self.client.get("/api/session", headers=old)
        self.assertEqual(self.client.put("/api/account/limits", json={"daily_stake": 5000}, headers=old).status_code, 200)
        self.assertEqual(self.client.post("/api/bets", json={"stake": 3000, "odds": 2.0}, headers=old).status_code, 200)
        self.assertEqual(self.client.post("/api/account/break", json={"days": 7}, headers=old).status_code, 200)
        with mock.patch.object(self.users, "delete_login") as gone:
            self.assertEqual(self.client.delete("/api/account", headers=old).status_code, 204)
        gone.assert_called_once_with("u-old")

        # Same inbox, written differently, new account id.
        new = self.token("u-new", "janedoe@gmail.com")
        self.client.get("/api/session", headers=new)
        u = self.client.get("/api/account", headers=new).json()["usage"]
        self.assertIsNotNone(u["breakUntil"])
        self.assertEqual(u["limits"]["daily_stake"], 5000)
        self.assertEqual(u["stakedToday"], 3000)
        self.assertEqual(self.client.get("/api/bets", headers=new).json()["bets"], [])  # amounts only, no history
        r = self.client.post("/api/book", json={"selections": [{"eventId": "sr:match:1", "marketId": "1", "outcomeId": "1"}], "stake": 100}, headers=new)
        self.assertEqual(r.status_code, 403)
        self.assertIn("break", r.json()["detail"])
        # A different person isn't affected.
        other = self.token("u-other", "someone@example.com")
        self.client.get("/api/session", headers=other)
        self.assertIsNone(self.client.get("/api/account", headers=other).json()["usage"]["breakUntil"])
        self.assertEqual(account.email_hash("Jane.Doe+x@googlemail.com"), account.email_hash("janedoe@gmail.com"))

    def test_bad_settings_are_rejected(self):
        h = self.token("u1", "a@example.com")
        for bad in ({"notify": "bad"}, {"notify": {"value": "yes"}}, {"bankroll": "lots"}, {"risk": "yolo"},
                    {"timeZone": "Mars/Base"}, {"leagues": "EPL"}, {"onboarded": 1}):
            self.assertEqual(self.client.patch("/api/account/settings", json=bad, headers=h).status_code, 422, bad)
        ok = self.client.patch("/api/account/settings", json={"notify": {"value": False}, "timeZone": "Africa/Lagos"},
                               headers=h)
        self.assertEqual(ok.status_code, 200)
        self.assertFalse(ok.json()["notify"]["value"])


class Cron(unittest.TestCase):
    def setUp(self):
        from fastapi.testclient import TestClient

        from booker import web

        self.web = web
        self.client = TestClient(web.app)

    def test_cron_needs_its_own_secret(self):
        with mock.patch.dict(os.environ, {"CRON_SECRET": "c"}):
            self.assertEqual(self.client.get("/api/cron/tick").status_code, 401)
            self.assertEqual(self.client.get("/api/cron/tick", headers={"Authorization": "Bearer wrong"}).status_code, 401)
            # Not in the URL: query strings end up in access logs.
            self.assertEqual(self.client.get("/api/cron/tick?key=c").status_code, 401)
        with mock.patch.dict(os.environ, {"CRON_SECRET": ""}):
            self.assertEqual(self.client.get("/api/cron/tick").status_code, 401)

    def test_cron_runs_scan_and_settle(self):
        from booker import scanner

        with mock.patch.dict(os.environ, {"CRON_SECRET": "c"}), \
                mock.patch.object(scanner, "start", return_value=True) as start, \
                mock.patch.object(self.web, "_settle_once", return_value={"last": None, "error": None}):
            r = self.client.post("/api/cron/tick", headers={"Authorization": "Bearer c"})
        self.assertEqual(r.status_code, 200)
        start.assert_called_once_with(wait=True)
        self.assertTrue(r.json()["scanned"])


if __name__ == "__main__":
    unittest.main()
