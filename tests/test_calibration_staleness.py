import json
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path

from booker.edge import CALIBRATION_FILE, CALIBRATION_STALE_DAYS, calibration_staleness


class CalibrationStalenessTest(unittest.TestCase):
    def _dir(self, fitted: datetime | None) -> Path:
        d = Path(tempfile.mkdtemp())
        if fitted is not None:
            entry = {"a": 0.9, "b": 0.0, "matches": 100, "fitted": fitted.isoformat(timespec="seconds")}
            (d / CALIBRATION_FILE).write_text(json.dumps({"football": entry}), encoding="utf-8")
        return d

    def test_fresh_fit_is_quiet(self):
        now = datetime(2026, 12, 18, 12)
        self.assertIsNone(calibration_staleness(self._dir(now - timedelta(days=3)), "football", now))

    def test_old_fit_asks_for_a_refit(self):
        now = datetime(2026, 12, 18, 12)
        msg = calibration_staleness(self._dir(now - timedelta(days=CALIBRATION_STALE_DAYS + 5)), "football", now)
        self.assertIn("backtest --save", msg)
        self.assertIn(f"{CALIBRATION_STALE_DAYS + 5} days", msg)

    def test_missing_file_or_group(self):
        self.assertIsNone(calibration_staleness(self._dir(None), "football"))
        self.assertIsNone(calibration_staleness(self._dir(datetime(2020, 1, 1)), "two_way"))
        self.assertIsNone(calibration_staleness(None, "football"))


if __name__ == "__main__":
    unittest.main()
