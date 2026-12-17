"""Motivation mode: Win/Draw (1X/X2) and handicap picks backed by league-table motivation.

`python -m booker motivated ...` (or the legacy `python -m motivated ...`). It reuses booker's client,
stats, selector and goal model, and adds:

- `motivation`  league standings -> each team's table motivation (title, Europe/promotion, relegation)
- `markets`     the Win/Draw + handicap market rules and handicap line parsing
- `model`       motivation-adjusted pricing of those markets
- `cli`, `rollover`, `backtest`  the commands
"""
