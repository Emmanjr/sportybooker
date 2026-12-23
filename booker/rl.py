"""Fitting the learned layer, judging it, and deciding whether it is allowed to touch a published pick.

Two things are learned from booker's graded log, and they are judged the same way: refit along the
history, and score each one only on windows it could not have seen. Whatever fails that walk does not
run, however good it looked on the weeks it was fitted on.

As of the first fit, December 2026, on 3,039 settled picks:

  the network   123 picks matched against the rules, -0.031 units each against the rules' -0.201.
                It earns that almost entirely by avoiding disasters: in the two windows where the
                published rules returned -0.955 and -0.855, it returned -0.000 and -0.030.
  the policy    makes things worse. -0.239 before, -0.31 to -0.36 after, at every fold count tried.
                The cells that lost last month are not the cells that lose next month.
  the goals net nothing. 0 of 5 windows beaten, 1.26899 against booker's own 1.26703. A single
                75/25 split said it won; walking the history said it did not, and the walk is right.
                On these features there is no correction left to learn: the hand-written form
                estimate already has what they contain. The next gain is in better features, not a
                bigger model.

So the network is wired in and the policy is not. The policy's code stays because the measurement is
worth repeating as the log grows, and because a thing that was tested and failed is worth more on the
record than a thing that was never tried.
"""

from __future__ import annotations

import json
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

from . import features as F
from . import goals, harvest, history, learn, nn, store

STATE_FILE = "rl.json"
Log = Callable[[str], None]


def _noop(_msg: str) -> None:
    pass


@dataclass
class Fit:
    """Everything one refit produced, and the verdict on each part of it."""
    rows: int
    net: nn.Net | None
    net_report: nn.TrainReport | None
    net_walk: dict[str, Any]
    policy: learn.Policy | None
    policy_walk: dict[str, Any]
    fitted_ms: int
    matches: int = 0
    goals_report: "goals.GoalsReport | None" = None
    goals_walk: dict[str, Any] = field(default_factory=dict)

    @property
    def goals_helps(self) -> bool:
        return bool(self.goals_walk.get("helps"))

    @property
    def net_helps(self) -> bool:
        # Walking forward well is not enough on its own: a net that ignores its inputs can beat a weak
        # rule simply by being a short-odds filter, which is not a model and must not read as one.
        if self.net is None or not self.net_walk.get("helps"):
            return False
        return not nn.collapse_report(self.net).get("collapsed", True)

    @property
    def policy_helps(self) -> bool:
        return bool(self.policy is not None and self.policy_walk.get("helps"))

    def to_dict(self) -> dict[str, Any]:
        return {
            "fittedMs": self.fitted_ms, "rows": self.rows,
            "net": {"report": self.net_report.to_dict() if self.net_report else None,
                    "walk": self.net_walk, "helps": self.net_helps,
                    # Published so the Model Lab can say "this one stopped reading its inputs", which is
                    # a different and worse thing than "this one did not help".
                    "shape": nn.collapse_report(self.net) if self.net is not None else None},
            "policy": {"walk": self.policy_walk, "helps": self.policy_helps,
                       "cells": self.policy.to_dict()["cells"] if self.policy else []},
            "goals": {"matches": self.matches, "walk": self.goals_walk, "helps": self.goals_helps,
                      "report": self.goals_report.to_dict() if self.goals_report else None},
        }


def settled_rows(path: Path | None = None) -> list[dict[str, Any]]:
    """Every pick the scanner ever rated that has since settled, published or held back.

    The held-back ones matter most: they are what booker refused, graded anyway, and they are the only
    reason any of this can be judged without having published a single pick to find out."""
    return [r for r in history.list_predictions(settled_only=True, path=path)
            if F.units(r.get("result"), float(r.get("odds") or 1.01)) is not None]


