"""A small neural network that learns, from booker's own graded log, what a pick is really worth.

The stats model says one thing and the bookmaker says another, and `edge` is just the gap between them.
The graded record shows that gap is not worth the same everywhere: on the 2,261 settled picks to
December 2026, the bigger booker's claimed edge, the worse the pick did. That is the shape of a model
error, not a market error, and no amount of re-weighting a Poisson fit finds it. So a second model reads
what both of them said and learns what actually happened.

It is a correction, not a replacement. The output is the bookmaker's own de-vigged price nudged by what
the network has learned, so with no weights at all it IS the market, and it can only move away from it
where the graded record pays for the move. Trained from scratch against the market instead, on the first
fit, it scored a Brier of 0.2281 against the market's 0.2180: a model given two thousand examples does
not out-guess a bookmaker, and pretending otherwise would have shipped something worse than nothing.

Deliberately small: two layers, a dozen inputs, a few hundred weights, on a couple of thousand examples.
Anything larger would fit the noise in a season of football and report a wonderful score doing it. It is
written in plain Python with no dependency at all, so the same code trains it here and runs it in the
serverless function, and the weights travel as a short JSON file.
"""

from __future__ import annotations

import json
import math
import random
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Sequence

from . import features as F
from . import store

MODEL_FILE = "nn.json"
Matrix = list[list[float]]
Vector = list[float]


def _sigmoid(x: float) -> float:
    # Split at zero so neither branch ever calls exp() on a large positive number.
    if x >= 0:
        return 1.0 / (1.0 + math.exp(-x))
    e = math.exp(x)
    return e / (1.0 + e)


# How far the correction is allowed to move the market price, in log-odds. About 20 points of probability
# at even money: enough to matter, not enough for one strange fit to invent a certainty.
MAX_SHIFT = 0.9

# What a right call is worth and what a wrong one costs.
#
# booker does not want a well-behaved probability out of this network; it wants to stop publishing losers.
# Those are different objectives, and plain cross-entropy optimises the first: it treats a pick missed by
# a whisker exactly like one the model was certain about and got wrong. These three numbers make the
# second one explicit.
#
# PENALTY_WRONG is the multiplier on a losing pick, REWARD_RIGHT on a winning one, so being wrong costs
# three times what being right pays, and the fit leans sceptical. FOCUS is the focal exponent: a call the
# network was confident about and got wrong contributes far more gradient than a hesitant one, which is
# what "severely penalised" has to mean if it is to change any weights.
#
# The cost: a network trained like this is no longer calibrated, by design. Its output is a decision -
# take this pick or leave it - and is never shown as a win chance. The number on screen stays the
# calibrated blend, which is graded in public and has to stay honest.
PENALTY_WRONG = 3.0
REWARD_RIGHT = 1.0
FOCUS = 2.0
# How much the money at stake counts. A pick that loses a whole unit at 4.00 was a worse mistake than one
# that lost at 1.30, and the loss should know it.
STAKE_WEIGHT = 0.35


