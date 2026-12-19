"""Who is asking: the signed-in user for this request, and whether they're the admin.

Hosted, people sign in through Supabase Auth (Google or email + password) in the browser, and every API call
carries the Supabase access token (`Authorization: Bearer ...`). `verify()` checks that token against the
project's published signing keys, so no round trip to Supabase is needed per request. The web layer puts the
result in a context variable for the length of the request; `account` and `history` read `uid()` to keep each
person's settings, limits, bets, slips and alerts apart. Background work (the cron tick) acts for each user in
turn with `acting_as()`.

On your own machine there are no accounts: everyone is the single local user (id ''), who is also the admin.
"""

from __future__ import annotations

import os
import time
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from typing import Any, Iterator

from . import db


@dataclass(frozen=True)
class User:
    id: str
    email: str | None = None
    admin: bool = False
    name: str | None = None
    avatar: str | None = None

    @property
    def signed_in(self) -> bool:
        return True


LOCAL = User(id="", email=None, admin=True)
SYSTEM_ID = "*"  # site-wide settings (publishing paused) live under this id

_current: ContextVar[User | None] = ContextVar("booker_user", default=None)


def auth_enabled() -> bool:
    """Accounts are on when hosted with Supabase Auth configured; locally there's one implicit user."""
    return db.hosted() and bool(supabase_url())


def supabase_url() -> str:
    return (os.environ.get("SUPABASE_URL") or os.environ.get("NEXT_PUBLIC_SUPABASE_URL") or "").rstrip("/")


def public_key() -> str:
    """The browser-safe Supabase key the sign-in page needs (anon / publishable)."""
    return (os.environ.get("SUPABASE_PUBLISHABLE_KEY") or os.environ.get("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY")
            or os.environ.get("SUPABASE_ANON_KEY") or os.environ.get("NEXT_PUBLIC_SUPABASE_ANON_KEY") or "")


def admin_emails() -> set[str]:
    return {e.strip().lower() for e in (os.environ.get("BOOKER_ADMIN_EMAILS") or "").split(",") if e.strip()}


def current() -> User | None:
    """The user this request is for: LOCAL when accounts are off, None for a signed-out visitor."""
    u = _current.get()
    if u is not None:
        return u
    return None if auth_enabled() else LOCAL


def uid() -> str:
    """The current user's id. Raises PermissionError for a signed-out visitor, so personal data never leaks."""
    u = current()
    if u is None:
        raise PermissionError("Sign in to use this")
    return u.id


def is_admin() -> bool:
    u = current()
    return bool(u and u.admin)


def set_current(user: User | None) -> Any:
    return _current.set(user)


def reset_current(token: Any) -> None:
    _current.reset(token)


@contextmanager
def acting_as(user: User) -> Iterator[User]:
    token = _current.set(user)
    try:
        yield user
    finally:
        _current.reset(token)


# ------------------------------------------------------------------------------------------ tokens

_JWKS: dict[str, Any] = {"client": None, "url": None}


def _jwks_client() -> Any:
    import jwt

    url = f"{supabase_url()}/auth/v1/.well-known/jwks.json"
    if _JWKS["client"] is None or _JWKS["url"] != url:
        _JWKS["client"], _JWKS["url"] = jwt.PyJWKClient(url, cache_keys=True, lifespan=3600), url
    return _JWKS["client"]


def verify(token: str) -> User | None:
    """The user a Supabase access token belongs to, or None if it is missing, expired, forged or for another
    project. Asymmetric keys (ES256/RS256) are checked against the project's JWKS; old HS256 projects use
    SUPABASE_JWT_SECRET."""
    import jwt

    if not token:
        return None
    issuer = f"{supabase_url()}/auth/v1"
    try:
        alg = jwt.get_unverified_header(token).get("alg")
        if alg == "HS256":
            secret = os.environ.get("SUPABASE_JWT_SECRET") or ""
            if not secret:
                return None
            claims = jwt.decode(token, secret, algorithms=["HS256"], audience="authenticated", issuer=issuer)
        elif alg in ("ES256", "RS256"):
            key = _jwks_client().get_signing_key_from_jwt(token).key
            claims = jwt.decode(token, key, algorithms=[alg], audience="authenticated", issuer=issuer)
        else:
            return None
    except Exception:  # noqa: BLE001 - any verification failure means "not signed in"
        return None
    sub = claims.get("sub")
    if not sub or claims.get("role") != "authenticated":
        return None
    email = (claims.get("email") or "").lower() or None
    meta = claims.get("user_metadata") or {}
    return User(id=str(sub), email=email, admin=bool(email and email in admin_emails()),
                name=meta.get("full_name") or meta.get("name"), avatar=meta.get("avatar_url") or meta.get("picture"))


def delete_login(user_id: str) -> None:
    """Remove a Supabase Auth user (their login). Needs the project's service-role key on the server."""
    import requests

    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or os.environ.get("SUPABASE_SECRET_KEY") or ""
    if not key:
        raise RuntimeError("no service key configured")
    r = requests.delete(f"{supabase_url()}/auth/v1/admin/users/{user_id}",
                        headers={"apikey": key, "Authorization": f"Bearer {key}"}, timeout=15)
    if r.status_code not in (200, 204, 404):
        raise RuntimeError(f"Supabase answered {r.status_code}")
    from . import history

    with history._db() as con:
        db.ensure_schema(con, _SCHEMA)
        con.execute("DELETE FROM profiles WHERE user_id = ?", (user_id,))
    _SEEN.pop(user_id, None)


# ------------------------------------------------------------------------------------------ profiles

_SCHEMA = """
CREATE TABLE IF NOT EXISTS profiles (
    user_id TEXT PRIMARY KEY, email TEXT, name TEXT, created_ms INTEGER NOT NULL, last_seen_ms INTEGER NOT NULL
);
"""
_SEEN: dict[str, float] = {}


def touch(user: User) -> bool:
    """Record that this user exists (at most once a minute per instance). Returns True the first time ever,
    which is when the admin's account takes over the data from before accounts existed."""
    now = time.time()
    if now - _SEEN.get(user.id, 0) < 60:
        return False
    _SEEN[user.id] = now
    from . import history

    ms = int(now * 1000)
    with history._db() as con:
        db.ensure_schema(con, _SCHEMA)
        new = con.execute("INSERT INTO profiles (user_id, email, name, created_ms, last_seen_ms) VALUES (?,?,?,?,?)"
                          " ON CONFLICT DO NOTHING", (user.id, user.email, user.name, ms, ms)).rowcount > 0
        if not new:
            con.execute("UPDATE profiles SET last_seen_ms = ?, email = ?, name = COALESCE(?, name) WHERE user_id = ?",
                        (ms, user.email, user.name, user.id))
    from . import account

    if new:
        account.restore_protections(user.id, user.email)
    if user.admin:
        account.claim_legacy(user.id)
    return new


def all_ids() -> list[str]:
    """Everyone to run per-user background work for: the local user, or every hosted profile."""
    if not auth_enabled():
        return [LOCAL.id]
    from . import history

    with history._db() as con:
        db.ensure_schema(con, _SCHEMA)
        return [r["user_id"] for r in con.execute("SELECT user_id FROM profiles ORDER BY created_ms")]


def as_background(user_id: str) -> User:
    """A User for background work done on someone's behalf (alerts after a scan)."""
    return LOCAL if not auth_enabled() else User(id=user_id)
