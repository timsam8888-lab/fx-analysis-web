"""Behaviour tests for the FX carry/momentum lab (python -m pytest -q research/fx-carry-momentum)."""
import numpy as np
import pandas as pd

import fxcm_lab as L

CCY = list("ABCDEFGHI")  # 9 currencies


def _panel(T=120, seed=0):
    idx = pd.period_range("2000-01", periods=T, freq="M")
    rng = np.random.default_rng(seed)
    sig = pd.DataFrame(rng.normal(size=(T, 9)), index=idx, columns=CCY)
    ret = pd.DataFrame(rng.normal(0, 0.02, size=(T, 9)), index=idx, columns=CCY)
    return sig, ret


def test_rank_weights_long_top3_short_bottom3_and_net_zero():
    sig, _ = _panel(3)
    w = L.xs_weights(sig, n=3, min_n=7)
    row = w.iloc[0]
    assert set(row[row > 0].index) == set(sig.iloc[0].nlargest(3).index)
    assert set(row[row < 0].index) == set(sig.iloc[0].nsmallest(3).index)
    assert np.isclose(row.sum(), 0) and np.isclose(row.abs().sum(), 2)


def test_sleeve_is_flat_when_fewer_than_min_currencies():
    sig, _ = _panel(2)
    sig.iloc[1, :3] = np.nan            # only 6 available
    w = L.xs_weights(sig, n=3, min_n=7)
    assert (w.iloc[1] == 0).all()


def test_tie_band_keeps_current_holding():
    idx = pd.period_range("2000-01", periods=2, freq="M")
    s0 = [9, 8, 7, 5, 4, 3, 2, 1, 0]                    # month 0: long A,B,C
    s1 = [9, 8, 6.98, 7.0, 4, 3, 2, 1, 0]               # D beats C by 2bp-equivalent (0.02) -> inside 0.05 band
    sig = pd.DataFrame([s0, s1], index=idx, columns=CCY)
    w = L.xs_weights(sig, n=3, min_n=7, tie=0.05)
    assert w.loc[idx[1], "C"] > 0 and w.loc[idx[1], "D"] == 0


def test_weights_use_no_future_information():
    sig, _ = _panel(60)
    w_a = L.xs_weights(sig, n=3, min_n=7)
    sig2 = sig.copy(); sig2.iloc[40:] = -sig2.iloc[40:]
    w_b = L.xs_weights(sig2, n=3, min_n=7)
    pd.testing.assert_frame_equal(w_a.iloc[:40], w_b.iloc[:40])


def test_portfolio_return_applies_weights_to_next_month_and_charges_turnover():
    sig, ret = _panel(4)
    w = L.xs_weights(sig, n=3, min_n=7)
    net, turnover = L.portfolio_returns(w, ret, cost_bp=3)
    gross_m1 = (w.iloc[0] * ret.iloc[1]).sum()        # weights at end of month 0 earn month 1's return
    assert np.isclose(net.iloc[0], gross_m1 - turnover.iloc[0] * 3e-4)


def test_spell_matched_null_switches_only_when_rule_switches():
    sig, ret = _panel(60, seed=3)
    w = L.xs_weights(sig, n=3, min_n=7)
    w.iloc[10:30] = w.iloc[10].values                  # rule holds one book for 20 months
    draws = L.spell_matched_null_books(w, n=3, draws=5, seed=1)
    for b in draws:
        assert (b.iloc[11:30].values == b.iloc[10].values).all()


def test_ts_momentum_survives_missing_daily_quotes():
    idx = pd.bdate_range("2000-01-03", "2003-12-31")
    rng = np.random.default_rng(9)
    daily = pd.DataFrame(rng.normal(0, 0.005, (len(idx), 9)), index=idx, columns=CCY)
    daily.iloc[::17, :] = np.nan                       # market holidays: whole rows missing now and then
    months = pd.period_range("2000-01", "2003-12", freq="M")
    ret = pd.DataFrame(rng.normal(0, 0.02, (len(months), 9)), index=months, columns=CCY)
    avail = pd.DataFrame(True, index=months, columns=CCY)
    w = L.ts_weights(ret, daily, avail, lookback=12, min_n=7)
    assert (w.iloc[-12:].abs().sum(axis=1) > 0).all()


def test_null_mean_is_centred_on_cross_sectional_average():
    _, ret = _panel(240, seed=5)
    ret = ret + 0.001                                  # common drift cancels in a dollar-neutral book
    sig, _ = _panel(240, seed=6)
    w = L.xs_weights(sig, n=3, min_n=7)
    null = L.spell_matched_null_means(w, ret, n=3, draws=2000, cost_bp=0, seed=2)
    assert abs(null.mean()) < 0.0005