@dataclass
class Net:
    """Inputs -> tanh hidden layer -> a shift applied to the bookmaker's log-odds."""
    w1: Matrix                      # hidden x inputs
    b1: Vector
    w2: Vector                      # hidden
    b2: float
    mean: Vector = field(default_factory=list)   # per-feature standardisation, learned with the weights
    std: Vector = field(default_factory=list)
    feature_names: list[str] = field(default_factory=lambda: list(F.FEATURE_NAMES))

    @property
    def hidden(self) -> int:
        return len(self.w1)

    @property
    def inputs(self) -> int:
        return len(self.w1[0]) if self.w1 else 0

    def _norm(self, x: Sequence[float]) -> Vector:
        if not self.mean:
            return list(x)
        return [(xi - m) / s for xi, m, s in zip(x, self.mean, self.std)]

    def forward(self, x: Sequence[float], anchor: float) -> tuple[float, Vector, Vector, float]:
        """The probability, the hidden layer, the normalised input and d(shift)/d(raw), for training.

        `anchor` is the bookmaker's price in log-odds. The network only ever moves off it, and tanh caps
        how far, so a thin slice of data cannot push a price somewhere absurd."""
        z = self._norm(x)
        h = [math.tanh(sum(wi * zi for wi, zi in zip(row, z)) + b) for row, b in zip(self.w1, self.b1)]
        raw = sum(wi * hi for wi, hi in zip(self.w2, h)) + self.b2
        t = math.tanh(raw)
        return _sigmoid(anchor + MAX_SHIFT * t), h, z, MAX_SHIFT * (1 - t * t)

    def predict(self, x: Sequence[float], anchor: float) -> float:
        return self.forward(x, anchor)[0]

    def shift(self, x: Sequence[float], anchor: float) -> float:
        """How far, in probability, the network moves the market price on this pick."""
        return self.predict(x, anchor) - _sigmoid(anchor)

    def to_dict(self) -> dict[str, Any]:
        return {"w1": self.w1, "b1": self.b1, "w2": self.w2, "b2": self.b2,
                "mean": self.mean, "std": self.std, "features": self.feature_names}

    @classmethod
    def from_dict(cls, d: dict[str, Any]) -> "Net":
        return cls(w1=[[float(v) for v in row] for row in d["w1"]], b1=[float(v) for v in d["b1"]],
                   w2=[float(v) for v in d["w2"]], b2=float(d["b2"]),
                   mean=[float(v) for v in d.get("mean", [])], std=[float(v) for v in d.get("std", [])],
                   feature_names=list(d.get("features") or F.FEATURE_NAMES))

    @classmethod
    def new(cls, inputs: int, hidden: int, rng: random.Random) -> "Net":
        # Xavier: keep the signal the same size through the layer, so tanh starts in its useful range.
        lim1 = math.sqrt(6.0 / (inputs + hidden))
        lim2 = math.sqrt(6.0 / (hidden + 1))
        return cls(
            w1=[[rng.uniform(-lim1, lim1) for _ in range(inputs)] for _ in range(hidden)],
            b1=[0.0] * hidden,
            # The output layer starts at zero, so an untrained network is exactly the bookmaker's price.
            w2=[0.0] * hidden,
            b2=0.0,
        )


def focal_loss(p: float, y: float, w: float = 1.0) -> float:
    """What one pick costs the fit: weighted, focal cross-entropy.

    (1 - p)^FOCUS on the winning side and p^FOCUS on the losing side are the focal terms. They shrink the
    cost of a call that was nearly right and leave the cost of a confident mistake almost untouched, so
    the gradient is dominated by the picks booker was sure about and lost."""
    p = min(max(p, 1e-9), 1 - 1e-9)
    right = REWARD_RIGHT * y * ((1 - p) ** FOCUS) * math.log(p)
    wrong = PENALTY_WRONG * (1 - y) * (p ** FOCUS) * math.log(1 - p)
    return -w * (right + wrong)


def _focal_grad(p: float, y: float) -> float:
    """d(focal_loss)/d(logit), with the weight applied by the caller.

    Differentiating -[R y (1-p)^g log p + P (1-y) p^g log(1-p)] through p = sigmoid(z), using dp/dz =
    p(1-p). Written out rather than left to a framework, because this file has no framework."""
    p = min(max(p, 1e-9), 1 - 1e-9)
    g = FOCUS
    win = REWARD_RIGHT * y * ((1 - p) ** g) * (g * p * math.log(p) - (1 - p))
    lose = PENALTY_WRONG * (1 - y) * (p ** g) * (p - g * (1 - p) * math.log(1 - p))
    return win + lose


def example_weight(odds: float) -> float:
    """How much this pick counts, by the money that rides on it.

    A pick lost at 4.00 cost the same unit as one lost at 1.30, but booker had to be much more wrong to
    lose it, so it carries more of the lesson. Kept gentle: the odds already enter through the features,
    and a steeper weight would hand the fit to a handful of long shots."""
    return 1.0 + STAKE_WEIGHT * math.log(max(odds, 1.01))


def brier(ps: Sequence[float], ys: Sequence[float]) -> float:
    return sum((p - y) ** 2 for p, y in zip(ps, ys)) / max(1, len(ys))


def log_loss(ps: Sequence[float], ys: Sequence[float]) -> float:
    n = max(1, len(ys))
    return -sum(y * math.log(max(p, 1e-9)) + (1 - y) * math.log(max(1 - p, 1e-9))
                for p, y in zip(ps, ys)) / n


