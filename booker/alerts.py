"""Alerts written to the alert centre after each scan and settle pass. The browser shows them as notifications
when you turn that on (the page asks the browser; nothing leaves this computer).

Kept useful on purpose: at most one "value found" alert per scan, bundled by league; price alerts only for picks
in your saved, not-yet-started slips; every alert is written once (a dedupe key stops repeats).
"""

from __future__ import annotations

import time
from pathlib import Path

from . import account, history, users


def for_everyone(fn, *args, **kwargs) -> int:
    """Run an alert pass once per user (each with their own settings, slips and watchlist). One user's failure
    doesn't stop the others."""
    n = 0
    for uid in users.all_ids():
        try:
            with users.acting_as(users.as_background(uid)):
                n += fn(*args, **kwargs)
        except Exception:  # noqa: BLE001 - alerts are best effort
            continue
    return n


def _short(fixture: str) -> str:
    return fixture.replace(" vs ", " v ")


def same_league(saved: str, label: str) -> bool:
    """A saved league still matches after labels gained their country ("Premier League" -> "England Premier
    League")."""
    saved, label = saved.strip().lower(), label.strip().lower()
    return bool(saved) and (saved == label or label.endswith(" " + saved))


def after_scan(snap: dict, previous: dict | None, path: Path | None = None, now_ms: int | None = None) -> int:
    settings = account.get_settings(path)
    notify = settings.get("notify") or {}
    now_ms = now_ms or int(time.time() * 1000)
    n = 0
    prev_keys = {(p["eventId"], p["marketId"], p.get("specifier") or "", p["outcomeId"])
                 for p in (previous or {}).get("published", [])}
    fresh = [p for p in snap.get("published", [])
             if (p["eventId"], p["marketId"], p.get("specifier") or "", p["outcomeId"]) not in prev_keys]
    leagues = set(settings.get("leagues") or [])
    if notify.get("value", True) and fresh:
        mine = [p for p in fresh if not leagues or any(same_league(s, p.get("league") or "") for s in leagues)]
        if mine:
            by: dict[str, int] = {}
            for p in mine:
                by[p.get("league") or "Other"] = by.get(p.get("league") or "Other", 0) + 1
            names = [k for k, _ in sorted(by.items(), key=lambda kv: -kv[1])]
            title = f"{len(mine)} new value pick{'s' if len(mine) != 1 else ''}: " + ", ".join(names[:3]) + (
                f" and {len(names) - 3} more" if len(names) > 3 else "")
            top = max(mine, key=lambda p: p.get("edge") or 0)
            body = f"Best: {_short(top['fixture'])} · {top['pick']} @ {top['odds']:.2f}, edge +{top['edge'] * 100:.0f}%"
            n += account.add_alert("value", title, body, "#/predictions", f"value:{snap.get('startedMs')}", path, now_ms)
    # Followed teams with a value pick
    follow = {w["name"].lower(): w for w in account.watchlist(path)}
    if follow:
        for p in snap.get("published", []):
            home, _, away = p["fixture"].partition(" vs ")
            team = next((t for t in (home, away) if t.lower() in follow), None)
            if team:
                n += account.add_alert("team", f"{team} has a value pick",
                                       f"{_short(p['fixture'])} · {p['pick']} @ {p['odds']:.2f}, edge +{(p['edge'] or 0) * 100:.0f}%",
                                       f"#/match/{p['eventId']}", f"team:{p['eventId']}:{p['marketId']}:{p['outcomeId']}",
                                       path, now_ms)
    # Price moves on legs of saved slips that haven't started
    if notify.get("odds", True):
        prices = snap.get("priceMap") or {}
        from .prices import key

        for s in history.list_slips(100, path):
            if s["status"] != "pending":
                continue
            for leg in s["legs"]:
                if not leg["start_ms"] or leg["start_ms"] <= now_ms:
                    continue
                now_odds = prices.get(key(leg["event_id"], leg["market_id"], leg["specifier"], leg["outcome_id"]))
                if now_odds is None or not leg["odds"] or abs(now_odds - leg["odds"]) < 0.05:
                    continue
                fair = 1 / leg["model_prob"] if leg.get("model_prob") else None
                gone = fair is not None and now_odds < fair
                code = f" (code {s['share_code']})" if s.get("share_code") else ""
                body = f"{_short(leg['fixture'])} · {leg['pick']}: {leg['odds']:.2f} → {now_odds:.2f}{code}."
                if gone:
                    body += " The price is now below fair, so it's no longer value."
                n += account.add_alert("odds", "A price in your slip moved", body, "#/accumulators",
                                       f"odds:{s['id']}:{leg['id']}:{now_odds:.2f}", path, now_ms)
    return n


def after_settle(path: Path | None = None, now_ms: int | None = None) -> int:
    """One alert per slip that has finished (won, lost or void)."""
    if not (account.get_settings(path).get("notify") or {}).get("results", True):
        return 0
    now_ms = now_ms or int(time.time() * 1000)
    n = 0
    for s in history.list_slips(50, path):
        if s["status"] in ("won", "lost", "void") and (s.get("settled_ms") or 0) >= now_ms - 86_400_000:
            label = s.get("share_code") or f"#{s['id']}"
            verb = {"won": "won", "lost": "lost", "void": "was voided"}[s["status"]]
            legs = len(s["legs"])
            n += account.add_alert("result", f"Slip {label} {verb}",
                                   f"{legs} leg{'s' if legs != 1 else ''} at {s['total_odds'] or 0:.2f}×. See it in Results & record.",
                                   "#/record/tickets", f"result:{s['id']}", path, now_ms)
    return n
