import numpy as np, pandas as pd, pytest
import intraday_lab as L

def _days():
    idx = pd.to_datetime(["2024-01-02", "2024-01-03", "2024-01-04"])
    return pd.DataFrame({"p0930": [100, 101, 99], "p1000": [100, 102, 98], "p1500": [100, 101, 99],
                         "p1530": [100, 101, 99], "p1600": [101, 103, 98]}, index=idx, dtype=float)

def test_signal_uses_previous_close_and_10am_only():
    d = _days(); s = L.onfh_signal(d)
    assert np.isnan(s.iloc[0])                       # no previous close on day 1
    assert s.iloc[1] == pytest.approx(102 / 101 - 1)  # prev 16:00 = 101
    d2 = d.copy(); d2.loc[d.index[1], ["p1530", "p1600"]] = [50, 60]
    assert L.onfh_signal(d2).iloc[1] == pytest.approx(s.iloc[1])  # later prices do not change today's signal

def test_last_half_hour_pnl_sign_and_costs():
    d = _days(); s = np.sign(L.onfh_signal(d))
    lots = pd.Series([0.0, 0.1, 0.1], index=d.index)
    pnl = L.trade_pnl(s, d, lots, contract=10, spread=1.5, comm=6.0)
    # day 2: long 0.1 lot NAS-like, 101 -> 103: +2 * 10 * 0.1 = 2.0 ; cost 1.5*10*0.1 + 6*0.1 = 2.1
    assert pnl.iloc[1] == pytest.approx(2.0 - 2.1)
    # day 3: signal 98/103-1 < 0 -> short, 99 -> 98: +1 * 1 = 1.0 minus 2.1
    assert pnl.iloc[2] == pytest.approx(1.0 - 2.1)
    assert pnl.iloc[0] == 0.0

def test_lot_sizing_uses_trailing_window_only():
    rng = np.random.default_rng(0)
    idx = pd.bdate_range("2023-01-02", periods=120)
    p1530 = pd.Series(10000 * np.exp(np.cumsum(rng.normal(0, 0.01, 120))), idx)
    p1600 = p1530 * (1 + rng.normal(0, 0.002, 120))
    d = pd.DataFrame({"p1530": p1530, "p1600": p1600})
    lots = L.size_lots(d, contract=10, capital=5000, risk_frac=0.0025, window=60, min_periods=40, cap_mult=5)
    assert (lots.iloc[:40] == 0).all()
    d2 = d.copy(); d2.iloc[100:, 1] *= 1.5
    lots2 = L.size_lots(d2, contract=10, capital=5000, risk_frac=0.0025, window=60, min_periods=40, cap_mult=5)
    pd.testing.assert_series_equal(lots.iloc[:101], lots2.iloc[:101])
    assert all(abs(x * 100 - round(x * 100)) < 1e-9 for x in lots)

def test_permutation_null_keeps_long_fraction():
    rng = np.random.default_rng(1)
    s = np.sign(rng.normal(0.2, 1, 500)); r = rng.normal(0, 1, 500)
    null = L.sign_permutation_null(s, r, n=2000, rng=rng)
    assert abs(null.mean() - np.mean(s) * np.mean(r)) < 0.02
