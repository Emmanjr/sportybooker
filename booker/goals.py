"""A learned expected-goals model: two Poisson rates per match, which every market is then derived from.

This is the layer worth giving capacity to. booker's existing model sets each side's expected goals from
recency-weighted form with three hand-chosen constants; this learns a correction to that from finished
matches. One match trains it once and improves every market at the same time, because 1X2, Over/Under,
Double Chance, Draw No Bet and BTTS all fall out of the same two numbers through the Dixon-Coles machinery
booker already has.

A correction, not a replacement, for the reason the first fit demonstrated: learned from scratch it
scored a Poisson deviance of 1.2714 against the form estimate's 1.2613, so it was worse than the thing
it was meant to improve. It multiplies that estimate now, so with no weights it IS booker's model, and
every weight it learns has to earn its place against it.

The loss is Poisson deviance, not squared error, because goals are counts: predicting 1.0 when the answer
is 3 should not cost the same as predicting 3.0 when the answer is 5. And it predicts log-rates, so a rate
can never come out negative however the fit goes.

Plain Python, like the rest, so nothing new ships to the serverless function.
"""

from __future__ import annotations

import json
import math
import random
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Sequence

from . import store
from .harvest import FEATURE_NAMES, Row

MODEL_FILE = "goals.json"
Matrix = list[list[float]]
Vector = list[float]

# Football's floor and ceiling. No fit should ever claim a side will score a tenth of a goal or six.
MIN_RATE, MAX_RATE = 0.15, 5.0
# The most the learned part may multiply or divide booker's own estimate by, as a log factor. About 1.6x
# either way: room to correct a bad estimate, not room to invent a different sport.
MAX_ADJUST = 0.5


@dataclass
class GoalsNet:
    """Features -> tanh hidden layer -> two log-rates, one per side."""
    w1: Matrix
    b1: Vector
    w2: Matrix          # 2 x hidden
    b2: Vector          # 2
    mean: Vector = field(default_factory=list)
    std: Vector = field(default_factory=list)
    feature_names: list[str] = field(default_factory=lambda: list(FEATURE_NAMES))

    @property
    def hidden(self) -> int:
        return len(self.w1)

    def _norm(self, x: Sequence[float]) -> Vector:
        return [(xi - m) / s for xi, m, s in zip(x, self.mean, self.std)] if self.mean else list(x)

    def forward(self, x: Sequence[float]) -> tuple[float, float, Vector, Vector]:
        """Each side's expected goals: booker's form estimate, multiplied by what the net has learned.

        The multiplier is exp(MAX_ADJUST * tanh(raw)), so it starts at exactly 1 and can never move the
        estimate by more than a set factor however the fit goes."""
        z = self._norm(x)
        h = [math.tanh(sum(wi * zi for wi, zi in zip(row, z)) + b) for row, b in zip(self.w1, self.b1)]
        base = form_rates(x)
        rates, slopes = [], []
        for side, (row, b) in enumerate(zip(self.w2, self.b2)):
            raw = sum(wi * hi_ for wi, hi_ in zip(row, h)) + b
            squash = math.tanh(raw)
            rate = base[side] * math.exp(MAX_ADJUST * squash)
            held = min(MAX_RATE, max(MIN_RATE, rate))
            rates.append(held)
            # d(rate)/d(raw), straight from the forward pass rather than inverted back out of the rate.
            # A rate sitting on a clamp cannot move, so its gradient is zero.
            slopes.append(0.0 if held != rate else rate * MAX_ADJUST * (1 - squash * squash))
        return rates[0], rates[1], h, z, slopes

    def rates(self, x: Sequence[float]) -> tuple[float, float]:
        lh, la, _, _, _ = self.forward(x)
        return lh, la

    def to_dict(self) -> dict[str, Any]:
        return {"w1": self.w1, "b1": self.b1, "w2": self.w2, "b2": self.b2,
                "mean": self.mean, "std": self.std, "features": self.feature_names}

    @classmethod
    def from_dict(cls, d: dict[str, Any]) -> "GoalsNet":
        return cls(w1=[[float(v) for v in r] for r in d["w1"]], b1=[float(v) for v in d["b1"]],
                   w2=[[float(v) for v in r] for r in d["w2"]], b2=[float(v) for v in d["b2"]],
                   mean=[float(v) for v in d.get("mean", [])], std=[float(v) for v in d.get("std", [])],
                   feature_names=list(d.get("features") or FEATURE_NAMES))

    @classmethod
    def new(cls, inputs: int, hidden: int, rng: random.Random, base: tuple[float, float]) -> "GoalsNet":
        lim = math.sqrt(6.0 / (inputs + hidden))
        return cls(
            w1=[[rng.uniform(-lim, lim) for _ in range(inputs)] for _ in range(hidden)],
            b1=[0.0] * hidden,
            # Output starts at zero, so the multiplier starts at exactly 1 and an untrained net is
            # booker's existing model. Every weight it learns is an improvement on that or it is dropped.
            w2=[[0.0] * hidden, [0.0] * hidden],
            b2=[0.0, 0.0],
        )


