"""What actually happened to your picks: hit rate vs what the model expected, and profit, broken down by
market, league, odds band and edge band. Built from the settled slips in `booker.history`.

Leg-level numbers use a flat 1-unit stake on every pick, so they work even when you never entered stakes,
and the same pick booked on two slips counts once. A row is marked `significant` only when an exact
binomial test puts its gap from the model below a 5% chance; anything less is most likely noise.

`python -m booker performance [--json]`
"""

from __future__ import annotations

import json
import math
import re
import sys
from pathlib import Path
from typing import Any, Callable

from . import db, history, store, users
from .history import HALF_LOST, HALF_WON, LOST, VOID, WON

SETTLED_LEG = (WON, LOST, VOID, HALF_WON, HALF_LOST)
MIN_ROWS_FOR_INSIGHT = 20  # don't call a market "winning" or "losing" on fewer settled picks than this

ODDS_BANDS = [(1.0, 1.30), (1.30, 1.50), (1.50, 1.80), (1.80, 2.20), (2.20, 3.00), (3.00, math.inf)]
EDGE_BANDS = [(-math.inf, 0.0), (0.0, 0.02), (0.02, 0.05), (0.05, 0.10), (0.10, math.inf)]


def _band(x: float, bands: list[tuple[float, float]], fmt: Callable[[float, float], str]) -> tuple[int, str]:
    for i, (lo, hi) in enumerate(bands):
        if lo <= x < hi:
            return i, fmt(lo, hi)
    return len(bands), "other"


def _odds_label(lo: float, hi: float) -> str:
    return f"{lo:.2f}+" if hi == math.inf else f"{lo:.2f}-{hi:.2f}"


def _edge_label(lo: float, hi: float) -> str:
    if lo == -math.inf:
        return "negative"
    if hi == math.inf:
        return f"+{lo:.0%} or more"
    return f"+{lo:.0%} to +{hi:.0%}"


def market_family(market: str | None) -> str:
    """'Over/Under (2.5)' -> 'Over/Under', so every line of a market is grouped together."""
    return re.sub(r"\s*\([^)]*\)\s*$", "", market or "").strip() or "Unknown"


def _legs(path: Path | None) -> list[dict]:
    """Settled legs, one per distinct pick (event + market + line + outcome)."""
    with history._db(path) as con:
        rows = [dict(r) for r in con.execute(
            "SELECT l.*, s.kind FROM legs l JOIN slips s ON s.id = l.slip_id WHERE s.user_id = ? AND "
            f"l.result IN ({','.join('?' * len(SETTLED_LEG))}) ORDER BY l.start_ms, l.id", (users.uid(), *SETTLED_LEG))]
    seen: set[tuple] = set()
    out = []
    for r in rows:
        key = (r["event_id"], r["market_id"], r["specifier"] or "", r["outcome_id"])
        if key in seen:
            continue
        seen.add(key)
        r["units"] = (history.leg_factor(r["result"], r["odds"] or 1.0) or 0.0) - 1.0  # flat 1-unit profit
        r["expected"] = r["model_prob"] if r["model_prob"] is not None else r["book_prob"]
        out.append(r)
    return out


def _binom_two_sided(k: int, n: int, p: float) -> float:
    """Exact two-sided p-value for k wins in n picks that each win with probability p.

    The normal shortcut (gap > 2 standard errors) breaks down on small samples: a single lost 90% pick
    is a 3-SE gap, yet a 90% pick loses one time in ten. The exact tail never flags that.
    """
    if n <= 0:
        return 1.0
    if p <= 0 or p >= 1:  # a certain pick: only the certain outcome has any chance
        return 1.0 if k == (n if p >= 1 else 0) else 0.0
    # In log space: math.comb times p**i overflows a float once n passes about a thousand.
    lp, lq, lgn = math.log(p), math.log1p(-p), math.lgamma(n + 1)
    pmf = [math.exp(lgn - math.lgamma(i + 1) - math.lgamma(n - i + 1) + i * lp + (n - i) * lq) for i in range(n + 1)]
    lower, upper = sum(pmf[: k + 1]), sum(pmf[k:])
    return min(1.0, 2 * min(lower, upper))


# How many distinct matches a table row needs before its p-value means anything. The cluster-robust
# variance below is an asymptotic estimate, and with a handful of matches it is noise.
MIN_CLUSTERS = 20


