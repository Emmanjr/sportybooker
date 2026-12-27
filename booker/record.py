"""The public track record: how the published (and held-back) predictions actually did.

Built from the feed table (each pick's first publish decision, booker/scanner.py) joined with the prediction
log's settled results. Profit is in units: 1 unit staked on every published pick at the odds it was published
at. Nothing is removed: held-back picks are graded alongside, so the record can't be cherry-picked.
"""

from __future__ import annotations

import csv
import io
import time
from datetime import date, datetime, timedelta
from pathlib import Path

from . import history

SETTLED = {"won", "lost", "half-won", "half-lost", "void"}
MARKET_GROUPS = {"1": "Match result", "10": "Double chance", "11": "Draw no bet", "18": "Goals over/under",
                 "29": "Both teams to score"}
EDGE_BANDS = [(0.0, 0.08, "+5% to +8%"), (0.08, 0.12, "+8% to +12%"), (0.12, 9.0, "+12% or more")]
CAL_BINS = [(0.0, 0.5), (0.5, 0.6), (0.6, 0.7), (0.7, 0.8), (0.8, 0.9), (0.9, 1.01)]


def units(row: dict) -> float | None:
    """Return on a 1-unit stake, net: +odds-1 won, -1 lost, 0 void, halves for quarter lines."""
    r, o = row["result"], row["odds"] or 0
    return {"won": o - 1, "half-won": (o - 1) / 2, "lost": -1.0, "half-lost": -0.5, "void": 0.0}.get(r)


def _hit(row: dict) -> float | None:
    return {"won": 1.0, "half-won": 1.0, "lost": 0.0, "half-lost": 0.0}.get(row["result"])


def season_start(today: date | None = None) -> date:
    today = today or date.today()
    return date(today.year if today.month >= 8 else today.year - 1, 8, 1)


def period_start_ms(period: str, today: date | None = None) -> int:
    today = today or date.today()
    if period == "30":
        d = today - timedelta(days=30)
    elif period == "90":
        d = today - timedelta(days=90)
    else:
        d = season_start(today)
    return int(datetime.combine(d, datetime.min.time()).timestamp() * 1000)


def _rate(rows: list[dict]) -> dict:
    graded = [r for r in rows if _hit(r) is not None]
    n = len(graded)
    won = sum(_hit(r) for r in graded)
    exp = sum(r["win_prob"] or 0 for r in graded)
    return {"n": n, "won": int(won), "lost": n - int(won), "hitRate": won / n if n else None,
            "expected": exp / n if n else None, "expectedWins": exp}


def _breakdown(rows: list[dict], key) -> list[dict]:
    groups: dict[str, list[dict]] = {}
    for r in rows:
        groups.setdefault(key(r), []).append(r)
    out = []
    for k, rs in groups.items():
        g = _rate(rs)
        if g["n"]:
            out.append({"k": k, "n": g["n"], "actual": g["hitRate"], "expected": g["expected"]})
    return sorted(out, key=lambda x: -x["n"])


def _band(edge: float | None) -> str:
    for lo, hi, label in EDGE_BANDS:
        if edge is not None and lo <= edge < hi:
            return label
    return EDGE_BANDS[0][2]


def worst_stretch(series: list[tuple[int, float]]) -> dict | None:
    """Largest peak-to-trough fall in cumulative units, with when it started and ended."""
    if not series:
        return None
    peak, peak_ms, best = 0.0, series[0][0], None
    for ms, cum in series:
        if cum > peak:
            peak, peak_ms = cum, ms
        dd = cum - peak
        if best is None or dd < best["units"]:
            best = {"units": round(dd, 3), "fromMs": peak_ms, "toMs": ms}
    return best if best and best["units"] < 0 else None


def longest_losing_run(rows: list[dict]) -> int:
    run = best = 0
    for r in rows:
        if r["result"] in ("lost", "half-lost"):
            run += 1
            best = max(best, run)
        elif r["result"] in ("won", "half-won"):
            run = 0
    return best


