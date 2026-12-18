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
    points = []
    for point in raw["points"]:
        subject = point["arms"]["subject"]
        twin = point["arms"].get("twin")
        points.append(
            {
                "n": point["n"],
                **summarize_arm(subject),
                "twin": summarize_arm(twin) if twin else None,
                "relation": compare_arms(subject, twin, point["n"]) if twin else None,
            }
        )
    ns = [p["n"] for p in points]
    twins = [p["twin"] for p in points if p["twin"]]
    return {
        "desc": raw["desc"],
        "cold": raw["cold"],
        "bWall": _log_slope(ns, [max(p["medianMs"], 1e-6) for p in points]),
        # Heap sampling resolves 1 KB (its 1024-byte interval): smaller is unmeasured.
        "bAlloc": _log_slope(ns, [max(p["allocKB"], 1) for p in points]),
        "bTwin": _log_slope(ns, [max(t["medianMs"], 1e-6) for t in twins])
        if len(twins) == len(points)
        else None,
        "warmupRegime": points[-1]["warmupRegime"],
        "points": points,
    }


def summarize_ladders(raw):
    """Every ladder, each relation with its Holm p over the report's relations."""
    ladders = {lid: summarize_ladder(ladder) for lid, ladder in raw.items()}
    relations = [p["relation"] for l in ladders.values() for p in l["points"] if p["relation"]]
    if relations:
        adjusted = multipletests([r["p"] for r in relations], method="holm")[1]
        for relation, p_holm in zip(relations, adjusted):
            relation["pHolm"] = float(p_holm)
    return ladders
