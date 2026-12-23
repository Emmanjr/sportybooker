"""Price Win/Draw (1X/X2) and handicap picks with the shared Poisson goal model, shifted by league-table
motivation, and blend with the bookmaker's de-vigged probability.

Edge is the same as in booker.edge: blended_prob * odds - 1, the expected profit per unit staked at the
price actually offered. SportyBet's 7-9% margin on these markets is a real cost, so it counts against
the pick; a positive edge needs the model to disagree with the bookmaker by more than that margin.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, replace
from pathlib import Path

from ..edge import FOOTBALL_SPORTS, GoalModel, _clamp, fit_goal_model, market_probability  # noqa: F401
from ..edge import EdgeConfig as _BaseConfig
from ..selector import Candidate
from .. import store
from ..stats import StatsClient, sr_numeric_id
from .markets import parse_asian_handicap, parse_euro_handicap
from .motivation import (
    LeagueTable,
    TeamMotivation,
    evaluate_team_motivation,
    parse_season_tables,
    select_table_for_fixture,
)

CALIBRATION_FILE = "motivated_calibration.json"


@dataclass(frozen=True)
class EdgeConfig(_BaseConfig):
    """booker's model config with this mode's defaults: a bit more model weight, motivation on."""

    model_weight: float = 0.45
    # Off until it is backtested. motivated/backtest.py never passes mot_home, mot_away or ratings_xg
    # into fit_goal_model, so it measures the unmotivated form model and says nothing about this number,
    # which moved expected goals by up to 12% in both directions on the strength of a hand-tuned
    # heuristic. `--motivation-boost` still turns it on deliberately.
    motivation_boost: float = 0.0


def load_calibration(cache_dir: Path | None, group: str = "football") -> tuple[float, float] | None:
    if cache_dir is None:
        return None
    # Through the store, not the filesystem: hosted, this lives in Postgres and `exists()` is always false.
    try:
        data = json.loads(store.read_text(cache_dir / CALIBRATION_FILE))
        entry = data.get(group)
        return (float(entry["a"]), float(entry["b"])) if entry else None
    except (ValueError, KeyError, TypeError, OSError):
        return None


def outcome_prob(c: Candidate, model: GoalModel) -> float | None:
    """Price Double Chance (1X/X2), European 3-Way Handicap, and Asian Handicap outcomes."""
    if c.market_id == "10":
        return model.double_chance(c.side)
    if c.market_id == "14":
        pair = parse_euro_handicap(c.specifier, c.outcome_desc)
        if pair is None:
            return None
        return model.euro_handicap(c.side, pair[0], pair[1])
    if c.market_id == "16":
        team_hcp = parse_asian_handicap(c.side, c.specifier, c.outcome_desc)
        if team_hcp is None:
            return None
        return model.asian_handicap(c.side, team_hcp)
    return None


def rate_candidates(
    cands: list[Candidate],
    stats: StatsClient,
    cfg: EdgeConfig,
    max_matches: int | None = 100,
) -> tuple[list[Candidate], dict[str, int]]:
    """Attach form, league table motivation, model probability, and edge to each candidate."""
    cfg.validate()
    by_event: dict[str, list[Candidate]] = {}
    for c in cands:
        by_event.setdefault(c.event_id, []).append(c)

    events = sorted(by_event.values(), key=lambda g: g[0].start_ms)
    if max_matches is not None:
        events = events[:max_matches]

    fixtures: dict[str, tuple[int, int]] = {}
    for group in events:
        h, a = sr_numeric_id(group[0].home_id), sr_numeric_id(group[0].away_id)
        if h and a:
            fixtures[group[0].event_id] = (h, a)

    fetched_stats = stats.fixtures_stats(list(fixtures.values()), n=cfg.form_games)

    # Resolve season_id for each event so we can batch-fetch league tables
    event_seasons: dict[str, int] = {}
    for group in events:
        eid = group[0].event_id
        pair = fixtures.get(eid)
        h_stats, a_stats = fetched_stats.get(pair, (None, None)) if pair else (None, None)
        sid = stats.resolve_season_id(group[0].tournament_id, h_stats, a_stats)
        if sid:
            event_seasons[eid] = sid

    raw_tables_by_season = stats.fetch_season_tables_batch(list(event_seasons.values()))
    parsed_tables: dict[int, list[LeagueTable]] = {
        sid: parse_season_tables(sid, raw) for sid, raw in raw_tables_by_season.items()
    }

    summary = {
        "events": len(events),
        "rated": 0,
        "unrated": 0,
        "with_table": 0,
        "motivated_matches": 0,
    }
    out: list[Candidate] = []
    rated_events: set[str] = set()
    table_events: set[str] = set()
    motivated_events: set[str] = set()

    for group in events:
        eid = group[0].event_id
        pair = fixtures.get(eid)
        home_stats, away_stats = fetched_stats.get(pair, (None, None)) if pair else (None, None)

        mot_home: TeamMotivation | None = None
        mot_away: TeamMotivation | None = None
        table_name = ""
        sid = event_seasons.get(eid)
        if sid and pair and sid in parsed_tables:
            tbl = select_table_for_fixture(parsed_tables[sid], pair[0], pair[1])
            if tbl is not None:
                table_name = tbl.name
                mot_home = evaluate_team_motivation(tbl, pair[0], min_games=cfg.min_table_games)
                mot_away = evaluate_team_motivation(tbl, pair[1], min_games=cfg.min_table_games)
                if mot_home is not None or mot_away is not None:
                    table_events.add(eid)
                if (mot_home and mot_home.is_motivated) or (mot_away and mot_away.is_motivated):
                    motivated_events.add(eid)

        model: GoalModel | None = None
        if home_stats and away_stats:
            model = fit_goal_model(home_stats, away_stats, cfg, mot_home=mot_home, mot_away=mot_away)

        strength = 0.0
        if home_stats and away_stats:
            strength = min(len(home_stats.recent), len(away_stats.recent)) / cfg.form_games
        w = cfg.model_weight * _clamp(strength, 0.0, 1.0)

        for c in group:
            p_mkt = market_probability(c)
            p_model = outcome_prob(c, model) if model is not None else None
            if p_model is None:
                out.append(replace(
                    c,
                    market_prob=p_mkt,
                    form_home=home_stats.form_string if home_stats else "",
                    form_away=away_stats.form_string if away_stats else "",
                    mot_home=mot_home,
                    mot_away=mot_away,
                    table_name=table_name,
                ))
                continue

            p_model = cfg.calibrate(p_model)
            blended = w * p_model + (1 - w) * p_mkt
            # Expected profit at the offered odds (the bookmaker's margin is part of the price you pay).
            edge = blended * c.odds - 1.0
            out.append(replace(
                c,
                market_prob=p_mkt,
                model_prob=p_model,
                blended_prob=blended,
                edge=edge,
                form_home=home_stats.form_string if home_stats else "",
                form_away=away_stats.form_string if away_stats else "",
                mot_home=mot_home,
                mot_away=mot_away,
                table_name=table_name,
            ))
            rated_events.add(eid)

    summary["rated"] = len(rated_events)
    summary["unrated"] = len(events) - len(rated_events)
    summary["with_table"] = len(table_events)
    summary["motivated_matches"] = len(motivated_events)
    return out, summary