def report(period: str = "season", path: Path | None = None, now_ms: int | None = None,
           rows: list[dict] | None = None) -> dict:
    now_ms = now_ms or int(time.time() * 1000)
    rows = history.list_feed(period_start_ms(period), path) if rows is None else rows
    settled = [r for r in rows if r["result"] in SETTLED and (r["start_ms"] or 0) <= now_ms]
    pub = [r for r in settled if r["status"] == "published"]
    held = [r for r in settled if r["status"] == "held"]

    cum, series = 0.0, []
    for r in sorted(pub, key=lambda r: r["start_ms"] or 0):
        u = units(r)
        if u is None:
            continue
        cum += u
        series.append((r["start_ms"], round(cum, 3)))
    staked = sum(1 for r in pub if r["result"] != "void")
    rate = _rate(pub)

    cal = []
    for lo, hi in CAL_BINS:
        rs = [r for r in pub + held if _hit(r) is not None and lo <= (r["win_prob"] or 0) < hi]
        if rs:
            cal.append({"lo": lo, "hi": min(hi, 1.0), "n": len(rs),
                        "predicted": sum(r["win_prob"] for r in rs) / len(rs),
                        "actual": sum(_hit(r) for r in rs) / len(rs)})

    table = sorted(settled, key=lambda r: -(r["start_ms"] or 0))
    return {
        "period": period,
        "sinceMs": period_start_ms(period),
        "published": {**rate, "settled": len(pub), "void": sum(r["result"] == "void" for r in pub)},
        "profit": round(cum, 3),
        "roi": cum / staked if staked else None,
        "worst": worst_stretch(series),
        "losingRun": longest_losing_run(sorted(pub, key=lambda r: r["start_ms"] or 0)),
        "held": {**_rate(held), "settled": len(held)},
        "pending": sum(1 for r in rows if r["status"] == "published" and r["result"] == "pending"),
        "series": [{"ms": ms, "units": u} for ms, u in series],
        "byMarket": _breakdown(pub, lambda r: MARKET_GROUPS.get(_market_id(r), r["market"] or "Other")),
        "byLeague": _breakdown(pub, lambda r: r["league"] or "Other")[:12],
        "byEdge": _breakdown(pub, lambda r: _band(r["edge"])),
        "calibration": cal,
        "rows": [{"eventId": r["event_id"], "marketId": r["market_id"], "outcomeId": r["outcome_id"],
                  "specifier": r["specifier"], "startMs": r["start_ms"], "fixture": r["fixture"],
                  "league": r["league"], "market": r["market"], "pick": r["pick"], "odds": r["odds"],
                  "winProb": r["win_prob"], "modelProb": r["model_prob"], "bookProb": r["book_prob"],
                  "edge": r["edge"], "status": r["status"], "reason": r["reason"], "result": r["result"],
                  "score": r["score"], "units": units(r) if r["status"] == "published" else None}
                 for r in table[:300]],
        "rowsTotal": len(table),
    }


def _market_id(r: dict) -> str:
    return str(r.get("market_id") or "")


def summary(path: Path | None = None, now_ms: int | None = None) -> dict:
    """The home page's last-30-days numbers."""
    rows = history.list_feed(period_start_ms("30"), path)
    rep = report("30", path, now_ms, rows)
    weekly: dict[int, float] = {}
    for r in rows:
        if r["status"] == "published" and r["result"] in SETTLED:
            wk = int((r["start_ms"] or 0) // (7 * 86_400_000))
            weekly[wk] = weekly.get(wk, 0.0) + (units(r) or 0.0)
    return {"hitRate": rep["published"]["hitRate"], "expected": rep["published"]["expected"],
            "won": rep["published"]["won"], "lost": rep["published"]["lost"], "settled": rep["published"]["n"],
            "profit": rep["profit"], "worstWeek": min(weekly.values()) if weekly else None}


def to_csv(period: str = "season", path: Path | None = None) -> str:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["kickoff", "league", "fixture", "market", "pick", "odds", "model_prob", "book_prob", "win_prob",
                "edge", "status", "held_reason", "result", "score", "units"])
    for r in history.list_feed(period_start_ms(period), path):
        w.writerow([datetime.fromtimestamp((r["start_ms"] or 0) / 1000).isoformat(timespec="minutes"), r["league"],
                    r["fixture"], r["market"], r["pick"], r["odds"], r["model_prob"], r["book_prob"], r["win_prob"],
                    r["edge"], r["status"], r["reason"] or "", r["result"], r["score"] or "",
                    "" if units(r) is None or r["status"] != "published" else round(units(r), 3)])
    return buf.getvalue()
