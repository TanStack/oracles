"""Slopes and the warmup-regime rule over raw series."""

from __future__ import annotations

import numpy as np
from scipy import stats


def theil_sen_slope(xs, ys):
    """scipy.stats.theilslopes: the median of the pairwise slopes."""
    if len(xs) != len(ys) or len(xs) < 2:
        raise ValueError("theil_sen_slope needs equal-length series of at least 2 points")
    if len(set(xs)) < 2:
        raise ValueError("theil_sen_slope needs at least 2 distinct x values")
    return float(stats.theilslopes(ys, xs).slope)


def warmup_regime(samples):
    """The warmup rule: a tail spread above 25% of its mean has no steady state;
    a tail mean more than 15% below or above the head mean is warmup or slowdown."""
    s = np.asarray(samples, dtype=float)
    if len(s) < 4 or not np.isfinite(s).all():
        raise ValueError("warmup_regime needs at least 4 finite samples")
    head, tail = s[: len(s) // 2], s[len(s) // 2 :]
    head_mean, tail_mean = head.mean(), tail.mean()
    tail_cv = tail.std() / tail_mean if tail_mean > 0 else 0.0
    if tail_cv > 0.25:
        return "no-steady-state"
    if head_mean > 0 and (head_mean - tail_mean) / head_mean > 0.15:
        return "warmup"
    if (head_mean == 0 and tail_mean > 0) or (head_mean > 0 and (tail_mean - head_mean) / head_mean > 0.15):
        return "slowdown"
    return "flat"


def _invalid(reason):
    return {"valid": False, "reason": reason}


def fit_scaling_models(xs, ys):
    """Classifies a cost curve over sizes: power law (b, its last-segment
    slope bHi, r²), log-like, or exponential (expR, and whether it wins by
    AIC, when the Theil-Sen slope exceeds 2.2).

    The rules (which series are fit at all, the log-like and exponential
    gates) are ours; the fits are least squares by scipy.stats.linregress
    and r² of predictions on the raw scale by sklearn's r2_score."""
    from sklearn.metrics import r2_score

    n = len(xs)
    for i in range(1, n - 1):
        if ys[i] == 0 and ys[i - 1] > 0 and ys[i + 1] > 0:
            return _invalid("interior-zero-dropout")
    if n == 0:
        return _invalid("too-few-positive-points")
    if ys[-1] <= 0:
        return _invalid("trailing-zero")
    pts = [(x, y) for x, y in zip(xs, ys) if x > 0 and y > 0]
    # Equal last two sizes also covers a ladder of one repeated size.
    if len(pts) < 3 or pts[-1][0] == pts[-2][0]:
        return _invalid("too-few-positive-points")
    x = np.array([p[0] for p in pts], dtype=float)
    y = np.array([p[1] for p in pts], dtype=float)
    lx, ly = np.log(x), np.log(y)
    power = stats.linregress(lx, ly)
    flat = bool(np.all(ly == ly[0]))
    b_hi = float(np.log(y[-1] / y[-2]) / np.log(x[-1] / x[-2]))
    # Both models are scored by r² on the raw counts: the r² of y and of
    # ln y are on different scales and do not compare. Two distinct sizes
    # fit both two-parameter models exactly: no evidence.
    is_log_like = False
    if len(set(x.tolist())) >= 3 and 0 < b_hi < 0.5:
        log_fit = stats.linregress(lx, y)
        r2_log = r2_score(y, log_fit.intercept + log_fit.slope * lx)
        r2_power = r2_score(y, np.exp(power.intercept) * x**power.slope)
        is_log_like = bool(r2_log > r2_power)
    # Kyle's prototype analyzer: an exponential model is considered only when
    # the Theil-Sen log-log slope exceeds 2.2, and chosen over the power law
    # by AIC, n ln(RSS/n) + 4 on ln y (phase2-analyzer.py:171-187).
    exp_r = exp_r2 = exp_wins = None
    if stats.theilslopes(ly, lx).slope > 2.2:
        exp_fit = stats.linregress(x, ly)
        exp_r = float(np.exp(exp_fit.slope))
        exp_r2 = 1.0 if flat else float(exp_fit.rvalue**2)

        def aic(fitted):
            rss = float(np.sum((ly - fitted) ** 2))
            return len(ly) * np.log(max(rss / len(ly), 1e-18)) + 4.0

        exp_wins = bool(
            aic(exp_fit.intercept + exp_fit.slope * x)
            < aic(power.intercept + power.slope * lx)
        )
    return {
        "valid": True,
        "b": float(power.slope),
        "bHi": b_hi,
        "r2": 1.0 if flat else float(power.rvalue**2),
        "isLogLike": is_log_like,
        "expR": exp_r,
        "expR2": exp_r2,
        "expWins": exp_wins,
    }


def fit_scaling_models_batch(xs, ys_list):
    """fit_scaling_models of every count series over one ladder of sizes."""
    return [fit_scaling_models(xs, ys) for ys in ys_list]