def fit_all(rows: list[dict[str, Any]] | None = None, cache_dir: Path | None = None,
            log: Log = _noop, now_ms: int | None = None) -> Fit:
    """Fit both, walk both forward, and write down what each is worth."""
    rows = settled_rows() if rows is None else rows
    now = now_ms if now_ms is not None else int(time.time() * 1000)
    log(f"{len(rows)} settled picks in the log")

    log("fitting the network")
    net, report = nn.train_net(rows, log=log)
    log("walking the network forward")
    net_walk = nn.walk_forward(rows, log=log) if net is not None else {"folds": 0, "picks": 0}

    # The harvested matches are read whether or not this fit is being saved: they are data, not output,
    # and a dry run should be judged on the same pile as a real one.
    from .service import CACHE_DIR as _CACHE
    match_rows = harvest.load(cache_dir or _CACHE)
    goals_report = None
    goals_walk: dict[str, Any] = {"folds": 0, "matches": 0,
                                  "note": "no harvested matches yet; run booker learn --harvest"}
    if match_rows:
        log(f"{len(match_rows)} harvested matches")
        log("fitting the goals model")
        gnet, goals_report = goals.train(match_rows, log=log)
        log("walking the goals model forward")
        goals_walk = goals.walk_forward(match_rows, log=log)
        if cache_dir is not None and gnet is not None and goals_report is not None:
            goals.save(cache_dir, gnet, goals_report, now_ms=now)

    log("fitting the policy")
    policy = learn.fit(rows, now_ms=now)
    log("walking the policy forward")
    policy_walk = learn.walk_forward(rows)

    fit = Fit(rows=len(rows), net=net, net_report=report, net_walk=net_walk,
              policy=policy, policy_walk=policy_walk, fitted_ms=now,
              matches=len(match_rows), goals_report=goals_report, goals_walk=goals_walk)

    log(f"network: {'helps' if fit.net_helps else 'does not help'} "
        f"({net_walk.get('unitsNet', 0):+.3f} against {net_walk.get('unitsRules', 0):+.3f} "
        f"over {net_walk.get('picks', 0)} picks)")
    log(f"goals: {'helps' if fit.goals_helps else 'does not help'} "
        f"({goals_walk.get('deviance', 0):.5f} against booker's {goals_walk.get('devianceForm', 0):.5f} "
        f"over {goals_walk.get('matches', 0)} matches)")
    log(f"policy: {'helps' if fit.policy_helps else 'does not help'} "
        f"({policy_walk.get('unitsAfter', 0):+.3f} against {policy_walk.get('unitsBefore', 0):+.3f} "
        f"over {policy_walk.get('published', 0)} picks)")

    if cache_dir is not None:
        if net is not None and report is not None:
            nn.save(cache_dir, net, report, now_ms=now)
        learn.save(cache_dir, policy)
        store.write_text(cache_dir / STATE_FILE, json.dumps(fit.to_dict(), indent=1))
    return fit


def harvest_matches(days: int = 120, teams: int = 600, log: Log = _noop) -> int:
    """Pull finished matches and add them to the harvested pile. Returns how many are in it afterwards.

    This is where the data actually is. booker has logged a pick on 158 matches; the stats API has
    thousands of finished ones, and every model below learns from a match rather than from a pick."""
    import time as _time

    from .backtest import collect_histories, discover_teams, finished_matches
    from .client import SportyBetClient
    from .selector import OddsSpec
    from .service import CACHE_DIR
    from .sports import resolve_sport
    from .stats import MatchResult, StatsClient

    from .ratings import RatingsBook, season_for
    from .stats import TeamStats

    sport_id = resolve_sport("football")
    stats = StatsClient(cache_dir=CACHE_DIR)
    # The same exclusions the live scanner uses. Without them the pile fills with youth, reserve and
    # amateur football, which scores differently from the fixtures booker actually prices: the harvest
    # averaged 3.12 goals a match against a scanner that never sees any of it.
    from .sports import resolve_excludes

    uids = discover_teams(SportyBetClient(region="ng"), sport_id,
                          OddsSpec(hours_ahead=None, leagues=None, excludes=resolve_excludes("default")), teams)
    log(f"{len(uids)} teams")
    histories = collect_histories(stats, uids, depth=30)
    now = int(_time.time())
    matches = finished_matches(histories, now - days * 86400, now)
    log(f"{len(matches)} finished matches in the last {days} days")

    # Opponent-adjusted ratings, fitted per league season on results before each match's own day. These
    # are the features that tell three goals against the bottom club from three against the champions.
    book = RatingsBook(stats)
    seasons = set()
    for m in matches:
        h = tuple(x for x in histories.get(m.home_uid, []) if x.uts < m.uts)[:10]
        a = tuple(x for x in histories.get(m.away_uid, []) if x.uts < m.uts)[:10]
        seasons.add(season_for(TeamStats(m.home_uid, h, ()), TeamStats(m.away_uid, a, ())))
    seasons.discard(None)
    log(f"fitting {len(seasons)} league seasons")
    book.prefetch(seasons)

    # Head-to-head, built out of the histories already in hand. Without this the h2h_goals and h2h_n
    # columns were zero for every row, so two of the twenty-two features carried nothing at all.
    def h2h_lookup(home_uid: int, away_uid: int) -> list[MatchResult]:
        seen = histories.get(home_uid) or ()
        return [m for m in seen
                if {m.home_uid, m.away_uid} == {home_uid, away_uid}]

    fresh = harvest.harvest(matches, histories, h2h_lookup=h2h_lookup, book=book, log=log)
    merged = harvest.merge(harvest.load(CACHE_DIR), fresh)
    harvest.save(CACHE_DIR, merged)
    return len(merged)


def load_state(cache_dir: Path | None) -> dict[str, Any] | None:
    if cache_dir is None:
        return None
    try:
        return json.loads(store.read_text(cache_dir / STATE_FILE))
    except (ValueError, OSError):
        return None


@dataclass(frozen=True)
class Advice:
    """What the learned layer makes of one candidate, and whether anyone is listening."""
    score: float | None            # the network's score, higher is more worth taking
    shift: float | None            # how far it moved the market price, in probability
    trust: float                   # the policy's multiplier on the claimed edge
    would_hold: bool               # whether the learned layer would keep this one back

    @property
    def known(self) -> bool:
        return self.score is not None