def _clustered(legs: list[dict]) -> dict | None:
    """Hit rate against expectation, with the standard error clustered on the match.

    One match carries a dozen or more markets that rise and fall together: a shock result loses the
    Home, the Over, the BTTS and the Double Chance at once. Counting them as that many independent
    trials shrinks the standard error by roughly the square root of the markets per match and turns
    ordinary variance into a "significant" finding. Here each match contributes one residual, however
    many picks it held, which is the usual sandwich estimator.

    It also drops the assumption that every pick shared one win probability: residuals are taken
    against each pick's own expectation."""
    decided = [l for l in legs if l["result"] != VOID and l["expected"] is not None]
    if not decided:
        return None
    by_match: dict[Any, float] = {}
    for l in decided:
        won = 1.0 if l["result"] in (WON, HALF_WON) else 0.0
        by_match[l.get("event_id")] = by_match.get(l.get("event_id"), 0.0) + (won - l["expected"])
    total = sum(by_match.values())
    variance = sum(v * v for v in by_match.values())
    clusters = len(by_match)
    if variance <= 0:
        return {"clusters": clusters, "n": len(decided), "se": None, "z": None, "p": 1.0}
    z = total / math.sqrt(variance)
    return {
        "clusters": clusters,
        "n": len(decided),
        # Standard error of the hit rate itself, so it is comparable with `diff`.
        "se": math.sqrt(variance) / len(decided),
        "z": z,
        "p": math.erfc(abs(z) / math.sqrt(2.0)),
    }


def _row(key: str, legs: list[dict], order: int = 0) -> dict:
    """One table row: hit rate vs expected, flat-stake ROI. Voids count toward profit but not hit rate."""
    decided = [l for l in legs if l["result"] != VOID]
    won = sum(1 for l in decided if l["result"] in (WON, HALF_WON))  # same counting as history.summary
    with_exp = [l for l in decided if l["expected"] is not None]
    hit = won / len(decided) if decided else None
    exp = sum(l["expected"] for l in with_exp) / len(with_exp) if with_exp else None
    units = sum(l["units"] for l in legs)
    clustered = _clustered(legs)
    # The clustered standard error, not the one that pretends every market is its own experiment.
    se = clustered["se"] if clustered else None
    diff = (hit - exp) if hit is not None and exp is not None else None
    enough = bool(clustered and clustered["clusters"] >= MIN_CLUSTERS)
    return {
        "key": key,
        "order": order,
        "n": len(legs),
        "won": won,
        "hitRate": hit,
        "expected": exp,
        "diff": diff,
        "clusters": clustered["clusters"] if clustered else 0,
        "significant": bool(enough and se and clustered["p"] is not None and clustered["p"] < 0.05),
        # Not proven yet, but more than a standard deviation and a half off: say so instead of "normal luck".
        "watch": bool(diff is not None and se and abs(diff) >= 1.5 * se
                      and not (enough and clustered["p"] is not None and clustered["p"] < 0.05)),
        "avgOdds": sum(l["odds"] or 0 for l in legs) / len(legs) if legs else None,
        "units": units,
        "roi": units / len(legs) if legs else None,
    }


def _group(legs: list[dict], key: Callable[[dict], tuple[int, str] | str], by_order: bool = False) -> list[dict]:
    groups: dict[str, list[dict]] = {}
    orders: dict[str, int] = {}
    for l in legs:
        k = key(l)
        order, label = k if isinstance(k, tuple) else (0, k)
        groups.setdefault(label, []).append(l)
        orders[label] = order
    rows = [_row(label, ls, orders[label]) for label, ls in groups.items()]
    rows.sort(key=(lambda r: r["order"]) if by_order else (lambda r: (-r["n"], r["key"])))
    return rows