def poisson_deviance(rate: float, k: int) -> float:
    """How surprised a Poisson with this rate is by this many goals. Zero when it is exactly right."""
    rate = max(rate, 1e-6)
    return 2.0 * ((k * math.log(k / rate) - (k - rate)) if k > 0 else rate)


def _standardise(xs: list[Vector]) -> tuple[Vector, Vector]:
    n = max(1, len(xs))
    cols = len(xs[0]) if xs else 0
    mean = [sum(r[j] for r in xs) / n for j in range(cols)]
    std = []
    for j in range(cols):
        var = sum((r[j] - mean[j]) ** 2 for r in xs) / n
        std.append(math.sqrt(var) if var > 1e-12 else 1.0)
    return mean, std


@dataclass
class GoalsReport:
    matches: int
    trained: int
    validated: int
    epochs: int
    deviance: float            # the fit, on matches it never saw
    deviance_base: float       # predicting the league average every time
    deviance_form: float       # booker's current recency-weighted form estimate
    mae: float                 # goals out, per side
    mae_form: float
    beats_base: bool
    beats_form: bool
    from_uts: int | None
    to_uts: int | None

    def to_dict(self) -> dict[str, Any]:
        return self.__dict__.copy()


# What booker's own model does with the ratings: 0.7 of the way from the form estimate to the ratings
# estimate, in log space. EdgeConfig.ratings_weight, kept in step with it.
RATINGS_WEIGHT = 0.7


def form_rates(x: Sequence[float]) -> tuple[float, float]:
    """booker's existing estimate, which the learned net has to beat to be worth anything.

    Form first - a side's attack against the other's defence, with home advantage - and then blended
    towards the opponent-adjusted ratings when the fixture has them, exactly as booker's own model does.
    Comparing against the form half alone would be comparing against a straw man."""
    h_scored, h_conceded, a_scored, a_conceded = x[0], x[1], x[3], x[4]
    home = max(MIN_RATE, min(MAX_RATE, (h_scored + a_conceded) / 2 * 1.10))
    away = max(MIN_RATE, min(MAX_RATE, (a_scored + h_conceded) / 2 / 1.10))
    # Ratings only exist for a league fixture with enough season behind it; rat_known says whether.
    if len(x) > 17 and x[15] >= 0.5:
        rh, ra = x[16], x[17]
        if rh > 0 and ra > 0:
            # Linear, matching edge.fit_goal_model: a geometric mean of two rates sits below their
            # arithmetic mean whenever they disagree, which biases every total downward.
            w = RATINGS_WEIGHT
            home = (1 - w) * home + w * rh
            away = (1 - w) * away + w * ra
    return max(MIN_RATE, min(MAX_RATE, home)), max(MIN_RATE, min(MAX_RATE, away))


# A single match can pull a weight a long way when the rate is at one end and the score at the other.
# Capped, because one 6-0 should inform the fit, not rewrite it.
MAX_GRAD = 2.0


def train(rows: list[Row], hidden: int = 12, epochs: int = 300, lr: float = 0.002, l2: float = 1e-4,
          holdout: float = 0.25, seed: int = 11, log: Any = None) -> tuple[GoalsNet | None, GoalsReport | None]:
    """Fit on the older matches, score on the newer ones, keep the epoch that scored best."""
    rows = sorted(rows, key=lambda r: r.uts)
    if len(rows) < 300:
        return None, None
    cut = max(200, int(len(rows) * (1 - holdout)))
    tr, va = rows[:cut], rows[cut:]
    if len(va) < 60:
        return None, None

    xs = [r.x for r in tr]
    mean, std = _standardise(xs)
    league_base = (sum(r.home_goals for r in tr) / len(tr), sum(r.away_goals for r in tr) / len(tr))
    rng = random.Random(seed)
    net = GoalsNet.new(len(xs[0]), hidden, rng, league_base)
    net.mean, net.std = mean, std

    # The untrained net predicts the league average. Scoring it first means the fit can only be kept if
    # it actually beat doing nothing.
    best: tuple[float, GoalsNet] | None = (_deviance(net, va), GoalsNet.from_dict(json.loads(json.dumps(net.to_dict()))))
    best_epoch = 0
    order = list(range(len(tr)))
    for epoch in range(1, epochs + 1):
        rng.shuffle(order)
        for i in order:
            r = tr[i]
            lh, la, h, z, slopes = net.forward(r.x)
            # Poisson deviance has d(D)/d(rate) = 2(1 - k/rate), and forward() already handed back
            # d(rate)/d(raw), so the chain rule is just the two multiplied. Counting the rate a second
            # time here is what stopped this fit converging.
            d = []
            for rate, k, slope in ((lh, r.home_goals, slopes[0]), (la, r.away_goals, slopes[1])):
                d.append(_clip(2.0 * (1.0 - k / max(rate, 1e-9)) * slope))
            for o in (0, 1):
                for k in range(net.hidden):
                    net.w2[o][k] -= lr * (d[o] * h[k] + l2 * net.w2[o][k])
                net.b2[o] -= lr * d[o]
            for k in range(net.hidden):
                dh = (d[0] * net.w2[0][k] + d[1] * net.w2[1][k]) * (1 - h[k] * h[k])
                for j, zj in enumerate(z):
                    net.w1[k][j] -= lr * (dh * zj + l2 * net.w1[k][j])
                net.b1[k] -= lr * dh

        if epoch % 5 == 0 or epoch == epochs:
            score = _deviance(net, va)
            if best is None or score < best[0] - 1e-9:
                best = (score, GoalsNet.from_dict(json.loads(json.dumps(net.to_dict()))))
                best_epoch = epoch
            elif epoch - best_epoch >= 40:
                break

    if best is None:
        return None, None
    net = best[1]

    dev = _deviance(net, va)
    dev_base = sum(poisson_deviance(league_base[0], r.home_goals) + poisson_deviance(league_base[1], r.away_goals)
                   for r in va) / (2 * len(va))
    dev_form = sum(poisson_deviance(form_rates(r.x)[0], r.home_goals)
                   + poisson_deviance(form_rates(r.x)[1], r.away_goals) for r in va) / (2 * len(va))
    mae = sum(abs(net.rates(r.x)[0] - r.home_goals) + abs(net.rates(r.x)[1] - r.away_goals)
              for r in va) / (2 * len(va))
    mae_form = sum(abs(form_rates(r.x)[0] - r.home_goals) + abs(form_rates(r.x)[1] - r.away_goals)
                   for r in va) / (2 * len(va))

    report = GoalsReport(
        matches=len(rows), trained=len(tr), validated=len(va), epochs=best_epoch,
        deviance=dev, deviance_base=dev_base, deviance_form=dev_form, mae=mae, mae_form=mae_form,
        beats_base=dev < dev_base, beats_form=dev < dev_form,
        from_uts=va[0].uts, to_uts=va[-1].uts,
    )
    if log:
        log(f"goals: {len(va)} unseen matches, deviance {dev:.4f} "
            f"(league average {dev_base:.4f}, booker's form estimate {dev_form:.4f})")
    return net, report