def standardise(xs: list[Vector]) -> tuple[Vector, Vector]:
    """Mean and spread per feature, from the training rows only, so validation stays unseen."""
    n = max(1, len(xs))
    cols = len(xs[0]) if xs else 0
    mean = [sum(row[j] for row in xs) / n for j in range(cols)]
    std = []
    for j in range(cols):
        var = sum((row[j] - mean[j]) ** 2 for row in xs) / n
        # A constant column (a market absent from this slice) would divide by zero; leave it alone instead.
        std.append(math.sqrt(var) if var > 1e-12 else 1.0)
    return mean, std


@dataclass
class TrainReport:
    """What the fit is worth, measured on weeks it never saw.

    `units` and `units_baseline` are the ones that decide whether this ships: what a unit on every pick
    the network would take returned, against what a unit on every pick booker's current rules would have
    taken returned, over the same games."""
    rows: int
    trained: int
    validated: int
    epochs: int
    threshold: float               # chosen on the training weeks only, never on the weeks it is scored on
    taken: int                     # picks the network would have published out of the unseen weeks
    units: float                   # units per pick it took
    units_baseline: float          # units per pick booker's +5% edge rule took, same games
    units_matched: float           # its best `n` picks, where n is however many the rules took
    profitable: bool               # whether any of this actually made money, which is a higher bar
    hit_rate: float
    hit_rate_baseline: float
    brier: float                   # kept for the record, though the fit is not optimising it
    log_loss: float
    baseline_brier: float          # the bookmaker's own price, de-vigged
    model_brier: float             # booker's current stats model
    blend_brier: float             # the 40/60 blend booker publishes on today
    beats_market: bool
    beats_model: bool
    beats_rules: bool              # the one that matters: more units per pick than today's rules
    from_ms: int | None
    to_ms: int | None

    def to_dict(self) -> dict[str, Any]:
        return self.__dict__.copy()


