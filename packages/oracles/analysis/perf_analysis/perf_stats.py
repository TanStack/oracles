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
