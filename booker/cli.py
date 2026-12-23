"""Command-line entry point: `python -m booker --leg 1.20 --parlay 10`.

All the slip logic lives in `booker.service`; this module only parses flags and prints.
"""

from __future__ import annotations

import argparse
import json
import sys

from .client import REGIONS, SportyBetClient, SportyBetError
from .selector import Candidate, total_odds
from .service import (  # noqa: F401  (re-exported: tests and booker.rollover import these from here)
    LEG_HEADROOM,
    MAX_AUTO_LEGS,
    STATS_FIRST_SPORTS,
    apply_odds_shortcuts,
    auto_legs,
    configure_pick_mode,
    stats_first_markets,
)
from . import service
from .service import day_window_ms as _day_window_ms  # noqa: F401
from .service import fmt_time as _fmt_time
from .service import parse_legs as _parse_legs  # noqa: F401
from .service import parse_time_range as _parse_time_range  # noqa: F401
from .service import pick_day as _pick_day  # noqa: F401
from .service import pick_to_dict as _pick_to_dict  # noqa: F401


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="booker",
        description="Pick SportyBet selections and generate a booking code. "
                    "Usual call: python -m booker --leg 1.20 --parlay 10. "
                    "Football defaults to the stats model (form + xG + head-to-head).",
        epilog="Subcommands: 'booker rollover' builds a daily ~3 odds rollover slip; "
               "'booker backtest' checks the model's accuracy on recent finished matches; "
               "'booker tickets' generates several different tickets at once; "
               "'booker check CODE' rates any booking code; 'booker performance' shows how your picks did; "
               "'booker motivated' builds Win/Draw + handicap slips from league-table motivation; "
               "'booker history' shows booked slips and settles them; 'booker web' opens the browser UI.",
        formatter_class=argparse.ArgumentDefaultsHelpFormatter,
    )
    p.add_argument("--sport", "-s", default="football", help="Sport name or id (e.g. football, basketball, tennis, 5)")
    p.add_argument("--region", "-r", default="ng", choices=REGIONS, help="SportyBet country site")
    p.add_argument("--leg", type=float, default=None, metavar="ODDS",
                   help="Odds you want on each pick, e.g. 1.20. Uses that price up to +20%% "
                        "unless you also pass --min-odds / --max-odds")
    p.add_argument("--parlay", type=float, default=None, metavar="ODDS",
                   help="Target combined odds for the slip, e.g. 10. Same as --total-odds. "
                        "Also picks a sensible --legs range if you omit it")
    p.add_argument("--min-odds", type=float, default=None, help="Lowest odds allowed for a single pick (default 1.20, or --leg)")
    p.add_argument("--max-odds", type=float, default=None, help="Highest odds allowed for a single pick (default 2.00, or --leg + 20%%)")
    p.add_argument("--total-odds", "-t", type=float, default=None,
                   help="Target combined odds for the whole slip (same as --parlay)")
    p.add_argument("--tolerance", type=float, default=0.10, help="Acceptable +/- fraction around --parlay / --total-odds")
    p.add_argument("--legs", "-l", default=None, help="Number of picks, exact ('5') or a range ('3-8'). "
                   "Omitted: derived from --parlay and --leg, otherwise 1-8")
    p.add_argument("--markets", "-m", default=None,
                   help="Comma list of markets (1x2, ou, dc, gg, dnb, winner, or numeric ids). Default depends on sport")
    p.add_argument("--league", "-L", default=None,
                   help="Comma list of leagues, by alias (laliga, epl, efl, ucl, uel, seriea, bundesliga, ligue1...) "
                        "or any text matched against '<country> <tournament>' (e.g. 'england premier', 'norway')")
    p.add_argument("--tier", default=None,
                   help="League bundle(s) to include: top, big5, europe (comma list; combines with --league)")
    p.add_argument("--exclude", "-X", default=None,
                   help="Comma list of text to reject in competition or team names; 'default' = "
                        "reserves, youth (u17-u23), women, amateur, serie d, MLS Next Pro. Football stats mode "
                        "applies 'default' automatically")
    p.add_argument("--min-book-prob", type=float, default=None,
                   help="Drop outcomes the bookmaker rates below this probability, e.g. 0.5. "
                        "Football stats mode defaults to 0.50")
    p.add_argument("--min-prob", type=float, default=None,
                   help="Drop picks whose blended win probability is below this. "
                        "Football stats mode defaults to 0.55")
    p.add_argument("--list-leagues", action="store_true",
                   help="Print the leagues with events in the selected time window and exit")
    p.add_argument("--include-srl", action="store_true",
                   help="Include Simulated Reality League (computer-simulated) fixtures, which are skipped by default")
    p.add_argument("--outcome", "-o", default=None,
                   help="Only keep outcomes whose label contains this text, e.g. 'Over 1.5', 'Home', 'Yes'")
    p.add_argument("--hours", type=float, default=48, help="Only events kicking off within this many hours (0 = no limit)")
    p.add_argument("--today", action="store_true", help="Only events kicking off today (local time); overrides --hours")
    p.add_argument("--tomorrow", action="store_true", help="Only events kicking off tomorrow (local time); overrides --hours")
    p.add_argument("--date", default=None, metavar="YYYY-MM-DD",
                   help="Only events kicking off on this local calendar day; overrides --hours")
    p.add_argument("--risk", default=None, metavar="LEVEL",
                   help="Risk appetite: extra_safe, safe, balanced, greed or gluttony. Fills in any odds "
                        "band, target and gates you don't set yourself (booker/risk.py)")
    p.add_argument("--date-to", default=None, metavar="YYYY-MM-DD",
                   help="With --date, take every day from --date up to this one (e.g. a full week)")
    p.add_argument("--time", default=None, metavar="HH:MM-HH:MM",
                   help="Only kick-offs at this time of day (local), e.g. 12:00-23:59 or just 18:00. "
                        "Applies to every day in the chosen window")
    p.add_argument("--prefer-early", action="store_true",
                   help="Fill the slip from the earliest kick-offs in the window (instead of the highest-edge combo). "
                        "Use with --time when you want the 1am slate in, not 8pm games that merely start after 1am")
    p.add_argument("--strategy", choices=("safest", "edge", "rollover", "random"), default=None,
                   help="safest = highest bookmaker probability; edge = best model edge; "
                        "rollover = highest blended win chance (best for parlays that land); "
                        "random = shuffle. Football defaults to rollover; other sports default to safest")
    p.add_argument("--seed", type=int, default=None, help="Seed for --strategy random")
    p.add_argument("--max-pages", type=int, default=15, help="Max event pages (100 events each) to scan")

    e = p.add_argument_group("edge model (team form + head-to-head from Sportradar stats)")
    e.add_argument("--edge", action="store_true", help="Rate picks with the stats model and show edge")
    e.add_argument("--min-edge", type=float, default=None,
                   help="Drop picks whose edge is below this (e.g. 0.02 = +2%%). Implies --edge. "
                        "Football stats mode defaults to +5%%, the published bar")
    e.add_argument("--model-weight", type=float, default=0.40,
                   help="Share of the stats model vs the bookmaker's own probability in the blend")
    e.add_argument("--form-games", type=int, default=10, help="Recent matches per team to feed the model")
    e.add_argument("--max-matches", type=int, default=120,
                   help="Max fixtures to pull stats for (soonest first); 0 = all matches in range")
    e.add_argument("--allow-unrated", action="store_true",
                   help="Keep picks the model couldn't rate (no stats / unsupported market) in the pool")
    e.add_argument("--no-cache", action="store_true", help="Don't cache stats responses in .booker_cache/")
    e.add_argument("--no-calibration", action="store_true",
                   help="Ignore the calibration saved by 'booker backtest --save'")
    p.add_argument("--book", action="store_true", help="Actually create the booking code (default is dry run)")
    p.add_argument("--force", action="store_true",
                   help="Book even if the slip's total odds missed --total-odds by more than --tolerance")
    p.add_argument("--json", action="store_true", help="Emit machine-readable JSON instead of a table")
    p.add_argument("--list-sports", action="store_true", help="Print the live sport list and exit")
    return p


