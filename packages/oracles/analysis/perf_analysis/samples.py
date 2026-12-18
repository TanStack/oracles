"""Raw arms, paired comparisons and their summaries.

The runner samples two arms in alternating rounds, so round i of each arm
forms a pair (design grammar v2: FP10 raw samples, O3 matched pairs). Arms
are compared as pairs, as Kyle's prototype analyzer does: the Wilcoxon
signed-rank test, a bootstrap over pair ratios, and Holm-Bonferroni over a
report.
"""

from __future__ import annotations

import numpy as np
from scipy import stats
from statsmodels.stats.multitest import multipletests

from .perf_stats import theil_sen_slope, warmup_regime


def _paired(a, b):
    if len(a) != len(b):
        raise ValueError("paired samples need equal lengths")
    return np.asarray(a, dtype=float), np.asarray(b, dtype=float)


def wilcoxon_signed_rank(a, b):
    """scipy.stats.wilcoxon with its defaults (zero_method "wilcox", method "auto")."""
    x, y = _paired(a, b)
    n = int(np.count_nonzero(x - y))
    if n == 0:
        return {"w": 0.0, "n": 0, "p": 1.0}
    r = stats.wilcoxon(x, y)
    return {"w": float(r.statistic), "n": n, "p": float(r.pvalue)}


def paired_ratio_ci(a, b, seed, resamples=2000, level=0.95):
    """A percentile bootstrap (scipy.stats.bootstrap, paired) of the median pair ratio."""
    x, y = _paired(a, b)
    if (x <= 0).any() or (y <= 0).any() or not (np.isfinite(x).all() and np.isfinite(y).all()):
        raise ValueError("paired_ratio_ci needs positive samples")
    ratios = x / y
    ratio = float(np.median(ratios))
    # One pair, or pairs that all agree: every resample has the same median.
    if np.all(ratios == ratios[0]):
        return {"ratio": ratio, "lo": ratio, "hi": ratio, "level": level}
    res = stats.bootstrap(
        (ratios,),
        np.median,
        n_resamples=resamples,
        confidence_level=level,
        method="percentile",
        random_state=np.random.default_rng(seed),
    )
    # The endpoints are order statistics of SciPy's bootstrap distribution:
    # its own interpolated interval can round one ulp outside every
    # resampled median (two ratios an ulp apart did).
    dist = res.bootstrap_distribution
    tail = (1 - level) / 2
    return {
        "ratio": ratio,
        "lo": float(np.quantile(dist, tail, method="inverted_cdf")),
        "hi": float(np.quantile(dist, 1 - tail, method="inverted_cdf")),
        "level": level,
    }


def _per_run(arm):
    return np.asarray(arm["batchMs"], dtype=float) / arm["inner"]


def summarize_arm(arm):
    per_run = _per_run(arm)
    return {
        "medianMs": float(np.median(per_run)),
        "p95Ms": float(np.quantile(per_run, 0.95, method="inverted_cdf")),
        "sampleMs": float(np.median(np.asarray(arm["batchMs"], dtype=float))),
        "innerRepeats": arm["inner"],
        "awaited": arm["awaited"],
        # A tail far below the head means the JIT optimized the work away
        # while sampling (a warmup collapse).
        "warmup": {
            "headMs": float(np.mean(per_run[:3])),
            "tailMs": float(np.mean(per_run[-3:])),
        },
        "allocKB": float(np.median(np.asarray(arm["allocBytes"], dtype=float)) / 1024),
        "warmupRegime": warmup_regime(per_run),
    }


def compare_arms(a, b, seed):
    x, y = _per_run(a), _per_run(b)
    return {**paired_ratio_ci(x, y, seed), "p": wilcoxon_signed_rank(x, y)["p"]}


def _log_slope(ns, ys):
    return theil_sen_slope(np.log(ns), np.log(ys))


def summarize_ladder(raw):
    """A workload's ladder: each point's arm summary and elapsed time, the
    log-log slopes, and the one warm-up as recorded. No twin: comparisons
    are relations (summarize_node_stage)."""
    points = [
        {"n": p["n"], **summarize_arm(p["arm"]), "elapsedMs": p["elapsedMs"]}
        for p in raw["points"]
    ]
    ns = [p["n"] for p in points]
    return {
        "desc": raw["desc"],
        "cold": raw["cold"],
        "warmup": raw["warmup"],
        "elapsedMs": float(sum(p["elapsedMs"] for p in raw["points"])),
        "bWall": _log_slope(ns, [max(p["medianMs"], 1e-6) for p in points]),
        # Heap sampling resolves 1 KB (its 1024-byte interval): smaller is unmeasured.
        "bAlloc": _log_slope(ns, [max(p["allocKB"], 1) for p in points]),
        "warmupRegime": points[-1]["warmupRegime"],
        "points": points,
    }


def _finding(point):
    if point["lo"] > 1 and point["pHolm"] < 0.05:
        return "a-slower"
    if point["hi"] < 1 and point["pHolm"] < 0.05:
        return "a-faster"
    return "no-difference"


def summarize_node_stage(ladders, relations):
    """Every ladder, and every relation (a against b, the target's own
    workloads) at each size both sides share: the paired comparison of the
    arms sampled in the same rounds, Holm over every relation point of the
    stage, and the finding at the largest shared size."""
    out = []
    for rel in relations:
        b_points = {p["n"]: p for p in ladders[rel["b"]]["points"]}
        points = [
            {"n": p["n"], **compare_arms(p["arm"], b_points[p["n"]]["arm"], p["n"])}
            for p in ladders[rel["a"]]["points"]
            if p["n"] in b_points
        ]
        out.append({**rel, "points": points})
    flat = [pt for rel in out for pt in rel["points"]]
    if flat:
        for pt, p_holm in zip(flat, multipletests([pt["p"] for pt in flat], method="holm")[1]):
            pt["pHolm"] = float(p_holm)
    for rel in out:
        finding = _finding(rel["points"][-1]) if rel["points"] else None
        rel["finding"] = finding
        rel["holds"] = None if rel["expect"] is None or finding is None else finding == rel["expect"]
    return {
        "ladders": {lid: summarize_ladder(ladder) for lid, ladder in ladders.items()},
        "relations": out,
    }
