"""Risk appetite, date ranges and the kick-off clock."""

import unittest
from datetime import date, datetime, time, timedelta

from booker import risk, service, web
from booker.cli import build_parser
from booker.selector import OddsSpec, event_in_window, in_clock


def _args(**kw):
    args = build_parser().parse_args([])
    for k, v in kw.items():
        setattr(args, k, v)
    return args


def _ms(d: date, hh: int, mm: int = 0) -> int:
    return int(datetime.combine(d, time(hh, mm)).astimezone().timestamp() * 1000)


class RiskTests(unittest.TestCase):
    def test_levels_run_from_safest_to_loosest(self):
        levels = [risk.LEVELS[k] for k in risk.ORDER]
        for a, b in zip(levels, levels[1:]):
            self.assertLess(a.parlay, b.parlay, f"{a.key} -> {b.key} target")
            self.assertLess(a.max_odds, b.max_odds, f"{a.key} -> {b.key} per-pick odds")
            self.assertGreater(a.min_prob, b.min_prob, f"{a.key} -> {b.key} win chance")
            self.assertGreater(a.min_edge, b.min_edge, f"{a.key} -> {b.key} edge bar")
            self.assertLessEqual(a.kelly_fraction, b.kelly_fraction)
            self.assertLessEqual(a.max_stake_pct, b.max_stake_pct)

    def test_old_three_level_names_still_resolve(self):
        self.assertEqual(risk.resolve("conservative").key, "safe")
        self.assertEqual(risk.resolve("aggressive").key, "greed")
        self.assertEqual(risk.resolve("Extra Safe").key, "extra_safe")
        self.assertEqual(risk.resolve("nonsense").key, "balanced")

    def test_fills_only_what_the_request_left_blank(self):
        args = _args(risk="extra_safe", max_odds=2.5)
        risk.apply(args, rated_sport=True)
        self.assertEqual(args.max_odds, 2.5)  # the user's own value wins
        self.assertEqual(args.min_odds, risk.LEVELS["extra_safe"].min_odds)
        self.assertEqual(args.min_edge, risk.LEVELS["extra_safe"].min_edge)

    def test_unrated_sports_get_no_model_gates(self):
        """Only football is rated; an edge bar elsewhere would empty the pool for no reason."""
        args = _args(risk="balanced")
        risk.apply(args, rated_sport=False)
        self.assertIsNone(args.min_edge)
        self.assertIsNone(args.min_prob)
        self.assertEqual(args.max_odds, risk.LEVELS["balanced"].max_odds)

    def test_plan_uses_the_level_for_every_sport(self):
        plan = service.plan(_args(sport="basketball", risk="greed"))
        self.assertEqual(plan.spec.total_odds, risk.LEVELS["greed"].parlay)
        self.assertEqual(plan.spec.max_odds, risk.LEVELS["greed"].max_odds)
        self.assertIsNone(plan.args.min_edge)


class WindowTests(unittest.TestCase):
    def test_date_range_spans_every_day(self):
        first, last, window = service.window_for(_args(date="2026-12-22", date_to="2026-12-28"))
        self.assertEqual((first, last), (date(2026, 12, 22), date(2026, 12, 28)))
        start, end = window
        self.assertEqual(round((end - start) / 86_400_000), 7)

    def test_backwards_range_is_treated_as_one_day(self):
        first, last, _ = service.window_for(_args(date="2026-12-28", date_to="2026-12-22"))
        self.assertEqual(first, last)

    def test_a_clock_no_longer_forces_today(self):
        """--time used to mean "today", which quietly contradicted --hours."""
        self.assertIsNone(service.pick_day(_args(time="18:00-22:00")))
        plan = service.plan(_args(time="18:00-22:00"))
        self.assertIsNone(plan.window)
        self.assertEqual(plan.spec.clock, (time(18, 0), time(22, 0)))

    def test_clock_applies_to_every_day_of_a_range(self):
        day = date.today() + timedelta(days=1)
        spec = OddsSpec(window_ms=(_ms(day, 0), _ms(day + timedelta(days=6), 23, 59)),
                        clock=(time(18, 0), time(22, 0)))
        now = _ms(date.today(), 1)
        evening = {"estimateStartTime": _ms(day + timedelta(days=3), 20), "status": 0}
        lunchtime = {"estimateStartTime": _ms(day + timedelta(days=3), 12), "status": 0}
        self.assertTrue(event_in_window(evening, spec, now))
        self.assertFalse(event_in_window(lunchtime, spec, now))

    def test_clock_over_midnight(self):
        late = _ms(date.today() + timedelta(days=1), 23, 30)
        early = _ms(date.today() + timedelta(days=1), 1, 0)
        noon = _ms(date.today() + timedelta(days=1), 12, 0)
        clock = (time(23, 0), time(2, 0))
        self.assertTrue(in_clock(late, clock))
        self.assertTrue(in_clock(early, clock))
        self.assertFalse(in_clock(noon, clock))


class MultiSportTests(unittest.TestCase):
    def test_sport_list_dedupes_and_keeps_order(self):
        p = web.TicketParams(count=3, sports=["football", "basketball", "football", " tennis "])
        self.assertEqual(p.sport_list(), ["football", "basketball", "tennis"])

    def test_sport_list_falls_back_to_the_single_sport(self):
        self.assertEqual(web.TicketParams(count=2, sport="tennis").sport_list(), ["tennis"])

    def test_slip_params_can_be_retargeted_at_one_sport(self):
        p = web.TicketParams(count=2, sport="football", sports=["football", "tennis"], risk="safe")
        one = p.slip_params("tennis")
        self.assertEqual(one.sport, "tennis")
        self.assertEqual(one.risk, "safe")
        self.assertFalse(hasattr(one, "sports"))


if __name__ == "__main__":
    unittest.main()


class BacktestPublishTests(unittest.TestCase):
    """A lab run is an experiment; the public proof only changes on purpose."""

    def test_web_runs_never_publish_by_default(self):
        self.assertFalse(web.BacktestParams().to_args().publish)
        self.assertFalse(web.BacktestParams(days=60, save=True).to_args().publish)

    def test_the_cli_still_publishes_unless_told_not_to(self):
        from booker import backtest

        self.assertTrue(backtest.build_parser().parse_args([]).publish)
        self.assertFalse(backtest.build_parser().parse_args(["--no-publish"]).publish)

    def test_publishing_is_admin_only(self):
        self.assertIn("/api/backtest/publish", web.ADMIN_ONLY)
