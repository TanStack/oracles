"""`python -m perf_analysis serve`: one JSON request per stdin line,
{"id", "fn", "args"}, answered by one JSON line, {"id", "value"} or
{"id", "error": {"name", "message"}}. NaN is never sent: a NaN result is
an error (fail fast), not a value."""

from __future__ import annotations

import json
import sys
import warnings

from . import perf_stats, samples

FUNCTIONS = {
    "wilcoxonSignedRank": samples.wilcoxon_signed_rank,
    "pairedRatioCi": samples.paired_ratio_ci,
    "summarizeArm": samples.summarize_arm,
    "compareArms": samples.compare_arms,
    "summarizeLadder": samples.summarize_ladder,
    "summarizeNodeStage": samples.summarize_node_stage,
    "theilSenSlope": perf_stats.theil_sen_slope,
    "warmupRegime": perf_stats.warmup_regime,
    "fitScalingModels": perf_stats.fit_scaling_models,
    "fitScalingModelsBatch": perf_stats.fit_scaling_models_batch,
}


def serve() -> None:
    # A library warning is not an answer; it must not corrupt stdout.
    warnings.simplefilter("ignore")
    for line in sys.stdin:
        if not line.strip():
            continue
        request = json.loads(line)
        try:
            value = FUNCTIONS[request["fn"]](*request["args"])
            reply = {"id": request["id"], "value": value}
            text = json.dumps(reply, allow_nan=False)
        except Exception as error:  # every failure is reported to the caller
            text = json.dumps(
                {"id": request["id"], "error": {"name": type(error).__name__, "message": str(error)}}
            )
        sys.stdout.write(text + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    if sys.argv[1:] == ["serve"]:
        serve()
    else:
        sys.exit("usage: python -m perf_analysis serve")
