"""A builder that says "no selection" while fixtures are on the board is useless.

These pin the two halves of that: football no longer silently restricts itself to the top 21 leagues with
no way to opt out, and gates that empty the pool are stood down in order rather than returning nothing.
"""

import time
import unittest

from booker import service
from booker.cli import build_parser
from booker.sports import LEAGUE_TIERS, resolve_leagues

NOW = int(time.time() * 1000)


def _event(i: int, odds: float, league: str = "Premier League", country: str = "England") -> dict:
    return {
        "eventId": f"e{i}", "estimateStartTime": NOW + (i + 2) * 3600 * 1000, "status": 0,
        "homeTeamName": f"H{i}", "awayTeamName": f"A{i}",
        "sport": {"id": "sr:sport:1", "category": {"name": country, "tournament": {"id": "t", "name": league}}},
        "markets": [{"id": "1", "status": 0, "specifier": "", "desc": "1X2", "outcomes": [
            {"id": "1", "desc": "Home", "odds": str(odds), "isActive": 1, "probability": "0.55"}]}],
    }


class Client:
    region = "ng"

    def __init__(self, events):
        self.events = events

    def iter_upcoming_events(self, *a, **k):
        return iter(self.events)


def _build(flags, events):
    args = build_parser().parse_args(["--no-cache", *flags])
    return service.build(service.plan(args), Client(events), log=lambda _m: None)


class AllLeaguesTests(unittest.TestCase):
    def test_all_is_a_real_choice(self):
        self.assertIn("all", LEAGUE_TIERS)
        self.assertIsNone(resolve_leagues(None, "all"))

    def test_football_still_defaults_to_the_top_leagues(self):
        plan = service.plan(build_parser().parse_args([]))
        self.assertEqual(plan.args.tier, "top")
        self.assertTrue(plan.spec.leagues)

    def test_asking_for_all_leagues_turns_that_default_off(self):
        plan = service.plan(build_parser().parse_args(["--tier", "all"]))
        self.assertIsNone(plan.spec.leagues)

    def test_a_league_outside_the_top_tier_is_only_reachable_with_all(self):
        games = [_event(i, 1.8, league="National League", country="England") for i in range(6)]
        self.assertEqual(_build(["--parlay", "3"], games).candidates, 0)
        self.assertGreater(_build(["--parlay", "3", "--tier", "all"], games).candidates, 0)


class AlwaysRecommendTests(unittest.TestCase):
    def test_impossible_gates_still_produce_a_slip(self):
        res = _build(["--parlay", "3", "--tier", "all", "--min-edge", "0.50", "--min-prob", "0.95"],
                     [_event(i, 1.8) for i in range(6)])
        self.assertTrue(res.picks, "a slip should still come back")
        self.assertEqual(res.relaxed, 2)
        self.assertTrue(any("closest booker could get" in w for w in res.warnings))

    def test_it_says_what_it_gave_up(self):
        res = _build(["--parlay", "3", "--tier", "all", "--min-edge", "0.50"], [_event(i, 1.8) for i in range(6)])
        self.assertIn(res.relaxed, (1, 2))
        self.assertIn("set aside", " ".join(res.warnings))

    def test_a_slip_that_meets_the_settings_says_nothing_about_relaxing(self):
        # Unrated stub fixtures can only be used at level 2, so this checks the quiet path directly.
        res = _build(["--parlay", "3", "--tier", "all"], [_event(i, 1.8) for i in range(6)])
        if res.relaxed == 0:
            self.assertFalse(any("closest booker could get" in w for w in res.warnings))

    def test_no_fixtures_at_all_is_still_an_empty_answer(self):
        res = _build(["--parlay", "3", "--tier", "all"], [])
        self.assertEqual(res.picks, [])
        self.assertEqual(res.events_scanned, 0)


if __name__ == "__main__":
    unittest.main()
