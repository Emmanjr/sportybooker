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


class AdminGate(unittest.TestCase):
    def setUp(self):
        from fastapi.testclient import TestClient

        from booker import web

        self.web = web
        self.client = TestClient(web.app)

    def test_open_without_a_password(self):
        with mock.patch.dict(os.environ, {"BOOKER_ADMIN_PASSWORD": ""}):
            self.assertEqual(self.client.get("/api/options").status_code, 200)

    def test_hosted_without_a_password_stays_closed(self):
        with mock.patch.dict(os.environ, {"BOOKER_ADMIN_PASSWORD": "", "BOOKER_DATABASE_URL": "postgres://h/db"}):
            self.assertEqual(self.client.get("/api/options").status_code, 503)
            self.assertEqual(self.client.get("/").status_code, 503)

    def test_password_required_then_cookie_lets_you_in(self):
        with mock.patch.dict(os.environ, {"BOOKER_ADMIN_PASSWORD": "s3cret-pass"}):
            self.assertEqual(self.client.get("/api/options").status_code, 401)
            page = self.client.get("/", follow_redirects=False)
            self.assertEqual((page.status_code, page.headers["location"]), (303, "/login"))
            with mock.patch("asyncio.sleep", new=mock.AsyncMock()):
                bad = self.client.post("/login", data={"password": "nope"}, follow_redirects=False)
            self.assertEqual(bad.status_code, 401)
            ok = self.client.post("/login", data={"password": "s3cret-pass"}, follow_redirects=False)
            self.assertEqual(ok.status_code, 303)
            self.assertIn(self.web.ADMIN_COOKIE, ok.cookies)
            self.client.cookies.set(self.web.ADMIN_COOKIE, ok.cookies[self.web.ADMIN_COOKIE])
            self.assertEqual(self.client.get("/api/options").status_code, 200)

    def test_cron_needs_its_own_secret(self):
        with mock.patch.dict(os.environ, {"BOOKER_ADMIN_PASSWORD": "s3cret-pass", "CRON_SECRET": "c"}):
            self.assertEqual(self.client.get("/api/cron/tick").status_code, 401)
            self.assertEqual(self.client.get("/api/cron/tick", headers={"Authorization": "Bearer wrong"}).status_code, 401)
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