def _print_slip(picks: list[Candidate], show_edge: bool) -> None:
    if not picks:
        print("No selections matched your criteria.")
        return
    w_fix = max(len(c.fixture) for c in picks)
    w_lg = min(28, max(len(c.league_label) for c in picks))
    w_mkt = max(len(c.market_label) for c in picks)
    w_out = max(len(c.outcome_desc) for c in picks)
    header = (f"{'#':>2}  {'Kick-off':<16} {'League':<{w_lg}}  {'Fixture':<{w_fix}}  {'Market':<{w_mkt}}  "
              f"{'Pick':<{w_out}}  {'Odds':>6}")
    if show_edge:
        header += f"  {'Form (H / A)':<15}  {'Book%':>6}  {'Model%':>6}  {'Edge':>7}"
    print(header)
    print("-" * len(header))
    for i, c in enumerate(picks, 1):
        line = (f"{i:>2}  {_fmt_time(c.start_ms):<16} {c.league_label[:w_lg]:<{w_lg}}  {c.fixture:<{w_fix}}  "
                f"{c.market_label:<{w_mkt}}  {c.outcome_desc:<{w_out}}  {c.odds:>6.2f}")
        if show_edge:
            form = f"{c.form_home or '-'} / {c.form_away or '-'}"
            edge = f"{c.edge * 100:+6.1f}%" if c.edge is not None else "    -  "
            line += f"  {form:<15}  {_pct(c.market_prob):>6}  {_pct(c.model_prob):>6}  {edge:>7}"
        print(line)
    print("-" * 20)
    summary = f"Legs: {len(picks)}   Total odds: {total_odds(picks):.2f}"
    rated = [c for c in picks if c.edge is not None]
    if show_edge and rated:
        summary += f"   Avg edge: {sum(c.edge for c in rated) / len(rated) * 100:+.1f}%"
        if len(rated) < len(picks):
            summary += f"   ({len(picks) - len(rated)} unrated)"
    print(summary)


