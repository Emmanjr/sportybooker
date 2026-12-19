"""Generate several different tickets (slips) from one scan, each aiming at the same total odds.

By default no match appears on more than one ticket, so one bad result only sinks one ticket.
`max_uses` > 1 lets a match be reused (handy when the pool is small); reused matches are penalised
so tickets still differ, and an exact repeat of an earlier ticket is never produced.

`python -m booker tickets --count 5 --total-odds 3 [--max-uses 1] [--book]`
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import Counter
from typing import Callable

from .selector import Candidate, OddsSpec, build_slip

# How much each earlier use of a match lowers its score, in edge units (a 5% edge ~ 0.05).
REUSE_PENALTY = 0.25


def generate(
    pool: list[Candidate],
    spec: OddsSpec,
    count: int,
    max_uses: int = 1,
    score_fn: Callable[[Candidate], float] | None = None,
) -> list[list[Candidate]]:
    """Up to `count` tickets from a one-pick-per-match pool (as `one_per_event` returns it).

    Each ticket is built the same way a single slip is (`build_slip`), from the matches that are still
    allowed on another ticket. Generation stops early when what's left can't reach the target odds or
    would only repeat a ticket; the caller reports the shortfall.
    """
    if count < 1:
        raise ValueError("count must be at least 1")
    if max_uses < 1:
        raise ValueError("max_uses must be at least 1")
    base = score_fn or (lambda c: c.score)
    uses: Counter[str] = Counter()
    seen: set[frozenset[str]] = set()
    tickets: list[list[Candidate]] = []

    for _ in range(count):
        available = [c for c in pool if uses[c.event_id] < max_uses]
        if not available:
            break
        picks = build_slip(available, spec, score_fn=lambda c: base(c) - REUSE_PENALTY * uses[c.event_id])
        key = frozenset(c.event_id for c in picks)
        if len(picks) < spec.min_legs or key in seen:
            break
        # Like a single slip, the first ticket is shown even if it misses the target (with a warning). Later
        # tickets that miss mean the leftovers can't reach it, so stop instead of padding the set with junk.
        if tickets and off_target(picks, spec):
            break
        seen.add(key)
        tickets.append(picks)
        uses.update(c.event_id for c in picks)
    return tickets


def off_target(picks: list[Candidate], spec: OddsSpec) -> bool:
    if not picks or spec.total_odds is None:
        return False
    total = 1.0
    for c in picks:
        total *= c.odds
    return abs(total / spec.total_odds - 1) > spec.tolerance


# ------------------------------------------------------------------------------------------ CLI


def build_parser() -> argparse.ArgumentParser:
    from .cli import build_parser as slip_parser

    p = slip_parser()
    p.prog = "booker tickets"
    p.description = ("Generate several different tickets from one scan, each near the same total odds, "
                     "and optionally book every one. Takes all the normal slip flags.")
    p.epilog = None
    g = p.add_argument_group("tickets")
    g.add_argument("--count", "-n", type=int, default=3, help="How many tickets to generate (max 20)")
    g.add_argument("--max-uses", type=int, default=1,
                   help="How many tickets one match may appear on (1 = every ticket uses different matches)")
    return p


def main(argv: list[str] | None = None) -> int:
    from . import history, service
    from .cli import _err, _print_slip
    from .client import SportyBetClient, SportyBetError

    args = build_parser().parse_args(sys.argv[1:] if argv is None else argv)
    if not 1 <= args.count <= 20:
        _err("error: --count must be between 1 and 20")
        return 2
    client = SportyBetClient(region=args.region)
    log = (lambda _m: None) if args.json else _err
    try:
        p = service.plan(args)
        log(p.describe())
        res = service.build_tickets(p, client, count=args.count, max_uses=args.max_uses, log=log)
        if not args.json:
            for n in res["notes"]:
                _err(f"Note: {n}")
            for w in res["warnings"]:
                _err(f"Warning: {w}")
        if not res["tickets"]:
            if args.json:
                print(json.dumps(res, indent=2))
            else:
                print("No tickets could be built. Widen the time window, odds range or leagues.")
            return 1

        if args.book:
            from . import account

            why = account.booking_block(None, require_stake=False)
            if why:
                _err(f"Not booked: {why}")
                args.book = False
        for t, picks in zip(res["tickets"], res["_picks"]):
            if args.book and (not t["offTarget"] or args.force):
                t["booking"] = service.book(client, [c.to_selection() for c in picks])
                if t["booking"].get("shareCode"):
                    t["historyId"] = history.record(t, kind="ticket")
            if not args.json:
                print(f"\n=== Ticket {t['number']} of {len(res['tickets'])} ===")
                _print_slip(picks, show_edge=p.use_edge)
                b = t.get("booking")
                if b and b.get("shareCode"):
                    print(f"Booking code: {b['shareCode']}   {b['shareUrl']}")
                elif args.book and t["offTarget"]:
                    print("Not booked: total odds missed the target (use --force).")
        res.pop("_picks")
        if args.json:
            print(json.dumps(res, indent=2, default=str))
        elif not args.book:
            print("\nDry run - re-run with --book to get a booking code for every ticket.")
        return 0
    except (SportyBetError, ValueError) as exc:
        _err(f"error: {exc}")
        return 2
