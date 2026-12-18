"""Offline statistics for @tanstack/oracles performance runs.

The runner records raw samples and reduces nothing; every statistic is
computed here, by established libraries (scipy, statsmodels, scikit-learn,
SALib, signal-processing-algorithms, ema_workbench). Decision A, Kyle
Mathews, 2026-12-17: analysis lives in Python until the API is settled.
"""