class Advisor:
    """Reads the saved fit once and answers for each candidate in a scan.

    Shadow by default. `live` is what decides whether any of this changes a published pick, and nothing
    sets it true unless the walk-forward said the part being switched on actually helped."""

    def __init__(self, cache_dir: Path | None, live_net: bool = False, live_policy: bool = False):
        self.net, self._net_meta = nn.load(cache_dir)
        self.policy = learn.load(cache_dir)
        state = load_state(cache_dir) or {}
        # Even when asked to go live, a half that failed its walk stays in shadow.
        collapsed = self.net is not None and nn.collapse_report(self.net).get("collapsed", True)
        self.live_net = bool(live_net and self.net is not None and not collapsed
                             and (state.get("net") or {}).get("helps"))
        self.live_policy = bool(live_policy and self.policy is not None
                                and (state.get("policy") or {}).get("helps"))
        self.threshold = float(((state.get("net") or {}).get("report") or {}).get("threshold", 0.5))

    def advise(self, c: Any) -> Advice:
        shot = F.Shot.from_candidate(c)
        score = shift = None
        if self.net is not None and shot is not None:
            anchor = nn._logit_p(shot.book_prob)
            x = F.vector(shot)
            score = self.net.predict(x, anchor)
            shift = score - shot.book_prob
        trust = 1.0
        if self.policy is not None:
            trust = self.policy.trust(
                learn.cell_for(getattr(c, "market_id", None), getattr(c, "market_name", None),
                               getattr(c, "edge", None)))
        return Advice(score=score, shift=shift, trust=trust,
                      would_hold=score is not None and score < self.threshold)

    def adjusted_edge(self, c: Any) -> float | None:
        """The edge the published rules should see, once whatever is live has had its say.

        Only ever smaller. Nothing here can raise an edge, publish a pick the rules refuse, or touch a
        stake, a limit or a break."""
        edge = getattr(c, "edge", None)
        if edge is None or edge <= 0:
            return edge
        a = self.advise(c)
        out = edge
        if self.live_policy:
            out = min(out, edge * a.trust)
        if self.live_net and a.would_hold:
            out = 0.0  # below every publish bar booker has, so the existing rules hold it back
        return out


# --------------------------------------------------------------------------- command line

def main(argv: list[str] | None = None) -> int:
    """`booker learn` - refit the learned layer on the graded log and print what it is worth."""
    import argparse

    from .service import CACHE_DIR

    ap = argparse.ArgumentParser(prog="booker learn",
                                 description="Fit booker's learned layer and judge it on weeks it has "
                                             "not seen. Saves nothing unless --save is given.")
    ap.add_argument("--save", action="store_true", help="write the fit so scans can use it")
    ap.add_argument("--harvest", action="store_true",
                    help="pull finished matches from the stats API first, and add them to the pile")
    ap.add_argument("--days", type=int, default=120, help="how far back to harvest")
    ap.add_argument("--teams", type=int, default=600, help="how many teams to pull histories for")
    ap.add_argument("--quiet", action="store_true")
    args = ap.parse_args(argv)

    log = (lambda _m: None) if args.quiet else (lambda m: print(m))

    if args.harvest:
        log("harvesting finished matches")
        added = harvest_matches(days=args.days, teams=args.teams, log=log)
        log(f"{added} matches in the pile")

    rows = settled_rows()
    if len(rows) < 200:
        print(f"only {len(rows)} settled picks so far; the learned layer needs a few hundred to say "
              f"anything honest. Nothing fitted.")
        return 1

    fit = fit_all(rows, cache_dir=CACHE_DIR if args.save else None, log=log)
    w, pw = fit.net_walk, fit.policy_walk
    print()
    print(f"  network  {w.get('picks', 0)} picks matched against the rules over {w.get('folds', 0)} windows")
    print(f"           {w.get('unitsNet', 0):+.3f} units each, against the rules' {w.get('unitsRules', 0):+.3f}")
    print(f"           worst window: {w.get('worstNet', 0):+.3f}, against the rules' {w.get('worstRules', 0):+.3f}")
    print(f"           verdict: {'helps' if fit.net_helps else 'does not help, so it stays in shadow'}")
    print()
    gw = fit.goals_walk
    print(f"  goals    {gw.get('matches', 0)} matches over {gw.get('folds', 0)} windows, "
          f"{gw.get('windowsWon', 0)} of them better than booker's own estimate")
    print(f"           deviance {gw.get('deviance', 0):.5f}, against booker's {gw.get('devianceForm', 0):.5f}")
    print(f"           verdict: {'helps' if fit.goals_helps else 'does not help, so it stays in shadow'}")
    print()
    print(f"  policy   {pw.get('published', 0)} published picks over {pw.get('folds', 0)} windows")
    print(f"           {pw.get('unitsAfter', 0):+.3f} units each after it, against {pw.get('unitsBefore', 0):+.3f} before")
    print(f"           verdict: {'helps' if fit.policy_helps else 'does not help, so it stays in shadow'}")
    if args.save:
        print()
        print("saved. Scans read it, and change nothing unless BOOKER_LEARNED is set and the walk agreed.")
    return 0