def _pct(x: float | None) -> str:
    return f"{x * 100:5.1f}%" if x is not None else "   -  "


def _err(msg: str) -> None:
    print(msg, file=sys.stderr)


def main(argv: list[str] | None = None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    if argv and argv[0] in ("rollover", "ladder"):
        from .rollover import main as rollover_main

        return rollover_main(argv[1:])
    if argv and argv[0] == "check":
        from .checker import main as check_main

        return check_main(argv[1:])
    if argv and argv[0] in ("performance", "stats"):
        from .performance import main as performance_main

        return performance_main(argv[1:])
    if argv and argv[0] in ("tickets", "ticket"):
        from .tickets import main as tickets_main

        return tickets_main(argv[1:])
    if argv and argv[0] in ("learn", "rl"):
        from .rl import main as learn_main

        return learn_main(argv[1:])
    if argv and argv[0] == "backtest":
        from .backtest import main as backtest_main

        return backtest_main(argv[1:])
    if argv and argv[0] in ("motivated", "motivation"):
        from .motivated.cli import main as motivated_main

        return motivated_main(argv[1:])
    if argv and argv[0] == "history":
        from .history import main as history_main

        return history_main(argv[1:])
    if argv and argv[0] in ("web", "ui"):
        from .web import main as web_main

        return web_main(argv[1:])
    args = build_parser().parse_args(argv)
    client = SportyBetClient(region=args.region)

    try:
        if args.list_sports:
            for s in client.list_sports():
                print(f"{s.id:<22} {s.name:<28} {s.event_count:>5} events")
            return 0

        p = service.plan(args)

        if args.list_leagues:
            leagues = service.list_leagues(p, client)
            for lg in leagues:
                print(f"{lg['events']:>3}  {lg['country']} | {lg['tournament']}")
            _err(f"\n{sum(lg['events'] for lg in leagues)} events in {len(leagues)} leagues. "
                 f"Filter with --league \"<text>\" matched against '<country> <tournament>'.")
            return 0

        log = (lambda _m: None) if args.json else _err
        log(p.describe())
        res = service.build(p, client, log=log)
        picks = res.picks
        if not args.json:
            for n in res.notes:
                _err(f"Note: {n}")
            for w in res.warnings:
                _err(f"Warning: {w}")

        result = res.to_dict()

        if picks and args.book and res.off_target and not args.force:
            if not args.json:
                _print_slip(picks, show_edge=p.use_edge)
                print("\nNot booked: total odds missed the target. Re-run with --force to book it anyway.")
            else:
                result["error"] = "total odds outside tolerance; not booked (use --force)"
                print(json.dumps(result, indent=2))
            return 3

        if picks and args.book:
            from . import account

            why = account.booking_block(None)
            if why:
                _err(f"Not booked: {why}")
                return 4
            result["booking"] = service.book(client, [c.to_selection() for c in picks])
            from . import history

            history.record(result, kind="slip")

        if args.json:
            print(json.dumps(result, indent=2))
        else:
            _print_slip(picks, show_edge=p.use_edge)
            p_model, p_book = res.model_win_prob, res.book_win_prob
            if picks and p_model is not None:
                print(f"Parlay win chance: model {p_model:.0%} vs book {p_book:.0%}   "
                      f"Expected return: {p_model * res.total - 1:+.1%} per unit staked")
            if result["booking"]:
                b = result["booking"]
                print(f"\nBooking code: {b['shareCode']}")
                print(f"Load it here:  {b['shareUrl']}")
                if b["deadline"]:
                    print(f"Valid until:   {b['deadline']}")
                if b["unavailable"]:
                    print(f"Note: {b['unavailable']} selection(s) were rejected by SportyBet and left off the slip.")
            elif picks:
                print("\nDry run - re-run with --book to generate a SportyBet booking code.")
        return 0 if picks else 2

    except (SportyBetError, ValueError) as exc:
        _err(f"error: {exc}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