def _slip_rows(path: Path | None) -> tuple[list[dict], list[dict]]:
    with history._db(path) as con:
        slips = [dict(r) for r in con.execute(
            "SELECT * FROM slips WHERE user_id = ? AND status IN ('won','lost') ORDER BY COALESCE(settled_ms, created_ms),"
            " id", (users.uid(),))]
    by_kind: dict[str, list[dict]] = {}
    for s in slips:
        by_kind.setdefault(s["kind"], []).append(s)
    rows = []
    for kind, ss in sorted(by_kind.items(), key=lambda kv: -len(kv[1])):
        won = sum(1 for s in ss if s["status"] == WON)
        exp = [s["model_prob"] for s in ss if s["model_prob"] is not None]
        units = sum((s["payout_factor"] or 0.0) - 1.0 for s in ss)
        staked = [s for s in ss if s["stake"]]
        rows.append({
            "key": kind, "n": len(ss), "won": won, "hitRate": won / len(ss),
            "expected": sum(exp) / len(exp) if exp else None,
            "avgOdds": sum(s["total_odds"] or 0 for s in ss) / len(ss),
            "units": units, "roi": units / len(ss),
            "staked": sum(s["stake"] for s in staked),
            "profit": sum(s["stake"] * ((s["payout_factor"] or 0.0) - 1.0) for s in staked),
        })
    return rows, slips


def _timeline(legs: list[dict], slips: list[dict]) -> dict:
    """Cumulative flat-stake profit (units), in settlement order: picks by kick-off, slips by settle time."""
    out: dict[str, list[dict]] = {"legs": [], "slips": []}
    acc = 0.0
    for l in legs:
        acc += l["units"]
        out["legs"].append({"t": l["start_ms"], "units": round(acc, 4)})
    acc = 0.0
    for s in slips:
        acc += (s["payout_factor"] or 0.0) - 1.0
        out["slips"].append({"t": s["settled_ms"] or s["created_ms"], "units": round(acc, 4)})
    return out


def _insights(overall: dict, markets: list[dict], leagues: list[dict], edges: list[dict]) -> list[dict]:
    """Plain-language takeaways, only where the sample is big enough to mean something."""
    out: list[dict] = []
    n = overall["n"]
    exp = overall.get("expected")
    band = math.sqrt(exp * (1 - exp) / max(n, 1)) if exp is not None and 0 < exp < 1 else math.sqrt(0.25 / max(n, 1))
    if n < 50:
        out.append({"tone": "note", "text": f"Only {n} settled pick(s) so far. At the model's own odds, gaps under "
                    f"about {band:.0%} are normal luck; anything past {1.5 * band:.0%} is worth watching."})
    # A drift this size is worth flagging early (from 10 picks), even before the 20 needed for other takeaways.
    flagged = overall.get("watch") or overall["significant"]
    if overall["diff"] is not None and (n >= MIN_ROWS_FOR_INSIGHT or (flagged and n >= 10)):
        if overall["significant"]:
            word = "better" if overall["diff"] > 0 else "worse"
            out.append({"tone": "good" if overall["diff"] > 0 else "bad",
                        "text": f"Picks are landing {abs(overall['diff']):.0%} {word} than the model expected "
                                f"({overall['hitRate']:.0%} vs {overall['expected']:.0%})."})
        elif overall.get("watch"):
            word = "more" if overall["diff"] > 0 else "less"
            out.append({"tone": "bad" if overall["diff"] < 0 else "note",
                        "text": f"Picks are winning {word} often than the model said ({overall['hitRate']:.0%} vs "
                                f"{overall['expected']:.0%}). That's more than normal luck usually explains, so treat "
                                f"the model's percentages with caution until more results come in."})
        else:
            out.append({"tone": "note", "text": f"Picks land about as often as the model said "
                        f"({overall['hitRate']:.0%} vs {overall['expected']:.0%}), so its probabilities look honest."})
    for label, rows in (("market", markets), ("league", leagues)):
        for r in rows:
            if r["n"] < MIN_ROWS_FOR_INSIGHT or r["roi"] is None:
                continue
            if r["roi"] <= -0.05 and (r["diff"] or 0) < 0:
                out.append({"tone": "bad", "text": f"{r['key']} ({label}) is losing: {r['n']} picks, won "
                            f"{r['hitRate']:.0%} vs {r['expected']:.0%} expected, {r['roi']:+.0%} per pick. "
                            f"Consider excluding it."})
            elif r["roi"] >= 0.05 and (r["diff"] or 0) >= 0:
                out.append({"tone": "good", "text": f"{r['key']} ({label}) is paying: {r['n']} picks, "
                            f"{r['roi']:+.0%} per pick."})
    pos = [r for r in edges if r["key"] != "negative" and r["n"] >= MIN_ROWS_FOR_INSIGHT]
    if len(pos) >= 2 and pos[-1]["roi"] is not None and pos[0]["roi"] is not None:
        if pos[-1]["roi"] > pos[0]["roi"]:
            out.append({"tone": "good", "text": "Higher-edge picks are returning more than low-edge ones, "
                        "which is what you'd expect if the edge is real."})
        else:
            out.append({"tone": "warn", "text": "Higher-edge picks are not returning more than low-edge ones yet; "
                        "the edge number may be overstated. Try a higher --min-edge or run a backtest."})
    return out


