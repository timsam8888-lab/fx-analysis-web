"""Behaviour tests for the gold calendar lab (run: python -m pytest -q research/gold-calendar)."""
import numpy as np
import pandas as pd
import pytest

import gold_calendar_lab as L


def _bdays(start, end, seed=0, drift=0.0):
    idx = pd.bdate_range(start, end)
    r = np.random.default_rng(seed).normal(drift, 0.01, len(idx))
    return pd.Series(100 * np.exp(np.cumsum(r)), index=idx)


def test_turn_of_month_window_holds_last_two_and_first_two_trading_days():
    px = _bdays("2024-01-01", "2024-04-30")
    w = L.tom_windows(px, e=-3, x=2)
    feb = w.loc[pd.Timestamp("2024-02-01")]
    # entry = close of 3rd-last trading day of January (Jan 29), exit = close of 2nd trading day of Feb (Feb 2)
    assert px.index[int(feb.i_in)] == pd.Timestamp("2024-01-29")
    assert px.index[int(feb.i_out)] == pd.Timestamp("2024-02-02")
    assert np.isclose(feb.r, np.log(px["2024-02-02"] / px["2024-01-29"]))


def test_random_window_null_is_centred_on_drift():
    px = _bdays("2000-01-01", "2010-12-31", seed=1, drift=0.0004)
    null = L.random_window_null(px, n_win=100, length=5, lo=0, hi=len(px) - 1, draws=4000, seed=3)
    realised_5d = 5 * np.log(px).diff().mean()   # the null must match the path's own drift
    assert abs(null.mean() - realised_5d) < 0.0002


def test_eb_walk_forward_never_uses_future_data():
    idx = pd.date_range("1979-01-31", "2026-11-30", freq="ME")
    r = pd.Series(np.random.default_rng(5).normal(0.005, 0.045, len(idx)), index=idx)
    pos_a = L.eb_walk_forward(r, first_year=1991, fin_m=0.0038)
    r2 = r.copy()
    r2[r2.index.year >= 2015] = 0.5  # absurd future
    pos_b = L.eb_walk_forward(r2, first_year=1991, fin_m=0.0038)
    past = pos_a.index.year < 2015
    assert (pos_a[past] == pos_b[past]).all()


def test_month_placebo_on_noise_is_not_significant():
    idx = pd.date_range("1979-01-31", "2026-11-30", freq="ME")
    r = pd.Series(np.random.default_rng(11).normal(0.003, 0.045, len(idx)), index=idx)
    res = L.month_test(r, [9, 11], draws=3000, seed=2)
    assert 0.02 < res["p_rand"] < 0.98
    assert 1 <= res["rank"] <= 66