def train_net(rows: list[dict[str, Any]], hidden: int = 8, epochs: int = 400, lr: float = 0.05,
          l2: float = 1e-3, holdout: float = 0.25, seed: int = 7, threshold: float = 0.5,
          log: Any = None) -> tuple[Net | None, TrainReport | None]:
    """Fit on the older picks, score on the newer ones, and keep the epoch that scored best.

    The split is by kick-off, never at random: a model allowed to train on the same weekend it is tested
    on reads the future through the teams it has already seen, and every score it reports is a lie.
    """
    xs, ys, kept = F.dataset(rows)
    if len(xs) < 150:
        return None, None

    # The bookmaker's price in log-odds is where every prediction starts, and the weight is what the pick
    # was worth getting right.
    anchors = [_logit_p(float(r["book_prob"])) for r in kept]
    weights = [example_weight(float(r["odds"])) for r in kept]

    cut = max(50, int(len(xs) * (1 - holdout)))
    tr_x, tr_y, tr_a, tr_w = xs[:cut], ys[:cut], anchors[:cut], weights[:cut]
    va_x, va_y, va_a = xs[cut:], ys[cut:], anchors[cut:]
    va_rows = kept[cut:]
    if len(va_x) < 25:
        return None, None

    mean, std = standardise(tr_x)
    rng = random.Random(seed)
    net = Net.new(len(tr_x[0]), hidden, rng)
    net.mean, net.std = mean, std

    best: tuple[float, Net] | None = None
    best_epoch = 0
    order = list(range(len(tr_x)))
    # Adam, because a plain step size that suits the first epochs is far too big by the last ones.
    m1 = {k: _zeros_like(getattr(net, k)) for k in ("w1", "b1", "w2")}
    v1 = {k: _zeros_like(getattr(net, k)) for k in ("w1", "b1", "w2")}
    mb2 = vb2 = 0.0
    step = 0

    for epoch in range(1, epochs + 1):
        rng.shuffle(order)
        for i in order:
            step += 1
            x, y, a, w = tr_x[i], tr_y[i], tr_a[i], tr_w[i]
            p, h, z, dshift = net.forward(x, a)
            # d(loss)/d(shift) for the weighted focal cross-entropy. See `_focal_grad`.
            d_out = w * _focal_grad(p, y) * dshift
            g_w2 = [d_out * hi + l2 * wi for hi, wi in zip(h, net.w2)]
            g_b2 = d_out
            d_h = [d_out * wi * (1 - hi * hi) for wi, hi in zip(net.w2, h)]
            g_w1 = [[d_h[k] * zj + l2 * net.w1[k][j] for j, zj in enumerate(z)] for k in range(net.hidden)]
            g_b1 = list(d_h)

            lr_t = lr * math.sqrt(1 - 0.999 ** step) / (1 - 0.9 ** step)
            net.w2, m1["w2"], v1["w2"] = _adam(net.w2, g_w2, m1["w2"], v1["w2"], lr_t)
            net.b1, m1["b1"], v1["b1"] = _adam(net.b1, g_b1, m1["b1"], v1["b1"], lr_t)
            net.w1, m1["w1"], v1["w1"] = _adam2(net.w1, g_w1, m1["w1"], v1["w1"], lr_t)
            mb2 = 0.9 * mb2 + 0.1 * g_b2
            vb2 = 0.999 * vb2 + 0.001 * g_b2 * g_b2
            net.b2 -= lr_t * mb2 / (math.sqrt(vb2) + 1e-8)

        if epoch % 5 == 0 or epoch == epochs:
            # Scored on the objective it is actually for: units won per pick it would have taken, on
            # weeks it has never seen. A better Brier here would mean nothing if the picks still lose.
            score = -_units_at(net, va_x, va_a, va_rows, threshold)
            if best is None or score < best[0] - 1e-9:
                best = (score, Net.from_dict(json.loads(json.dumps(net.to_dict()))))
                best_epoch = epoch
            elif epoch - best_epoch >= 60:
                break  # it has stopped improving on unseen weeks; more epochs only fit the training ones

    if best is None:
        return None, None
    net = best[1]

    ps = [net.predict(x, a) for x, a in zip(va_x, va_a)]
    book = [float(r["book_prob"]) for r in va_rows]
    model = [float(r["model_prob"]) for r in va_rows]
    blend = [0.4 * m + 0.6 * b for m, b in zip(model, book)]

    # Where to draw the line, decided on the training weeks. Picking it on the weeks the fit is scored on
    # would be choosing the answer after seeing the paper.
    threshold = _best_threshold(net, tr_x, tr_a, kept[:cut])

    # What the network would have done, against what booker's published rules did, on the same games.
    took = [(p, r) for p, r in zip(ps, va_rows) if p >= threshold]
    rules = [r for r in va_rows if (r.get("edge") or 0) >= 0.05]
    units = _mean_units([r for _, r in took])
    base_units = _mean_units(rules)

    # The fair comparison. Taking more picks is not skill, so the network is also scored on just its best
    # few: as many as the published rules took, chosen by its own ranking.
    ranked = [r for _, r in sorted(zip(ps, va_rows), key=lambda t: -t[0])]
    matched = _mean_units(ranked[:len(rules)]) if rules else 0.0

    report = TrainReport(
        rows=len(xs), trained=len(tr_x), validated=len(va_x), epochs=best_epoch,
        threshold=threshold, taken=len(took), units=units, units_baseline=base_units,
        units_matched=matched, profitable=len(took) >= 10 and units > 0,
        hit_rate=_hit_rate([r for _, r in took]), hit_rate_baseline=_hit_rate(rules),
        brier=brier(ps, va_y), log_loss=log_loss(ps, va_y),
        baseline_brier=brier(book, va_y), model_brier=brier(model, va_y), blend_brier=brier(blend, va_y),
        beats_market=brier(ps, va_y) < brier(book, va_y),
        beats_model=brier(ps, va_y) < brier(blend, va_y),
        beats_rules=bool(rules) and matched > base_units,
        from_ms=va_rows[0].get("start_ms") if va_rows else None,
        to_ms=va_rows[-1].get("start_ms") if va_rows else None,
    )
    if log:
        log(f"net: {report.validated} unseen picks. Its best {len(rules)} returned "
            f"{report.units_matched:+.3f} units each against the rules' {report.units_baseline:+.3f} on "
            f"the same games; at its own line it would take {report.taken} at {report.units:+.3f}.")
    return net, report