def _prediction_rows(path: Path | None) -> tuple[list[dict], int]:
    """Settled predictions shaped like `_legs` rows, plus how many are still waiting for a result."""
    rows, pending = history.graded_predictions(path)
    out = []
    for r in rows:
        r["units"] = (history.leg_factor(r["result"], r["odds"] or 1.0) or 0.0) - 1.0
        r["expected"] = r["model_prob"]
        out.append(r)
    return out, pending


def _calibration_rows(rows: list[dict]) -> list[dict]:
    def band(r: dict) -> tuple[int, str]:
        b = min(int(r["model_prob"] * 10), 9)
        return b, f"{b * 10}-{b * 10 + 10}%"
    return _group([r for r in rows if r["model_prob"] is not None and r["result"] != VOID], band, by_order=True)


MODEL_REPORT_FILE = ".booker_cache/state/model_report.json"


def cached_model_report(path: Path | None = None) -> dict:
    """`model_report`, worked out once per change when hosted and shared by every visitor: grading reads the whole
    settled log, which only grows."""
    if path is not None or not db.hosted():
        return model_report(path)
    version = history.grading_version()
    try:
        kept = json.loads(store.read_fresh(MODEL_REPORT_FILE, 24 * 3600) or "{}")
    except ValueError:
        kept = {}
    if kept.get("version") == version:
        return kept["report"]
    out = model_report()
    try:
        store.write_text(MODEL_REPORT_FILE, json.dumps({"version": version, "report": out}))
    except Exception:  # noqa: BLE001 - saving it only spares the next visitor the work
        pass
    return out


def model_report(path: Path | None = None) -> dict:
    """Grade the model on every pick it rated (the prediction log), not just the ones you booked.

    Both sides of a market are in here (Over and Under), so the profit columns are only meaningful split by
    edge: if the edge is real, picks the model rated higher should return more.
    """
    rows, pending = _prediction_rows(path)
    trusted = [r for r in rows if not r["anomaly"]]
    flagged = [r for r in rows if r["anomaly"]]
    return {
        "settled": len(rows),
        "pending": pending,
        "overall": _row("All rated picks", trusted),
        "byMarket": _group(trusted, lambda r: market_family(r["market"])),
        "byEdge": _group(trusted, lambda r: _band(r["edge"], EDGE_BANDS, _edge_label), by_order=True),
        "calibration": _calibration_rows(trusted),
        # Did the edge cap set aside real winners? If these beat the model's own numbers, loosen it.
        "setAside": _row("Set aside as too good to trust", flagged) if flagged else None,
        "newsRisk": _news_risk_rows(rows, path),
    }


def _news_risk_rows(rows: list[dict], path: Path | None) -> list[dict]:
    """Settled picks that had AI research, split by Jev's news-risk flag. This is the test the flag has to
    pass before it may touch a pick: flagged picks should fall short of the model's numbers more often."""
    research = history.list_research(path)
    def label(r: dict) -> tuple[int, str] | None:
        x = research.get((r["event_id"], r["market_id"], r["outcome_id"], r["specifier"] or ""))
        if not x or x["flagged"] is None:
            return None
        return (0, "Flagged: news risk") if x["flagged"] else (1, "Not flagged")
    keyed = [(label(r), r) for r in rows]
    return _group([r for k, r in keyed if k], lambda r: label(r), by_order=True)


