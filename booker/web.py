"""Local web UI: `python -m booker web` then open http://127.0.0.1:8000.

A thin FastAPI layer over `booker.service`, `booker.rollover`, `booker.backtest`, `booker.history`
and `motivated` (league tables). Slow work (scanning + rating fixtures, backtests) runs as a background
job the page polls, so it can show progress as it happens.
"""

from __future__ import annotations

import argparse
import dataclasses
import json
import threading
import time
import uuid
import webbrowser
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Literal

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field

from . import backtest as backtest_mod
from . import db, history, risk, service, store
from . import rollover as rollover_mod
from .cli import build_parser
from .client import REGIONS, Selection, SportyBetClient, SportyBetError
from .selector import event_league, is_simulated
from .sports import (KNOWN_SPORTS, LEAGUE_ALIASES, LEAGUE_TIERS, MARKET_ALIASES, resolve_leagues,
                     resolve_sport)

STATIC = Path(__file__).with_name("static")
Region = Literal["ng", "gh", "ke", "tz", "ug", "zm"]

app = FastAPI(title="booker", docs_url="/api/docs", openapi_url="/api/openapi.json")


def _namespace(parser: argparse.ArgumentParser, data: dict[str, Any]) -> argparse.Namespace:
    """Parser defaults overlaid with `data`; blank strings count as 'not set'."""
    args = parser.parse_args([])
    for k, v in data.items():
        if isinstance(v, str) and not v.strip():
            v = None
        setattr(args, k, v)
    return args


# ------------------------------------------------------------------------------------ parameters