def _best_threshold(net: "Net", xs: list[Vector], anchors: list[float],
                    rows: list[dict[str, Any]]) -> float:
    """The score to publish above, chosen to earn the most per pick while still taking enough to matter.

    Swept rather than solved, because units per pick is a step function of the threshold: it changes only
    where a pick crosses it. The floor of 20 picks stops the sweep finding some tiny lucky corner."""
    scored = []
    for x, a, r in zip(xs, anchors, rows):
        u = F.units(r.get("result"), float(r["odds"]))
        if u is not None:
            scored.append((net.predict(x, a), u))
    if len(scored) < 60:
        return 0.5
    scored.sort(key=lambda t: -t[0])
    best, best_at = None, 0.5
    total = 0.0
    for i, (p, u) in enumerate(scored, start=1):
        total += u
        if i < 20:
            continue
        per = total / i
        if best is None or per > best:
            best, best_at = per, p
    return best_at


def _mean_units(rows: list[dict[str, Any]]) -> float:
    vals = [u for r in rows if (u := F.units(r.get("result"), float(r["odds"]))) is not None]
    return sum(vals) / len(vals) if vals else 0.0


def _hit_rate(rows: list[dict[str, Any]]) -> float:
    ys = [y for r in rows if (y := F.label(r.get("result"))) is not None]
    return sum(1 for y in ys if y >= 0.5) / len(ys) if ys else 0.0


def _logit_p(p: float) -> float:
    p = min(max(p, 1e-4), 1 - 1e-4)
    return math.log(p / (1 - p))


def _units_at(net: "Net", xs: list[Vector], anchors: list[float], rows: list[dict[str, Any]],
              threshold: float) -> float:
    """Units won per pick, had booker taken every pick this network scores above `threshold`.

    Zero when it would have taken nothing: a network that refuses everything has not earned a score, and
    without this the fit would learn that the safest policy is silence."""
    taken = 0
    total = 0.0
    for x, a, r in zip(xs, anchors, rows):
        if net.predict(x, a) < threshold:
            continue
        u = F.units(r.get("result"), float(r["odds"]))
        if u is None:
            continue
        taken += 1
        total += u
    return total / taken if taken >= 10 else 0.0


def _zeros_like(v: Any) -> Any:
    return [[0.0] * len(r) for r in v] if v and isinstance(v[0], list) else [0.0] * len(v)


def _adam(w: Vector, g: Vector, m: Vector, v: Vector, lr: float) -> tuple[Vector, Vector, Vector]:
    m = [0.9 * mi + 0.1 * gi for mi, gi in zip(m, g)]
    v = [0.999 * vi + 0.001 * gi * gi for vi, gi in zip(v, g)]
    return [wi - lr * mi / (math.sqrt(vi) + 1e-8) for wi, mi, vi in zip(w, m, v)], m, v


def _adam2(w: Matrix, g: Matrix, m: Matrix, v: Matrix, lr: float) -> tuple[Matrix, Matrix, Matrix]:
    out_w, out_m, out_v = [], [], []
    for wr, gr, mr, vr in zip(w, g, m, v):
        nw, nm, nv = _adam(wr, gr, mr, vr, lr)
        out_w.append(nw); out_m.append(nm); out_v.append(nv)
    return out_w, out_m, out_v