def report(path: Path | None = None) -> dict:
    legs = _legs(path)
    overall = _row("All picks", legs)
    markets = _group(legs, lambda l: market_family(l["market"]))
    leagues = _group(legs, lambda l: l["league"] or "Unknown")
    odds = _group(legs, lambda l: _band(l["odds"] or 1.0, ODDS_BANDS, _odds_label), by_order=True)
    edges = _group(legs, lambda l: (99, "not rated") if l["edge"] is None
                   else _band(l["edge"], EDGE_BANDS, _edge_label), by_order=True)
    calib_legs = [l for l in legs if l["model_prob"] is not None and l["result"] != VOID]
    calibration = _group(calib_legs, lambda l: (min(int(l["model_prob"] * 10), 9),
                                                f"{min(int(l['model_prob'] * 10), 9) * 10}-"
                                                f"{min(int(l['model_prob'] * 10), 9) * 10 + 10}%"), by_order=True)
    slip_kinds, slips = _slip_rows(path)
    return {
        "overall": overall,
        "slips": {"n": len(slips), "won": sum(1 for s in slips if s["status"] == WON),
                  "units": sum((s["payout_factor"] or 0.0) - 1.0 for s in slips), "byKind": slip_kinds},
        "byMarket": markets,
        "byLeague": leagues,
        "byOdds": odds,
        "byEdge": edges,
        "calibration": calibration,
        "timeline": _timeline(legs, slips),
        "insights": _insights(overall, markets, leagues, edges),
        "history": history.summary(path),
        "model": cached_model_report(path),
    }


# ------------------------------------------------------------------------------------------ CLI


def _print_rows(title: str, rows: list[dict]) -> None:
    if not rows:
        return
    w = min(32, max(len(r["key"]) for r in rows))
    print(f"\n{title}")
    print(f"  {'':<{w}}  {'picks':>5}  {'won':>5}  {'model':>5}  {'ROI':>6}")
    for r in rows:
        hit = f"{r['hitRate']:.0%}" if r["hitRate"] is not None else "-"
        exp = f"{r['expected']:.0%}" if r["expected"] is not None else "-"
        flag = " *" if r.get("significant") else ""
        print(f"  {r['key'][:w]:<{w}}  {r['n']:>5}  {hit:>5}  {exp:>5}  {r['roi']:>+6.0%}{flag}")


def _print_model(m: dict) -> None:
    print(f"Model graded on every rated pick: {m['settled']} settled, {m['pending']} waiting for a result")
    if not m["settled"]:
        print("  Picks are logged whenever you build a slip, tickets or a rollover; results arrive after the games.\n")
        return
    o = m["overall"]
    if o["n"]:
        print(f"  won {o['hitRate']:.0%} vs model {o['expected']:.0%}"
              f"{' (real gap)' if o['significant'] else ' (worth watching)' if o.get('watch') else ' (within normal luck)'}")
    _print_rows("  By model edge (higher bands should return more)", m["byEdge"])
    _print_rows("  Is the model honest?", m["calibration"])
    if m["setAside"]:
        a = m["setAside"]
        print(f"\n  Set aside as too good to trust: {a['n']} picks, won {a['hitRate']:.0%} vs model "
              f"{a['expected']:.0%}")
    print()


def main(argv: list[str] | None = None) -> int:
    import argparse

    p = argparse.ArgumentParser(prog="booker performance",
                                description="How your settled picks did vs what the model expected.")
    p.add_argument("--settle", action="store_true", help="Look up final scores for finished games first")
    p.add_argument("--json", action="store_true")
    args = p.parse_args(sys.argv[1:] if argv is None else argv)
    if args.settle:
        history.settle()
    r = report()
    if args.json:
        print(json.dumps(r, indent=2, default=str))
        return 0
    _print_model(r["model"])
    o = r["overall"]
    if not o["n"]:
        print("No settled picks on your slips yet. Book or track slips, then run "
              "`booker history --settle` after the games.")
        return 0
    print(f"{o['n']} settled picks: won {o['hitRate']:.0%} (model expected {o['expected']:.0%}), "
          f"{o['units']:+.2f} units at 1 unit per pick ({o['roi']:+.1%} per pick)")
    s = r["slips"]
    if s["n"]:
        print(f"{s['n']} settled slips: {s['won']} won, {s['units']:+.2f} units at 1 unit per slip")
    for i in r["insights"]:
        print(f"- {i['text']}")
    _print_rows("By market", r["byMarket"])
    _print_rows("By league", r["byLeague"][:15])
    _print_rows("By pick odds", r["byOdds"])
    _print_rows("By model edge", r["byEdge"])
    print("\n* = gap from the model is bigger than normal luck explains")
    return 0