class SlipParams(BaseModel):
    """Same knobs as the CLI flags. Anything left as None gets the CLI's default for that sport."""

    model_config = ConfigDict(extra="forbid")

    sport: str = "football"
    region: Region = "ng"
    leg: float | None = Field(None, gt=1.0)
    parlay: float | None = Field(None, gt=1.0)
    min_odds: float | None = Field(None, gt=1.0)
    max_odds: float | None = Field(None, gt=1.0)
    tolerance: float = Field(0.10, ge=0, le=1)
    legs: str | None = Field(None, pattern=r"^\d+(-\d+)?$")
    markets: str | None = None
    league: str | None = None
    tier: str | None = None
    exclude: str | None = None
    min_book_prob: float | None = Field(None, ge=0, le=1)
    min_prob: float | None = Field(None, ge=0, lt=1)
    outcome: str | None = None
    hours: float = 48
    day: Literal["any", "today", "tomorrow"] = "any"
    date: str | None = Field(None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    date_to: str | None = Field(None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    time: str | None = None
    risk: str | None = None  # extra_safe | safe | balanced | greed | gluttony; fills whatever is left blank
    prefer_early: bool = False
    strategy: Literal["safest", "edge", "rollover", "random"] | None = None
    seed: int | None = None
    include_srl: bool = False
    edge: bool = False
    min_edge: float | None = None
    model_weight: float = Field(0.40, ge=0, le=1)
    form_games: int = Field(10, ge=1, le=30)
    max_matches: int = Field(120, ge=0)
    allow_unrated: bool = False
    no_calibration: bool = False

    def to_args(self) -> argparse.Namespace:
        data = self.model_dump()
        day = data.pop("day")
        args = _namespace(build_parser(), data)
        args.today = day == "today"
        args.tomorrow = day == "tomorrow"
        return args


class TicketParams(SlipParams):
    """A slip's knobs plus how many tickets to cut from the scan.

    `sports` builds one ticket per sport instead: each ticket stays inside its own sport, so the stats
    model still governs the football one and nothing else is dressed up as model-rated.
    """

    count: int = Field(3, ge=1, le=20)
    max_uses: int = Field(1, ge=1, le=20)
    book: bool = False  # book every on-target ticket as soon as it's generated
    sports: list[str] | None = Field(None, max_length=6)

    def slip_params(self, sport: str | None = None) -> SlipParams:
        data = self.model_dump(exclude={"count", "max_uses", "book", "sports"})
        if sport:
            data["sport"] = sport
        return SlipParams(**data)

    def sport_list(self) -> list[str]:
        """The sports to build for, de-duplicated, keeping the order the user chose."""
        names = [s.strip() for s in (self.sports or []) if s and s.strip()]
        return list(dict.fromkeys(names or [self.sport]))


class RolloverParams(BaseModel):
    """Mirrors `booker rollover` flags."""

    model_config = ConfigDict(extra="forbid")

    sport: str = "football"
    region: Region = "ng"
    odds: float = Field(3.0, gt=1.0)
    tolerance: float = Field(0.07, ge=0, le=1)
    legs: str = Field("1-3", pattern=r"^\d+(-\d+)?$")
    min_odds: float = Field(1.25, gt=1.0)
    max_odds: float = Field(2.10, gt=1.0)
    min_edge: float = 0.05  # the published bar (scanner.MIN_EDGE)
    min_prob: float = Field(0.55, gt=0, lt=1)
    min_book_prob: float = Field(0.50, ge=0, lt=1)
    markets: str | None = None
    league: str | None = None
    tier: str | None = None
    exclude: str | None = "default"
    outcome: str | None = None
    day: Literal["today", "tomorrow"] = "today"
    date: str | None = Field(None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    time: str | None = None
    hours: float | None = Field(None, gt=0)
    prefer_early: bool = False
    include_srl: bool = False
    model_weight: float = Field(0.40, ge=0, le=1)
    form_games: int = Field(10, ge=1, le=30)
    max_matches: int = Field(0, ge=0)
    stake: float | None = Field(None, gt=0)
    days: int = Field(7, ge=1, le=60)
    no_calibration: bool = False

    def to_args(self) -> argparse.Namespace:
        data = self.model_dump()
        day = data.pop("day")
        if data["exclude"] is None:
            data["exclude"] = ""  # explicit "no exclusions"; the parser default is 'default'
        args = _namespace(rollover_mod.build_parser(), data)
        args.tomorrow = day == "tomorrow"
        return args


class BacktestParams(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sport: str = "football"
    region: Region = "ng"
    days: int = Field(30, ge=3, le=120)
    teams: int = Field(160, ge=10, le=600)
    samples: int = Field(600, ge=20, le=3000)
    league: str | None = None
    tier: str | None = None
    exclude: str | None = "default"
    form_games: int = Field(10, ge=1, le=30)
    no_h2h: bool = False
    save: bool = False
    # A backtest run from Model lab is an experiment. The public proof on Predictions / Results / How it
    # works only changes when someone presses Publish (POST /api/backtest/publish).
    publish: bool = False

    def to_args(self) -> argparse.Namespace:
        data = self.model_dump()
        if data["exclude"] is None:
            data["exclude"] = ""
        return _namespace(backtest_mod.build_parser(), data)


class BookPick(BaseModel):
    """One selection. Extra fields (fixture, odds, team ids...) are kept so the slip can be saved to history."""

    model_config = ConfigDict(extra="allow")

    eventId: str
    marketId: str
    outcomeId: str
    specifier: str = ""


class BookRequest(BaseModel):
    region: Region = "ng"
    selections: list[BookPick] = Field(min_length=1, max_length=50)
    # Saved to history with the booking. Optional so the endpoint also works as a bare "book these".
    kind: Literal["slip", "rollover", "ticket"] = "slip"
    stake: float | None = Field(None, gt=0)
    totalOdds: float | None = None
    modelWinProb: float | None = None
    bookWinProb: float | None = None
    save: bool = True


class TrackRequest(BaseModel):
    """Save a slip to history without booking it (e.g. you placed it some other way)."""

    region: Region = "ng"
    selections: list[BookPick] = Field(min_length=1, max_length=50)
    stake: float | None = Field(None, gt=0)
    totalOdds: float | None = None
    modelWinProb: float | None = None
    bookWinProb: float | None = None
    shareCode: str | None = None


class CheckRequest(BaseModel):
    code: str = Field(pattern=r"^\s*[A-Za-z0-9]{3,16}\s*$")
    region: Region = "ng"


class StakeUpdate(BaseModel):
    stake: float | None = Field(None, gt=0)


# ------------------------------------------------------------------------------------------ jobs

_JOBS: dict[str, dict] = {}
_JOBS_LOCK = threading.Lock()
_MAX_JOBS = 50


def _start_job(kind: str, fn: Callable[[Callable[[str], None]], Any]) -> dict:
    job = {"id": uuid.uuid4().hex[:12], "kind": kind, "status": "running", "log": [], "result": None,
           "error": None, "started": time.time(), "finished": None}

    def log(msg: str) -> None:
        job["log"].append(msg)

    def work() -> None:
        try:
            job["result"] = fn(log)
            job["status"] = "done"
        except HTTPException as exc:
            job["error"], job["status"] = str(exc.detail), "error"
        except (SportyBetError, ValueError) as exc:
            job["error"], job["status"] = str(exc), "error"
        except Exception as exc:  # noqa: BLE001 - surface anything else to the page instead of hanging it
            job["error"], job["status"] = f"Unexpected error: {exc!r}", "error"
        finally:
            job["finished"] = time.time()

    with _JOBS_LOCK:
        if len(_JOBS) >= _MAX_JOBS:
            for old in sorted(_JOBS.values(), key=lambda j: j["started"])[: len(_JOBS) - _MAX_JOBS + 1]:
                _JOBS.pop(old["id"], None)
        _JOBS[job["id"]] = job
    if db.hosted():
        # A serverless function can't keep working after it answers, and the page's progress checks may reach
        # another instance: so run the job inside this request and store the outcome where any instance finds it.
        work()
        try:
            store.write_text(_job_path(job["id"]), json.dumps(job, default=str))
        except Exception:  # noqa: BLE001 - this instance still has it in memory
            pass
    else:
        threading.Thread(target=work, name=f"booker-{kind}", daemon=True).start()
    return {"id": job["id"], "kind": kind}


def _job_path(job_id: str) -> str:
    return f".booker_cache/jobs/{job_id}.json"


@app.get("/api/jobs/{job_id}")
def job_status(job_id: str) -> dict:
    job = _JOBS.get(job_id)
    if not job and db.hosted() and job_id.isalnum():
        try:
            job = json.loads(store.read_text(_job_path(job_id)))
        except (OSError, ValueError):
            job = None
    if not job:
        raise HTTPException(404, "No such job (the server may have restarted)")
    return {**job, "elapsed": (job["finished"] or time.time()) - job["started"]}


# ------------------------------------------------------------------------------------- builders


def _plan(params: SlipParams) -> service.Plan:
    try:
        return service.plan(params.to_args())
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


def _slip_payload(p: service.Plan, region: str, log: Callable[[str], None]) -> dict:
    log(p.describe())
    res = service.build(p, SportyBetClient(region=region), log=log)
    a = p.args
    out = res.to_dict()
    out.update(
        kind="slip",
        scan=p.describe(),
        notes=res.notes,
        warnings=res.warnings,
        poolSize=len(res.pool),
        eventsScanned=res.events_scanned,
        useEdge=p.use_edge,
        resolved={  # the defaults the service filled in, so the form can show what actually ran
            "strategy": a.strategy, "minOdds": a.min_odds, "maxOdds": a.max_odds, "legs": a.legs,
            "minEdge": a.min_edge, "minProb": a.min_prob, "minBookProb": a.min_book_prob,
            "tier": a.tier, "exclude": a.exclude,
        },
    )
    return out


def _tickets_once(params: TicketParams, p: service.Plan, count: int, log: Callable[[str], None]) -> dict:
    """One scan of one sport, cut into `count` tickets and booked if asked."""
    log(p.describe())
    client = SportyBetClient(region=params.region)
    out = service.build_tickets(p, client, count=count, max_uses=params.max_uses, log=log)
    groups = out.pop("_picks")
    if params.book:
        for t, picks in zip(out["tickets"], groups):
            if t["offTarget"]:
                continue
            log(f"Booking ticket {t['number']}...")
            try:
                t["booking"] = service.book(client, [c.to_selection() for c in picks])
            except SportyBetError as exc:  # one failed booking shouldn't lose the other tickets
                t["bookingError"] = str(exc)
                continue
            if t["booking"].get("shareCode"):
                t["booking"]["historyId"] = history.record(t, kind="ticket")
    out.update(kind="tickets", scan=p.describe())
    return out


def _tickets_payload(params: TicketParams, p: service.Plan, log: Callable[[str], None]) -> dict:
    """One sport: `count` tickets from one scan. Several sports: one ticket each, scanned sport by sport,
    so a ticket never mixes a model-rated sport with one booker only reads prices for."""
    sports = params.sport_list()
    if len(sports) == 1:
        out = _tickets_once(params, p, params.count, log)
        for t in out["tickets"]:
            t["sport"] = sports[0]
            t["rated"] = out.get("useEdge", False)
        return out

    merged: dict = {
        "tickets": [], "requested": len(sports), "maxUses": params.max_uses, "poolSize": 0,
        "eventsScanned": 0, "targetOdds": p.spec.total_odds, "useEdge": False, "region": params.region,
        "notes": [], "warnings": [], "kind": "tickets", "scan": "", "sports": sports,
    }
    scans = []
    for name in sports:
        label = name.title()
        try:
            sp = _plan(params.slip_params(name))
        except HTTPException as exc:  # a sport booker can't plan shouldn't lose the others
            merged["warnings"].append(f"{label}: {exc.detail}")
            continue
        try:
            one = _tickets_once(params, sp, 1, log)
        except SportyBetError as exc:
            merged["warnings"].append(f"{label}: {exc}")
            continue
        scans.append(one["scan"])
        merged["poolSize"] += one.get("poolSize", 0)
        merged["eventsScanned"] += one.get("eventsScanned", 0)
        merged["useEdge"] = merged["useEdge"] or one.get("useEdge", False)
        merged["notes"] += [f"{label}: {n}" for n in one.get("notes", [])]
        merged["warnings"] += [f"{label}: {w}" for w in one.get("warnings", [])]
        if not one["tickets"]:
            merged["warnings"].append(f"{label}: no ticket could be built from this window.")
        for t in one["tickets"]:
            t["number"] = len(merged["tickets"]) + 1
            t["label"] = label
            t["sport"] = name
            t["rated"] = one.get("useEdge", False)
            merged["tickets"].append(t)
    merged["scan"] = " | ".join(scans)
    unrated = sorted({str(t["sport"]).title() for t in merged["tickets"] if not t["rated"]})
    if unrated:
        merged["notes"].append(
            f"{', '.join(unrated)}: booker has no stats model for these, so those tickets are picked from "
            f"the bookmaker's own prices. There is no edge or model win chance behind them."
        )
    return merged


def _rollover_payload(args: argparse.Namespace, log: Callable[[str], None]) -> dict:
    res = rollover_mod.run(args, SportyBetClient(region=args.region), log=log)
    out = dict(res.result)
    warnings = []
    if res.off_target:
        warnings.append(f"Closest achievable total was {out['totalOdds']:.2f}, outside +/-{args.tolerance:.0%} "
                        f"of {args.odds:.2f}.")
    if not res.picks:
        warnings.append("No qualifying picks. Loosen min edge / min prob, widen the odds range, or drop the league filter.")
    out.update(kind="rollover", scan=res.describe, notes=res.notes, warnings=warnings, poolSize=res.pool_size,
               useEdge=True, stake=args.stake, days=args.days)
    return out


# ------------------------------------------------------------------------------------- endpoints


# The React app (frontend/, built by `npm run build` into static/app). Until it has been built, `/` falls back
# to the original single-file page, which also stays reachable at /classic while the two run side by side.
APP = STATIC / "app"
if (APP / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=APP / "assets"), name="assets")


# The page must be re-checked on every load, or a browser keeps showing the previous build after
# `npm run build`; the hashed files under /assets never change, so those can be cached freely.
NO_CACHE = {"Cache-Control": "no-cache"}


@app.get("/", include_in_schema=False)
def index() -> FileResponse:
    built = APP / "index.html"
    return FileResponse(built if built.exists() else STATIC / "index.html", headers=NO_CACHE)


@app.get("/classic", include_in_schema=False)
def classic() -> FileResponse:
    return FileResponse(STATIC / "index.html", headers=NO_CACHE)


@app.get("/api/options")
def options() -> dict:
    sports: dict[str, str] = {}
    for name, sid in KNOWN_SPORTS.items():
        sports.setdefault(sid, name)  # first (canonical) name per id
    return {
        "regions": list(REGIONS),
        "sports": [{"id": sid, "name": name} for sid, name in sports.items()],
        "markets": sorted(MARKET_ALIASES),
        "leagueAliases": sorted(LEAGUE_ALIASES),
        # alias -> the "<country> <tournament>" substrings it stands for, so the UI can tell which of its
        # league chips have fixtures in a time window without repeating this table.
        "leagueTargets": {a: list(t) for a, t in sorted(LEAGUE_ALIASES.items())},
        "tiers": sorted(LEAGUE_TIERS),
        "strategies": ["rollover", "edge", "safest", "random"],
        "risk": risk.public(),
        "ratedSports": sorted(service.STATS_FIRST_SPORTS),
    }


@app.get("/api/sports")
def sports(region: str = "ng") -> list[dict]:
    try:
        live = SportyBetClient(region=region).list_sports()
    except (SportyBetError, ValueError) as exc:
        raise HTTPException(502, str(exc)) from exc
    return [{"id": s.id, "name": s.name, "events": s.event_count} for s in live]


FIXTURES_TTL_S = 600  # a fixture list changes slowly; SportyBet rate-limits hosted IPs hard


def _fixture_rows(sport_id: str, region: str, max_pages: int = 8) -> list[dict]:
    """Upcoming fixtures for one sport, cached for a few minutes so the calendar can be browsed freely."""
    key = service.CACHE_DIR / f"fixtures_{sport_id.replace(':', '_')}_{region}.json"
    cached = store.read_fresh(key, FIXTURES_TTL_S)
    if cached:
        return json.loads(cached)
    client = SportyBetClient(region=region)
    now_ms = int(datetime.now(tz=timezone.utc).timestamp() * 1000)
    out: list[dict] = []
    for ev in client.iter_upcoming_events(sport_id, ["1"], max_pages=max_pages):
        start = int(ev.get("estimateStartTime") or 0)
        if ev.get("status") not in (0, None) or start <= now_ms:
            continue
        country, tournament = event_league(ev)
        out.append({
            "eventId": ev.get("eventId"),
            "home": ev.get("homeTeamName"),
            "away": ev.get("awayTeamName"),
            # Sportradar competitor ids, so the calendar can show each club's real crest.
            "homeId": str(ev.get("homeTeamId") or "") or None,
            "awayId": str(ev.get("awayTeamId") or "") or None,
            "country": country,
            "league": tournament,
            "startMs": start,
            "odds": _main_odds(ev),
        })
    out.sort(key=lambda f: f["startMs"])
    store.write_text(key, json.dumps(out))
    return out


def _main_odds(ev: dict) -> list[dict] | None:
    """The main market's active prices, as the bookmaker labels them (1 / X / 2 for football)."""
    for m in ev.get("markets") or []:
        if str(m.get("id")) != "1" or m.get("status") not in (0, None) or m.get("banned"):
            continue
        out = []
        for o in m.get("outcomes") or []:
            if o.get("isActive") != 1:
                continue
            try:
                # The outcome id travels with the price so the calendar can add it to a slip.
                out.append({"id": str(o.get("id") or ""), "desc": str(o.get("desc") or ""),
                            "odds": float(o["odds"])})
            except (KeyError, TypeError, ValueError):
                continue
        return out[:3] or None
    return None


@app.get("/api/fixtures")
def fixtures(sport: str = "football", region: Region = "ng", days: int = Query(7, ge=1, le=14),
             srl: bool = False) -> dict:
    """Every upcoming fixture for one sport, with the days they fall on and booker's published picks marked.

    Simulated Reality fixtures (computer-generated, not real games) are left out unless asked for."""
    try:
        sport_id = resolve_sport(sport)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    try:
        rows = _fixture_rows(sport_id, region)
    except SportyBetError as exc:
        raise HTTPException(502, str(exc)) from exc
    start_ms, _ = service.day_window_ms(date.today())
    _, end_ms = service.day_window_ms(date.today() + timedelta(days=days - 1))
    rows = [f for f in rows if start_ms <= f["startMs"] < end_ms]
    if not srl:
        rows = [f for f in rows if not is_simulated(f["country"], f["league"])]
    picked = {r["event_id"] for r in history.list_feed(since_ms=start_ms, status="published")}
    for f in rows:
        f["predicted"] = f["eventId"] in picked
    counts: dict[str, int] = {}
    for f in rows:
        day = datetime.fromtimestamp(f["startMs"] / 1000, tz=timezone.utc).astimezone().date().isoformat()
        f["day"] = day
        counts[day] = counts.get(day, 0) + 1
    return {
        "sport": sport, "sportId": sport_id, "region": region,
        "days": [{"date": d, "count": n} for d, n in sorted(counts.items())],
        "fixtures": rows,
        "rated": sport_id in service.STATS_FIRST_SPORTS,
    }


@app.get("/api/sports/counts")
def sport_counts(region: Region = "ng") -> list[dict]:
    """How many fixtures each sport has in its cache, so the calendar can show only sports with games.
    Only sports already cached are counted; the rest report null and fill in once opened."""
    out = []
    counts: dict[str, int | None] = {}  # several names share an id (football and soccer): look each up once
    for name, sid in sorted(KNOWN_SPORTS.items(), key=lambda kv: kv[1]):
        if sid not in counts:
            cached = store.read_fresh(service.CACHE_DIR / f"fixtures_{sid.replace(':', '_')}_{region}.json", FIXTURES_TTL_S)
            counts[sid] = None if cached is None else len(json.loads(cached))
        if counts[sid] is not None:
            out.append({"sport": name, "count": counts[sid]})
    return out


@app.post("/api/leagues")
def leagues(params: SlipParams) -> list[dict]:
    p = _plan(params)
    # Browsing leagues to add: honour only leagues/tiers the user typed, not football's default `top` tier.
    explicit = resolve_leagues(params.league, params.tier)
    p.spec = dataclasses.replace(p.spec, leagues=tuple(explicit) if explicit else None)
    try:
        return service.list_leagues(p, SportyBetClient(region=params.region))
    except SportyBetError as exc:
        raise HTTPException(502, str(exc)) from exc


@app.post("/api/slip")
def slip(params: SlipParams) -> dict:
    """Synchronous slip build (handy for scripts). The page uses /api/jobs/slip for live progress."""
    p = _plan(params)
    log: list[str] = []
    try:
        out = _slip_payload(p, params.region, log.append)
    except SportyBetError as exc:
        raise HTTPException(502, str(exc)) from exc
    out["log"] = log
    return out


@app.post("/api/jobs/slip")
def slip_job(params: SlipParams) -> dict:
    p = _plan(params)  # validate up front so bad input is a 400, not a failed job
    return _start_job("slip", lambda log: _slip_payload(p, params.region, log))


@app.post("/api/jobs/tickets")
def tickets_job(params: TicketParams) -> dict:
    p = _plan(params.slip_params())
    # Football falls back to total odds of 3 in service.plan; other sports have no default,
    # so without this a non-football request would cut tickets with no common target.
    if p.spec.total_odds is None:
        raise HTTPException(400, "Set the total odds per ticket (e.g. 3) so every ticket aims at the same target.")
    if params.book:
        from . import account

        why = account.booking_block(None)
        if why:
            raise HTTPException(403, why)
    return _start_job("tickets", lambda log: _tickets_payload(params, p, log))


@app.get("/api/qr")
def qr(data: str = Query(..., min_length=1, max_length=500)) -> dict:
    """QR code as a matrix of '1'/'0' rows; the page draws it as SVG on screen and onto ticket images."""
    import qrcode

    code = qrcode.QRCode(border=0, error_correction=qrcode.constants.ERROR_CORRECT_M)
    code.add_data(data)
    code.make(fit=True)
    rows = ["".join("1" if cell else "0" for cell in row) for row in code.get_matrix()]
    return {"size": len(rows), "rows": rows}


@app.post("/api/jobs/rollover")
def rollover_job(params: RolloverParams) -> dict:
    _not_on_break()
    args = params.to_args()
    if args.min_odds >= args.max_odds:
        raise HTTPException(400, "min odds must be below max odds")
    return _start_job("rollover", lambda log: _rollover_payload(args, log))


@app.get("/api/learned")
def learned_view() -> dict:
    """What booker's learned layer has been measured at, and whether any of it is allowed to act."""
    from . import rl, scanner

    state = rl.load_state(service.CACHE_DIR) or {}
    return {**state, "liveAllowed": scanner.LEARNED_LIVE,
            "live": bool(scanner.LEARNED_LIVE and (state.get("net") or {}).get("helps"))}


@app.post("/api/jobs/learned")
def learned_job() -> dict:
    """Refit the learned layer. Long enough to want a job, like the backtest."""
    from . import rl

    def run(log):
        fit = rl.fit_all(cache_dir=service.CACHE_DIR, log=log)
        return fit.to_dict()

    return _start_job("learned", run)


@app.get("/api/backtest")
def backtest_published() -> dict:
    """The latest published football backtest (public): calibration proof until real results build up."""
    return {"backtest": backtest_mod.published(service.CACHE_DIR)}


class PublishBacktest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    report: dict


@app.post("/api/backtest/publish")
def backtest_publish(req: PublishBacktest) -> dict:
    """Make a backtest the public proof. Admin only (see ADMIN_ONLY), and never automatic."""
    try:
        backtest_mod.publish(req.report, service.CACHE_DIR)
    except (KeyError, TypeError) as exc:
        raise HTTPException(400, f"That doesn't look like a finished backtest: {exc}") from exc
    return {"backtest": backtest_mod.published(service.CACHE_DIR)}


@app.post("/api/jobs/backtest")
def backtest_job(params: BacktestParams) -> dict:
    args = params.to_args()
    return _start_job("backtest", lambda log: backtest_mod.run(args, log))


@app.get("/api/tables")
def tables(league: str = "epl", region: Region = "ng") -> list[dict]:
    from .motivated.cli import load_tables

    try:
        return load_tables(league, region)
    except SportyBetError as exc:
        raise HTTPException(502, str(exc)) from exc


def _started_legs(selections: list[BookPick], now_ms: int | None = None) -> list[str]:
    """Fixtures whose kick-off has passed, from the start times the page is holding. A page left open
    long enough will offer a leg that has already started; SportyBet rejects those anyway, and it should
    never have been offered."""
    now_ms = now_ms or int(datetime.now(tz=timezone.utc).timestamp() * 1000)
    late = []
    for sel in selections:
        raw = getattr(sel, "startTime", None) or (sel.model_extra or {}).get("startTime")
        if not raw:
            continue
        try:
            start = int(raw) if isinstance(raw, (int, float)) else int(
                datetime.fromisoformat(str(raw).replace("Z", "+00:00")).timestamp() * 1000)
        except (TypeError, ValueError):
            continue
        if start and start <= now_ms:
            late.append(str((sel.model_extra or {}).get("fixture") or sel.eventId))
    return late


@app.post("/api/book")
def book(req: BookRequest) -> dict:
    from . import account

    started = _started_legs(req.selections)
    if started:
        raise HTTPException(409, f"Already started, so this can't be booked: {', '.join(started[:3])}"
                                 + (f" (+{len(started) - 3} more)" if len(started) > 3 else "")
                                 + ". Build again for the next games.")
    why = account.booking_block(req.stake)
    if why:
        raise HTTPException(403, why)
    sels = [Selection(s.eventId, s.marketId, s.outcomeId, s.specifier) for s in req.selections]
    try:
        booking = service.book(SportyBetClient(region=req.region), sels)
    except (SportyBetError, ValueError) as exc:
        raise HTTPException(502, str(exc)) from exc
    if req.save and booking.get("shareCode"):
        slip_dict = {
            "region": req.region, "totalOdds": req.totalOdds, "modelWinProb": req.modelWinProb,
            "bookWinProb": req.bookWinProb, "booking": booking,
            "selections": [s.model_dump() for s in req.selections],
        }
        booking["historyId"] = history.record(slip_dict, kind=req.kind, stake=req.stake)
    _HEALTH["booking"] = {"okMs": int(time.time() * 1000)}
    return booking


@app.post("/api/jobs/check")
def check_job(req: CheckRequest) -> dict:
    from .checker import check

    return _start_job("check", lambda log: check(req.code, req.region, log=log))


@app.get("/api/live")
def live_view() -> dict:
    from .live import track

    from . import account

    out = track()
    placed = account.placed_slip_ids()
    for s in out["slips"]:  # saved tickets and placed bets are the same thing once you mark them
        s["placed"] = s["id"] in placed
    out["lastSettle"] = _settler()["last"]
    return out


# ------------------------------------------------------------------ AI research (booker/ai.py)
# Informational only: nothing here changes a pick. Risk flags are stored against the pick so
# `performance` can test whether they mean anything.


class ExplainRequest(BaseModel):
    fixture: str
    kickoff: str | None = None
    sport: str = "football"
    market: str | None = None
    selection: str | None = None
    # The pick's identity, so its risk flag can be graded once it settles. Optional.
    eventId: str | None = None
    marketId: str | None = None
    outcomeId: str | None = None
    specifier: str = ""


class OutcomeRequest(BaseModel):
    fixture: str
    kickoff: str | None = None
    sport: str = "football"
    market: str
    selection: str
    result: Literal["won", "lost"]
    modelProb: float | None = None
    score: str | None = None


@app.get("/api/ai/status")
def ai_status() -> dict:
    from . import ai

    return ai.status()


@app.post("/api/ai/explain")
def ai_explain(req: ExplainRequest) -> dict:
    from . import ai

    out = ai.explain_pick(req.fixture, req.kickoff, req.sport, req.market, req.selection)
    if out.get("configured") and req.eventId and req.marketId and req.outcomeId and not out.get("cached"):
        try:
            history.record_research(req.eventId, req.marketId, req.outcomeId, req.specifier,
                                    out.get("foundRecentNews", False), out.get("newsRiskFlag"))
        except Exception:  # noqa: BLE001 - grading data is a bonus; never fail the research over it
            pass
    return out


@app.post("/api/ai/outcome")
def ai_outcome(req: OutcomeRequest) -> dict:
    from . import ai

    return ai.explain_outcome(req.fixture, req.kickoff, req.market, req.selection, req.result,
                              req.modelProb, req.score, req.sport)


@app.get("/api/performance")
def performance_view() -> dict:
    from .performance import report

    return report()


# Settles finished games in the background while the server runs (started by `main`, not on import).
_SETTLER: dict[str, Any] = {"last": None, "error": None}
SETTLE_EVERY_S = 300


_SETTLER_PATH = ".booker_cache/state/settler.json"


def _settle_once() -> dict:
    """One settlement pass (finished games -> results), then the alerts that follow from it."""
    try:
        r = history.settle()
        _SETTLER.update(last={"at": int(time.time() * 1000), **r}, error=None)
        from . import alerts

        alerts.for_everyone(alerts.after_settle)
    except Exception as exc:  # noqa: BLE001 - reported, and the next pass retries
        _SETTLER["error"] = repr(exc)
    if db.hosted():
        try:
            store.write_text(_SETTLER_PATH, json.dumps(_SETTLER))
        except Exception:  # noqa: BLE001
            pass
    return dict(_SETTLER)


def _settler() -> dict:
    """The last settlement pass: this process's own, or when hosted the one any instance stored."""
    if db.hosted():
        try:
            return json.loads(store.read_text(_SETTLER_PATH))
        except (OSError, ValueError):
            pass
    return _SETTLER


def _settle_loop() -> None:
    while True:
        _settle_once()
        time.sleep(SETTLE_EVERY_S)


@app.get("/api/history")
def history_list(limit: int = 200) -> dict:
    from . import account

    slips = history.list_slips(limit)
    placed = account.placed_slip_ids()
    for sl in slips:  # "I placed this" turns a saved slip into a bet on My bets
        sl["placed"] = sl["id"] in placed
    return {"summary": history.summary(), "slips": slips, "db": str(history.db_path())}


@app.post("/api/history")
def history_track(req: TrackRequest) -> dict:
    slip_dict = {
        "region": req.region, "totalOdds": req.totalOdds, "modelWinProb": req.modelWinProb,
        "bookWinProb": req.bookWinProb, "booking": {"shareCode": req.shareCode} if req.shareCode else None,
        "selections": [s.model_dump() for s in req.selections],
    }
    return {"id": history.record(slip_dict, kind="tracked", stake=req.stake)}


@app.post("/api/history/settle")
def history_settle() -> dict:
    return history.settle()


@app.patch("/api/history/{slip_id}")
def history_stake(slip_id: int, body: StakeUpdate) -> dict:
    if not history.set_stake(slip_id, body.stake):
        raise HTTPException(404, "No such slip")
    return {"ok": True}


@app.delete("/api/history/{slip_id}")
def history_delete(slip_id: int) -> Response:
    if not history.delete(slip_id):
        raise HTTPException(404, "No such slip")
    return Response(status_code=204)


# ------------------------------------------------------------ autonomous predictions (booker/scanner.py)


def _feed_payload() -> dict:
    from . import account, record, scanner

    snap = scanner.latest() or {}
    out = {k: v for k, v in snap.items() if k not in ("pool", "priceMap", "fixtureList")}
    out["poolSize"] = len(snap.get("pool", []))
    out["published"], out["held"] = (scanner.not_started(snap.get(k) or []) for k in ("published", "held"))
    settings = account.get_settings()
    out["paused"] = {"reason": settings.get("pauseReason") or ""} if settings.get("publishingPaused") else None
    if out["paused"]:
        out["published"] = []
    else:
        out["published"], out["withdrawn"] = _with_movement(out.get("published") or [], snap)
        from . import ai

        for r in out["published"]:  # a briefing that flagged news risk keeps the pick out of the spotlight
            r["newsRisk"] = ai.cached_news_risk(r.get("fixture") or "", r.get("startTime"), r.get("market"), r.get("pick"))
    out["scan"] = scanner.STATE.to_dict()
    try:
        out["record"] = record.summary()
    except Exception:  # noqa: BLE001 - an empty or locked history shouldn't hide the predictions
        out["record"] = None
    return out


def _with_movement(published: list[dict], snap: dict) -> tuple[list[dict], list[dict]]:
    """Add the first-published price to each pick, and list earlier picks whose price fell below fair."""
    from . import prices as prices_mod

    now = int(time.time() * 1000)
    feed = {(r["event_id"], r["market_id"], r["specifier"], r["outcome_id"]): r
            for r in history.list_feed(now - 3 * 86_400_000, status="published")}
    shown = set()
    out = []
    for p in published:
        k = (p["eventId"], p["marketId"], p.get("specifier") or "", p["outcomeId"])
        shown.add(k)
        f = feed.get(k)
        out.append({**p, "publishedOdds": f["odds"] if f else p["odds"], "publishedMs": f["at_ms"] if f else snap.get("finishedMs"),
                    "fair": 1 / p["winProb"] if p.get("winProb") else None})
    withdrawn = []
    price_map = snap.get("priceMap") or {}
    for k, f in feed.items():
        if k in shown or (f["start_ms"] or 0) <= now:
            continue
        now_odds = price_map.get(prices_mod.key(*k[:2], k[2], k[3]))
        fair = 1 / f["win_prob"] if f.get("win_prob") else None
        if now_odds is None or fair is None:
            continue
        withdrawn.append({"eventId": f["event_id"], "fixture": f["fixture"], "league": f["league"], "pick": f["pick"],
                          "marketId": f["market_id"], "outcomeId": f["outcome_id"], "specifier": f["specifier"],
                          "publishedOdds": f["odds"], "odds": now_odds, "fair": fair, "startMs": f["start_ms"],
                          "noLongerValue": now_odds < fair})
    return out, sorted(withdrawn, key=lambda w: w["startMs"])


@app.get("/api/predictions")
def predictions() -> dict:
    return _feed_payload()


@app.get("/api/scan")
def scan_state() -> dict:
    from . import scanner

    return scanner.STATE.to_dict()


@app.post("/api/scan")
def scan_start() -> dict:
    from . import scanner

    started = scanner.start()
    return {"started": started, **scanner.STATE.to_dict()}


@app.post("/api/scan/cancel")
def scan_cancel() -> dict:
    from . import scanner

    return {"cancelled": scanner.cancel(), **scanner.STATE.to_dict()}


@app.get("/api/status")
def model_status() -> dict:
    """What the sidebar shows: is the model running, when was it calibrated, when did it last scan."""
    from . import scanner
    from .edge import calibration_staleness

    snap = scanner.latest() or {}
    calib = scanner._calibration_meta(service.CACHE_DIR)
    return {"scan": scanner.STATE.to_dict(), "lastScanMs": snap.get("finishedMs"),
            "schedule": scanner.schedule_text(), "published": len(scanner.not_started(snap.get("published") or [])), "fixtures": snap.get("fixtures"),
            "calibration": calib, "calibrationStale": calibration_staleness(service.CACHE_DIR, "football"),
            "lastSettle": _settler()["last"]}


@app.get("/api/match/{event_id}")
def match_view(event_id: str) -> dict:
    from . import match

    try:
        return match.detail(event_id)
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc
    except SportyBetError as exc:
        raise HTTPException(502, f"SportyBet didn't answer: {exc}") from exc


class AccaRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")
    target: float = Field(3.0, gt=1.0, le=100.0)
    count: int = Field(1, ge=1, le=10)
    minConfidence: int = Field(3, ge=1, le=5)
    todayOnly: bool = False
    top5Only: bool = False
    maxLegs: int = Field(8, ge=1, le=12)


@app.post("/api/accumulators")
def accumulators(req: AccaRequest) -> dict:
    from . import scanner

    _not_on_break()
    if not scanner.latest():
        raise HTTPException(409, "No scan yet. Run a scan first; it takes about half a minute.")
    return scanner.accumulators(req.target, req.count, req.minConfidence, req.todayOnly, req.top5Only, req.maxLegs)


Period = Literal["30", "90", "season"]


@app.get("/api/record")
def record_view(period: Period = "30") -> dict:
    from . import record

    return record.report(period)


@app.get("/api/record.csv")
def record_csv(period: Period = "season") -> Response:
    from . import record

    return Response(record.to_csv(period), media_type="text/csv",
                    headers={"Content-Disposition": f'attachment; filename="booker-record-{period}.csv"'})


# ------------------------------------------------------------ your data, Play safe, My bets (booker/account.py)


def _not_on_break() -> None:
    from . import account

    until = account.on_break()
    if until:
        raise HTTPException(403, f"You're on a break until {time.strftime('%a %d %b, %H:%M', time.localtime(until / 1000))}."
                                 " Accumulators, rollover and booking codes are paused.")


def _bad(exc: ValueError) -> HTTPException:
    return HTTPException(422, str(exc))


@app.get("/api/account")
def account_view() -> dict:
    from . import account

    return {"settings": account.get_settings(), "usage": account.usage()}


@app.patch("/api/account/settings")
def account_settings(patch: dict[str, Any]) -> dict:
    from . import account

    try:
        return account.update_settings(patch)
    except ValueError as exc:
        raise _bad(exc) from exc


class BreakRequest(BaseModel):
    days: int


@app.post("/api/account/break")
def account_break(req: BreakRequest) -> dict:
    from . import account

    try:
        return account.take_break(req.days)
    except ValueError as exc:
        raise _bad(exc) from exc


class LimitsRequest(BaseModel):
    daily_stake: float | None = Field(None, gt=0)
    weekly_loss: float | None = Field(None, gt=0)
    max_slip: float | None = Field(None, gt=0)


@app.put("/api/account/limits")
def account_limits(req: LimitsRequest) -> dict:
    from . import account

    try:
        return account.set_limits(req.model_dump())
    except ValueError as exc:
        raise _bad(exc) from exc


@app.delete("/api/account/limits/pending/{change_id}")
def account_limit_cancel(change_id: int) -> dict:
    from . import account

    return account.cancel_change(change_id)


class Activity(BaseModel):
    seconds: int = Field(ge=0, le=300)


@app.post("/api/account/activity")
def account_activity(req: Activity) -> dict:
    from . import account

    return {"minutesToday": round(account.add_activity(req.seconds) / 60)}


@app.get("/api/account/check")
def account_check(stake: float | None = None) -> dict:
    """Would a booking code with this stake be allowed right now?"""
    from . import account

    return {"block": account.booking_block(stake), "usage": account.usage()}


@app.get("/api/account/export.csv")
def account_export() -> Response:
    from . import account

    return Response(account.export_csv(), media_type="text/csv",
                    headers={"Content-Disposition": 'attachment; filename="booker-my-data.csv"'})


@app.delete("/api/account")
def account_delete() -> Response:
    """Delete this user's personal data; hosted, also their login, so the account itself is gone."""
    from . import account, users

    me = users.current()
    account.delete_personal_data()
    if users.auth_enabled() and me is not None:
        try:
            users.delete_login(me.id)
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(502, f"Your data is deleted, but the login couldn't be removed ({exc}). Try again.")
    return Response(status_code=204)


class BetRequest(BaseModel):
    stake: float = Field(gt=0)
    odds: float | None = Field(None, gt=1)
    slipId: int | None = None
    code: str | None = Field(None, max_length=20)
    label: str | None = Field(None, max_length=200)
    suggested: float | None = None


class BetUpdate(BaseModel):
    status: Literal["open", "won", "lost", "void"]
    returned: float | None = Field(None, ge=0)


@app.get("/api/bets")
def bets_view(days: int = 30) -> dict:
    from . import account

    return account.bets_report(max(1, min(days, 365)))


@app.post("/api/bets")
def bets_add(req: BetRequest) -> dict:
    from . import account

    try:
        return {"id": account.add_bet(req.stake, req.odds, req.slipId, req.code, req.label, req.suggested)}
    except ValueError as exc:
        raise _bad(exc) from exc


@app.patch("/api/bets/{bet_id}")
def bets_update(bet_id: int, req: BetUpdate) -> dict:
    from . import account

    try:
        account.settle_bet(bet_id, req.status, req.returned)
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc
    return {"ok": True}


@app.delete("/api/bets/{bet_id}")
def bets_delete(bet_id: int) -> Response:
    from . import account

    if not account.delete_bet(bet_id):
        raise HTTPException(404, "No such bet")
    return Response(status_code=204)


@app.get("/api/alerts")
def alerts_view() -> dict:
    from . import account

    return account.list_alerts()


class ReadRequest(BaseModel):
    ids: list[int] | None = None


@app.post("/api/alerts/read")
def alerts_read(req: ReadRequest) -> dict:
    from . import account

    account.mark_read(req.ids)
    return account.list_alerts()


# ------------------------------------------------------------ teams, prices, closing line, ops


@app.get("/api/search")
def search_view(q: str = Query("", max_length=80)) -> list[dict]:
    from . import team

    return team.search(q)


@app.get("/api/team/{team_id}")
def team_view(team_id: str) -> dict:
    from . import team

    try:
        return team.detail(team_id)
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc


@app.get("/api/watchlist")
def watchlist_get() -> list[dict]:
    from . import team

    return team.watchlist_view()


class FollowRequest(BaseModel):
    teamId: str
    name: str = Field(max_length=120)
    league: str | None = None
    on: bool = True


@app.post("/api/watchlist")
def watchlist_set(req: FollowRequest) -> list[dict]:
    from . import account, team
    from .stats import sr_numeric_id

    uid = sr_numeric_id(req.teamId)
    if not uid:
        raise HTTPException(422, "Not a team id")
    account.follow(uid, req.name, req.league, req.on)
    return team.watchlist_view()


@app.get("/api/price")
def price_view(eventId: str, marketId: str, outcomeId: str, specifier: str = "") -> dict:
    """One pick's price story: when published, now, fair price, history, and other bookmakers."""
    from . import oddsapi, prices, scanner

    snap = scanner.latest() or {}
    k = (eventId, marketId, specifier, outcomeId)
    feed = next(iter(history.list_feed(0, pick=k)), None)
    live = next((p for p in snap.get("published", []) + snap.get("held", [])
                 if (p["eventId"], p["marketId"], p.get("specifier") or "", p["outcomeId"]) == k), None)
    if not feed and not live:
        raise HTTPException(404, "booker hasn't published or held this pick")
    win = (live or {}).get("winProb") or (feed or {}).get("win_prob")
    model = (live or {}).get("modelProb") or (feed or {}).get("model_prob")
    fair = 1 / win if win else None
    now_odds = (snap.get("priceMap") or {}).get(prices.key(eventId, marketId, specifier, outcomeId))
    pub_odds = (feed or {}).get("odds") or (live or {}).get("odds")
    info = live or {"fixture": feed["fixture"], "league": feed["league"], "pick": feed["pick"], "market": feed["market"],
                    "startTime": None, "marketId": marketId, "outcomeId": outcomeId, "specifier": specifier}
    pick_for_compare = {**info, "modelProb": win, "country": (live or {}).get("country"),
                        "startMs": (feed or {}).get("start_ms") or (live or {}).get("startMs"),
                        "tournament": (live or {}).get("tournament")}
    return {
        "pick": info, "status": (feed or {}).get("status") or "live", "startMs": (feed or {}).get("start_ms"),
        "published": {"odds": pub_odds, "ms": (feed or {}).get("at_ms"),
                      "edge": win * pub_odds - 1 if win and pub_odds else None},
        "now": {"odds": now_odds, "edge": win * now_odds - 1 if win and now_odds else None,
                "checkedMs": snap.get("finishedMs")},
        "fair": fair, "modelProb": model, "winProb": win,
        "history": prices.history_for(eventId, marketId, specifier, outcomeId),
        "compare": oddsapi.compare(pick_for_compare),
    }


class SlipLeg(BaseModel):
    eventId: str
    marketId: str
    outcomeId: str
    specifier: str = ""
    odds: float


class SlipCheck(BaseModel):
    legs: list[SlipLeg] = Field(min_length=1, max_length=50)


SLIP_PRICE_MAX_AGE_MS = 15 * 60_000  # older than this, a hosted slip check asks SportyBet instead


@app.post("/api/slip/check")
def slip_check(req: SlipCheck) -> dict:
    """Before booking: has any price moved since you added it, and has any match started?"""
    from . import prices, scanner

    snap = scanner.latest() or {}
    pm = snap.get("priceMap") or {}
    starts = {f["eventId"]: f["startMs"] for f in snap.get("fixtureList") or []}
    now = int(time.time() * 1000)
    checked = snap.get("finishedMs")
    fresh: dict[str, tuple[int, dict[str, float]]] = {}
    if db.hosted() and now - (checked or 0) > SLIP_PRICE_MAX_AGE_MS:
        from . import quotes

        # Only matches from the last scan: this endpoint is open to visitors and mustn't be a proxy to SportyBet.
        fresh = quotes.current(leg.eventId for leg in req.legs if starts.get(leg.eventId, 0) > now)
    legs = []
    for leg in req.legs:
        k = prices.key(leg.eventId, leg.marketId, leg.specifier, leg.outcomeId)
        # A match SportyBet answered for uses that answer alone: a price it no longer offers is unknown, not unchanged.
        at, cur = (fresh[leg.eventId][0], fresh[leg.eventId][1].get(k)) if leg.eventId in fresh else (checked, pm.get(k))
        st = starts.get(leg.eventId)
        legs.append({**leg.model_dump(), "now": cur, "moved": cur is not None and abs(cur - leg.odds) >= 0.005,
                     "started": bool(st and st <= now), "startMs": st, "checkedMs": at})
    return {"legs": legs, "checkedMs": min((x["checkedMs"] for x in legs if x["checkedMs"]), default=None)}


@app.get("/api/record/closing")
def record_closing(period: Period = "season") -> dict:
    from . import prices, record

    return prices.closing_report(record.period_start_ms(period))


_HEALTH: dict[str, Any] = {"probe": None, "probeMs": 0, "booking": None}


def _probe_sportybet() -> dict:
    t0 = time.time()
    try:
        SportyBetClient(region="ng").list_sports()
        return {"status": "Healthy", "latencyMs": int((time.time() - t0) * 1000), "error": None, "okMs": int(time.time() * 1000)}
    except Exception as exc:  # noqa: BLE001
        return {"status": "Down", "latencyMs": None, "error": type(exc).__name__, "okMs": None}


ODDS_CREDITS_WARN = 300


@app.get("/api/ops")
def ops_view() -> dict:
    from . import account, ai, oddsapi, prices, scanner

    now = int(time.time() * 1000)
    if not _HEALTH["probe"] or now - _HEALTH["probeMs"] > 60_000:
        _HEALTH["probe"], _HEALTH["probeMs"] = _probe_sportybet(), now
    sb = _HEALTH["probe"]
    snap = scanner.latest() or {}
    settings = account.get_settings()
    day0 = int(time.mktime(time.localtime(now / 1000)[:3] + (0, 0, 0, 0, 0, -1)) * 1000)
    feed_today = history.feed_counts(day0)
    codes_today, last_code = history.code_counts(day0)
    unsettled = sum(1 for r in history.list_feed(now - 7 * 86_400_000, status="published")
                    if r["result"] == "pending" and (r["start_ms"] or now) < now - 3 * 3_600_000)
    odds = oddsapi.status()
    ai_s = ai.status()
    settle = _settler()
    sources = [
        {"name": "Fixtures and odds · SportyBet", **sb},
        {"name": "Results feed", "status": "Down" if settle["error"] else "Healthy" if settle["last"] else "Waiting",
         "latencyMs": None, "error": settle["error"], "okMs": (settle["last"] or {}).get("at")},
        {"name": "Odds · other bookmakers (The Odds API)",
         "status": "Off" if not odds["configured"] else "Degraded" if odds["lastError"] else "Healthy",
         "latencyMs": odds["latencyMs"], "error": odds["lastError"], "okMs": odds["lastOkMs"],
         "note": f"{odds['remaining']} credits left · {odds['callsToday']}/{odds['dailyCalls']} lookups today"
         if odds["remaining"] is not None else f"{odds['callsToday']}/{odds['dailyCalls']} lookups today"},
        {"name": "News search (AI briefing)", "status": "Healthy" if ai_s.get("research") else "Off",
         "latencyMs": None, "error": None, "okMs": None,
         "note": f"{ai_s.get('usedToday', 0)} of {ai_s.get('dailyLimit', 0)} searches today"},
        {"name": "Booking codes · SportyBet", "status": "Healthy" if last_code else "Waiting", "latencyMs": None,
         "error": None, "okMs": last_code},
    ]
    from .edge import calibration_staleness

    calib = scanner._calibration_meta(service.CACHE_DIR)
    last_scan = prices.scans(1)[0] if prices.scans(1) else None
    scan = scanner.STATE.to_dict()
    if db.hosted():
        # No scan thread on Vercel: Supabase's scheduler calls /api/cron/tick (scanner.HOSTED_SCAN_HOURS).
        scan.update(intervalMin=0, scheduled="cron", nextMs=scanner.next_hosted_scan_ms(now))
    budget = []
    try:  # the API sends its credit count as a header string
        credits = float(odds["remaining"]) if odds.get("remaining") not in (None, "") else None
    except (TypeError, ValueError):
        credits = None
    if credits is not None and credits < ODDS_CREDITS_WARN:
        budget.append(f"The Odds API has {int(credits)} credits left. Bookmaker comparisons stop when it hits 0.")
    if ai_s.get("dailyLimit") and (ai_s.get("usedToday") or 0) >= 0.8 * ai_s["dailyLimit"]:
        budget.append(f"News search has used {ai_s.get('usedToday', 0)} of {ai_s['dailyLimit']} searches today. "
                      f"AI briefings stop at the limit until midnight.")
    return {
        "paused": bool(settings.get("publishingPaused")), "pauseReason": settings.get("pauseReason") or "",
        "scan": scan, "lastScan": last_scan, "budget": budget,
        # Same source as the Predictions page: the latest scan's snapshot.
        "published": len(snap.get("published") or []), "held": len(snap.get("held") or []),
        "fixtures": snap.get("fixtures"),
        "publishedToday": feed_today.get("published", 0),
        "heldToday": feed_today.get("held", 0), "rated": snap.get("rated"),
        "codesToday": codes_today, "unsettled": unsettled, "sources": sources, "scans": prices.scans(20),
        "jobs": [
            {"name": "Team ratings", "detail": "refit from season results on every scan (cached 3 h)", "ok": True},
            {"name": "Calibration", "detail": f"fitted {str(calib.get('fitted', ''))[:10]} · {calib.get('matches')} matches" if calib else "not fitted yet",
             "ok": bool(calib) and not calibration_staleness(service.CACHE_DIR, "football")},
            {"name": "Settlement sweep", "detail": f"{'after each scan' if db.hosted() else f'every {SETTLE_EVERY_S // 60} min'} · {unsettled} waiting", "ok": not settle["error"]},
            {"name": "Scan", "detail": f"{scanner.schedule_text()}" if db.hosted()
             else f"every {scanner.STATE.interval_min} min" if scanner.STATE.interval_min else "manual only",
             "ok": not scanner.STATE.error},
        ],
    }


class PauseRequest(BaseModel):
    paused: bool
    reason: str = Field("", max_length=200)


@app.post("/api/ops/pause")
def ops_pause(req: PauseRequest) -> dict:
    from . import account

    account.update_settings({"publishingPaused": req.paused, "pauseReason": req.reason if req.paused else ""})
    return ops_view()


# ------------------------------------------------------------------------------------------ hosting
#
# Hosted (see booker/db.py), there are no background threads: an outside scheduler calls /api/cron/tick three
# times a day with the CRON_SECRET, and that one request scans, settles and tidies the caches. People sign in
# with Supabase Auth (booker/users.py); the rules for who may call what are just below. Locally both stay off.

# Everything a model or a published figure is read back from. The prune below clears short-lived scan
# and odds caches; a fit that took minutes to earn is not rubbish just because it is a day old.
KEEP_FILES = (".booker_cache/calibration.json", ".booker_cache/ai/quota.json", ".booker_cache/oddsapi/budget.json",
              ".booker_cache/motivated_calibration.json", ".booker_cache/backtest_published.json",
              ".booker_cache/nn.json", ".booker_cache/policy.json", ".booker_cache/rl.json",
              ".booker_cache/goals.json", ".booker_cache/matches.jsonl",
              _SETTLER_PATH)


def _cron_authorized(request: Request) -> bool:
    import hmac
    import os

    secret = os.environ.get("CRON_SECRET") or ""
    if not secret:
        return False
    # Header only: a secret in the URL ends up in access logs.
    given = request.headers.get("authorization", "").removeprefix("Bearer ").strip()
    return hmac.compare_digest(given.encode(), secret.encode())


RETRY_SCAN_WITHIN_S = 90  # leaves the second try, and settling, room inside the 300 s function limit
RETRY_PAUSE_S = 10


@app.api_route("/api/cron/tick", methods=["GET", "POST"], include_in_schema=False)
def cron_tick(request: Request) -> dict:
    """Scan for predictions, settle finished games and prune old cache rows. Called by the scheduler."""
    from . import scanner

    if not _cron_authorized(request):
        raise HTTPException(401, "Missing or wrong CRON_SECRET")
    t0 = time.time()
    scanned = scanner.start(wait=True)
    if scanned and scanner.STATE.error and time.time() - t0 < RETRY_SCAN_WITHIN_S:
        time.sleep(RETRY_PAUSE_S)  # whatever refused us needs a moment
        scanned = scanner.start(wait=True)  # the next scheduled run is hours away, so try once more now
    out: dict[str, Any] = {"scanned": scanned, "scan": {k: v for k, v in scanner.STATE.to_dict().items() if k != "log"}}
    out["settle"] = _settle_once()
    try:
        out["pruned"] = store.prune(".booker_cache/", 24 * 3600, keep=KEEP_FILES)
    except Exception as exc:  # noqa: BLE001
        out["pruned"] = f"failed: {exc!r}"
    out["seconds"] = round(time.time() - t0, 1)
    return out


@app.api_route("/api/cron/settle", methods=["GET", "POST"], include_in_schema=False)
def cron_settle(request: Request) -> dict:
    """Settle finished games without scanning: cheap enough to run between scans."""
    if not _cron_authorized(request):
        raise HTTPException(401, "Missing or wrong CRON_SECRET")
    return {"settle": _settle_once()}


# Who may call what, once accounts are on (hosted with Supabase Auth). Reading is open: a visitor sees the
# predictions, record, match and team pages, and anything personal raises PermissionError -> 401. Changing
# anything needs a signed-in user, apart from the two read-only calculators below. The admin
# (BOOKER_ADMIN_EMAILS) alone runs scans and backtests and sees the ops console.
PUBLIC_WRITES = ("/api/accumulators", "/api/slip/check")
ADMIN_ONLY = ("/api/ops", "/api/jobs/backtest", "/api/jobs/learned", "/api/backtest/publish",
              "/api/history/settle")
ADMIN_ONLY_WRITES = ("/api/scan",)
OPEN_PATHS = ("/api/cron/", "/api/session")


def _needs(request: Request) -> str:
    """'admin', 'user' or 'none' for this request."""
    path, method = request.url.path, request.method
    if not path.startswith("/api/") or path.startswith(OPEN_PATHS):
        return "none"
    if path.startswith(ADMIN_ONLY) or (method != "GET" and path.startswith(ADMIN_ONLY_WRITES)):
        return "admin"
    if method in ("GET", "HEAD", "OPTIONS") or path in PUBLIC_WRITES:
        return "none"
    return "user"


@app.middleware("http")
async def auth_gate(request: Request, call_next):
    from . import users

    if not users.auth_enabled():
        if db.hosted() and request.url.path.startswith("/api/") and not request.url.path.startswith(OPEN_PATHS):
            # Fail closed: a hosted copy without Supabase Auth configured would be open to anyone with the link.
            return JSONResponse({"detail": "Accounts aren't configured on this server (SUPABASE_URL)"}, status_code=503)
        return await call_next(request)
    auth = request.headers.get("authorization", "")
    user = users.verify(auth[7:].strip()) if auth.lower().startswith("bearer ") else None
    need = _needs(request)
    if need != "none" and user is None:
        return JSONResponse({"detail": "Sign in to use this"}, status_code=401)
    if need == "admin" and not (user and user.admin):
        return JSONResponse({"detail": "Only the admin can do this"}, status_code=403)
    token = users.set_current(user)
    try:
        if user is not None:
            try:
                users.touch(user)
            except Exception:  # noqa: BLE001 - never block a request on bookkeeping
                pass
        return await call_next(request)
    finally:
        users.reset_current(token)


@app.exception_handler(PermissionError)
async def _permission_error(request: Request, exc: PermissionError) -> JSONResponse:
    from . import users

    return JSONResponse({"detail": str(exc) or "Sign in to use this"},
                        status_code=401 if users.current() is None else 403)


@app.get("/api/session")
def session() -> dict:
    """What the page needs to show sign-in: whether accounts are on, the Supabase project to sign in with, and
    who (if anyone) this request is from."""
    from . import users

    u = users.current()
    on = users.auth_enabled()
    return {
        "auth": {"url": users.supabase_url(), "key": users.public_key()} if on else None,
        "user": None if u is None else {"id": u.id, "email": u.email, "name": u.name, "avatar": u.avatar,
                                        "admin": u.admin, "local": not on},
    }


def _scan_interval() -> int:
    import os

    from .scanner import DEFAULT_INTERVAL_MIN

    try:
        return max(0, int(os.environ.get("BOOKER_SCAN_MINUTES", DEFAULT_INTERVAL_MIN)))
    except ValueError:
        return DEFAULT_INTERVAL_MIN


if db.hosted():  # no scheduler thread here: /api/cron/tick runs the scan, so show its interval on the ops page
    from . import scanner as _scanner

    _scanner.STATE.interval_min = _scan_interval()


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="booker web", description="Run the booker browser UI locally.")
    ap.add_argument("--host", default="127.0.0.1",
                    help="Interface to bind. Use 0.0.0.0 to open it from your phone on the same Wi-Fi")
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--no-browser", action="store_true", help="Don't open a browser tab")
    ns = ap.parse_args(argv)
    try:
        import uvicorn
    except ImportError:
        print("The web UI needs extra packages: pip install -r requirements.txt")
        return 1
    url = f"http://{'127.0.0.1' if ns.host == '0.0.0.0' else ns.host}:{ns.port}"
    print(f"booker UI on {url}  (Ctrl+C to stop)")
    if not ns.no_browser:
        webbrowser.open(url)
    threading.Thread(target=_settle_loop, name="booker-settle", daemon=True).start()
    every = _scan_interval()
    if every > 0:
        from . import scanner

        threading.Thread(target=scanner.scheduler, args=(every,), name="booker-scan-scheduler", daemon=True).start()
        print(f"Scanning for predictions every {every} minutes (BOOKER_SCAN_MINUTES=0 turns this off)")
    uvicorn.run(app, host=ns.host, port=ns.port, log_level="warning")
    return 0