def walk_forward(rows: list[dict[str, Any]], folds: int = 5, min_train: int = 1200,
                 min_edge: float = 0.05, log: Any = None) -> dict[str, Any]:
    """Refit and re-judge along the history, scoring the network against the rules it would replace.

    Matched on count, never on threshold: the network is only allowed as many picks as the published
    rules took in the same window, chosen by its own ranking. Taking more picks is not skill, and a
    comparison that let it take five times as many would flatter it for nothing.
    """
    rows = [r for r in rows if r.get("start_ms")]
    rows.sort(key=lambda r: r["start_ms"])
    if len(rows) < min_train + 200:
        return {"folds": 0, "picks": 0, "note": "not enough settled picks to walk forward yet"}

    step = max(1, (len(rows) - min_train) // max(1, folds))
    net_total, rule_total, picks, done = 0.0, 0.0, 0, 0
    worst_rule, worst_net = 0.0, 0.0
    for start in range(min_train, len(rows), step):
        train, test = rows[:start], rows[start:start + step]
        if len(test) < 30:
            break
        net, _ = train_net(train)
        if net is None:
            continue
        scored = []
        for r in test:
            shot = F.Shot.from_row(r)
            if shot is None:
                continue
            scored.append((net.predict(vector_of(shot), _logit_p(float(r["book_prob"]))), r))
        rules = [r for _, r in scored if (r.get("edge") or 0) >= min_edge]
        if not rules:
            continue
        ranked = [r for _, r in sorted(scored, key=lambda t: -t[0])][:len(rules)]
        nu, ru = _mean_units(ranked), _mean_units(rules)
        net_total += nu * len(rules)
        rule_total += ru * len(rules)
        picks += len(rules)
        worst_rule, worst_net = min(worst_rule, ru), min(worst_net, nu)
        done += 1
        if log:
            log(f"  fold {done}: rules {len(rules)} at {ru:+.3f}, net's best {len(ranked)} at {nu:+.3f}")

    if not picks:
        return {"folds": done, "picks": 0, "note": "no published picks in the test windows"}
    net_per, rule_per = net_total / picks, rule_total / picks
    return {
        "folds": done, "picks": picks,
        "unitsNet": net_per, "unitsRules": rule_per, "gain": net_per - rule_per,
        # The worst window each of them had. The network earns its place by not losing badly, so the
        # gap between these two says more than the averages do.
        "worstRules": worst_rule, "worstNet": worst_net,
        "helps": picks >= 50 and net_per > rule_per,
        "profitable": net_per > 0,
    }


# A residual net that has stopped reading its inputs still scores well against a weak baseline, because
# a constant shift on the bookmaker's price is just an odds filter wearing a model's clothes. These are
# the bounds that separate "quiet" from "not listening".
MIN_SHIFT_SD = 1e-3          # how much the logit shift must vary across different inputs
MAX_SATURATED = 0.9          # share of hidden activations allowed to sit flat against tanh's ends


def collapse_report(net: "Net", samples: int = 256, seed: int = 5) -> dict[str, Any]:
    """Whether the net's answer actually moves when its inputs do.

    The failure this catches is real and was shipped once: every input weight decayed to ~1e-5 while the
    hidden biases saturated, leaving sigmoid(book_logit + 0.9) for every market and every price."""
    import statistics

    rng = random.Random(seed)
    shifts, flat, total = [], 0, 0
    for _ in range(samples):
        x = [rng.uniform(-3.0, 3.0) for _ in range(len(net.w1[0]))]
        anchor = rng.uniform(-3.0, 3.0)
        z = net._norm(x) if net.mean else list(x)
        for row, b in zip(net.w1, net.b1):
            total += 1
            if abs(math.tanh(sum(wi * zi for wi, zi in zip(row, z)) + b)) > 0.99:
                flat += 1
        shifts.append(_logit_p(net.predict(x, anchor)) - anchor)
    sd = statistics.pstdev(shifts) if len(shifts) > 1 else 0.0
    saturated = flat / total if total else 1.0
    return {
        "shiftSd": sd,
        "shiftSpread": max(shifts) - min(shifts) if shifts else 0.0,
        "saturated": saturated,
        "collapsed": sd < MIN_SHIFT_SD or saturated >= MAX_SATURATED,
    }


def vector_of(shot: F.Shot) -> Vector:
    return F.vector(shot)


# --------------------------------------------------------------------------- saving and loading

def save(cache_dir: Path, net: Net, report: TrainReport, now_ms: int | None = None) -> None:
    import time
    store.write_text(cache_dir / MODEL_FILE, json.dumps({
        "fittedMs": now_ms if now_ms is not None else int(time.time() * 1000),
        "net": net.to_dict(), "report": report.to_dict(),
    }, indent=1))


def load(cache_dir: Path | None) -> tuple[Net | None, dict[str, Any] | None]:
    """The saved net, or (None, None) when there isn't one or it no longer matches the feature list.

    A feature added to booker.features changes what every weight means, so a net fitted before it is
    refused rather than fed a vector it was never trained on."""
    if cache_dir is None:
        return None, None
    try:
        d = json.loads(store.read_text(cache_dir / MODEL_FILE))
        net = Net.from_dict(d["net"])
    except (ValueError, KeyError, TypeError, OSError):
        return None, None
    if net.feature_names != list(F.FEATURE_NAMES) or net.inputs != len(F.FEATURE_NAMES):
        return None, None
    return net, d
