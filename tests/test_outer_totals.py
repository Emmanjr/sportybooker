import argparse
import unittest

from booker.selector import Candidate
from booker.service import OUTER_TOTALS_EXTRA_EDGE, filter_outer_totals, is_outer_total


def ou(eid: str, pick: str, line: str, edge: float) -> Candidate:
    return Candidate(
        event_id=eid, home="A", away="B", tournament="T", start_ms=10_000, market_id="18",
        market_name="Over/Under", specifier=f"total={line}", outcome_id="12", outcome_desc=f"{pick} {line}",
        odds=1.3, probability=0.75, edge=edge,
    )


def args(markets=None, min_edge=0.02):
    return argparse.Namespace(markets=markets, min_edge=min_edge)


class OuterTotalsTest(unittest.TestCase):
    def test_which_lines_are_outer(self):
        self.assertTrue(is_outer_total(ou("1", "Over", "1.5", 0)))
        self.assertTrue(is_outer_total(ou("1", "Over", "2", 0)))
        self.assertFalse(is_outer_total(ou("1", "Over", "2.5", 0)))
        self.assertFalse(is_outer_total(ou("1", "Under", "2.5", 0)))
        self.assertFalse(is_outer_total(ou("1", "Under", "3", 0)))
        self.assertTrue(is_outer_total(ou("1", "Under", "3.5", 0)))
        self.assertTrue(is_outer_total(ou("1", "Under", "5.5", 0)))

    def test_outer_lines_need_the_extra_edge(self):
        bar = 0.02 + OUTER_TOTALS_EXTRA_EDGE
        cands = [ou("a", "Under", "4.5", bar - 0.001), ou("b", "Under", "4.5", bar + 0.001),
                 ou("c", "Over", "2.5", 0.021)]
        logs = []
        kept = filter_outer_totals(cands, args(), "sr:sport:1", logs.append)
        self.assertEqual([c.event_id for c in kept], ["b", "c"])
        self.assertEqual(len(logs), 1)

    def test_off_when_markets_chosen_or_not_football(self):
        cands = [ou("a", "Under", "4.5", 0.021)]
        self.assertEqual(len(filter_outer_totals(cands, args(markets="ou"), "sr:sport:1", print)), 1)
        self.assertEqual(len(filter_outer_totals(cands, args(), "sr:sport:2", print)), 1)
        self.assertEqual(len(filter_outer_totals(cands, args(min_edge=None), "sr:sport:1", print)), 1)


if __name__ == "__main__":
    unittest.main()