def _clip(g: float) -> float:
    return max(-MAX_GRAD, min(MAX_GRAD, g))


def _deviance(net: GoalsNet, rows: list[Row]) -> float:
    if not rows:
        return float("inf")
    total = 0.0
    for r in rows:
        lh, la = net.rates(r.x)
        total += poisson_deviance(lh, r.home_goals) + poisson_deviance(la, r.away_goals)
    return total / (2 * len(rows))


def walk_forward(rows: list[Row], folds: int = 5, min_train: int = 1500, log: Any = None) -> dict[str, Any]:
    """Refit along the history and score each window against booker's own estimate on the same matches.

    One holdout picked the wrong winner for the publish policy this morning, so nothing here is believed
    on the strength of a single split."""
    rows = sorted(rows, key=lambda r: r.uts)
    if len(rows) < min_train + 300:
        return {"folds": 0, "matches": 0, "note": "not enough harvested matches to walk forward yet"}

    step = max(1, (len(rows) - min_train) // max(1, folds))
    dev_net = dev_form = 0.0
    n = done = 0
    wins = 0
    for start in range(min_train, len(rows), step):
        train_rows, test = rows[:start], rows[start:start + step]
        if len(test) < 100:
            break
        net, _ = train(train_rows)
        if net is None:
            continue
        d_net = _deviance(net, test)
        d_form = sum(poisson_deviance(form_rates(r.x)[0], r.home_goals)
                     + poisson_deviance(form_rates(r.x)[1], r.away_goals) for r in test) / (2 * len(test))
        dev_net += d_net * len(test)
        dev_form += d_form * len(test)
        n += len(test)
        wins += 1 if d_net < d_form else 0
        done += 1
        if log:
            log(f"  fold {done}: {len(test)} matches, learned {d_net:.5f} against booker's {d_form:.5f}")

    if not n:
        return {"folds": done, "matches": 0, "note": "no test windows were large enough"}
    net_per, form_per = dev_net / n, dev_form / n
    return {
        "folds": done, "matches": n, "windowsWon": wins,
        "deviance": net_per, "devianceForm": form_per, "gain": form_per - net_per,
        # Both: better on average, and better in most windows. One big window should not carry it.
        "helps": n >= 500 and net_per < form_per and wins > done / 2,
    }


def save(cache_dir: Path, net: GoalsNet, report: GoalsReport, now_ms: int | None = None) -> None:
    store.write_text(cache_dir / MODEL_FILE, json.dumps({
        "fittedMs": now_ms if now_ms is not None else int(time.time() * 1000),
        "net": net.to_dict(), "report": report.to_dict()}, indent=1))


def load(cache_dir: Path | None) -> tuple[GoalsNet | None, dict[str, Any] | None]:
    if cache_dir is None:
        return None, None
    try:
        d = json.loads(store.read_text(cache_dir / MODEL_FILE))
        net = GoalsNet.from_dict(d["net"])
    except (ValueError, KeyError, TypeError, OSError):
        return None, None
    if net.feature_names != list(FEATURE_NAMES):
        return None, None
    return net, d
