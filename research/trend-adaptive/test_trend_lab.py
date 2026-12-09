import numpy as np
import pandas as pd
import pytest

import trend_lab as L


def _panel(T=60, N=3, seed=0):
    rng = np.random.default_rng(seed)
    idx = pd.period_range("2000-01", periods=T, freq="M")
    r = rng.normal(0.0, 0.04, size=(T, N))
    px = pd.DataFrame(100 * np.exp(np.cumsum(r, axis=0)), index=idx, columns=[f"m{i}" for i in range(N)])
    return px


def test_ts_signal_uses_only_past_prices():
    px = _panel()
    s1 = L.ts_signal(px, 3)
    px2 = px.copy()
    px2.iloc[40:] *= 1.5  # change the future only
    s2 = L.ts_signal(px2, 3)
    pd.testing.assert_frame_equal(s1.iloc[:40], s2.iloc[:40])
    # rising prices -> long
    up = pd.DataFrame({"a": np.linspace(1, 2, 20)}, index=pd.period_range("2000-01", periods=20, freq="M"))
    assert (L.ts_signal(up, 3).iloc[3:] == 1).all().all()


def test_menu_has_six_rules_and_rev1_is_minus_ts1():
    px = _panel()
    menu = L.menu_signals(px)
    assert list(menu) == ["TS1", "TS3", "TS6", "TS12", "BLEND", "REV1"]
    pd.testing.assert_frame_equal(menu["REV1"], -menu["TS1"])


def test_weights_at_t_earn_return_of_t_plus_1_and_pay_turnover():
    idx = pd.period_range("2000-01", periods=4, freq="M")
    w = pd.DataFrame({"a": [1.0, 1.0, -1.0, -1.0]}, index=idx)
    ret = pd.DataFrame({"a": [0.0, 0.10, 0.20, 0.30]}, index=idx)
    cost = pd.Series({"a": 0.001})
    out = L.portfolio_returns(w, ret, cost)
    # return dated t+1 = w(t) * r(t+1) - cost * |w(t) - w(t-1)|
    assert out.loc[idx[1]] == pytest.approx(1.0 * 0.10 - 0.001 * 1.0)  # entering from flat
    assert out.loc[idx[2]] == pytest.approx(1.0 * 0.20 - 0.0)
    assert out.loc[idx[3]] == pytest.approx(-1.0 * 0.30 - 0.001 * 2.0)


def test_vol_weights_equal_risk_and_need_history():
    px = _panel(T=40, N=2)
    sig = pd.DataFrame(1.0, index=px.index, columns=px.columns)
    w = L.vol_weights(sig, px, target=0.40, window=24, min_periods=12)
    assert w.iloc[:12].isna().all().all() or (w.iloc[:12].fillna(0) == 0).all().all()
    row = w.iloc[-1]
    lr = np.log(px).diff().iloc[-24:]
    sd = lr.std() * np.sqrt(12)
    assert row["m0"] == pytest.approx(0.40 / sd["m0"] / 2)


def test_ftl_picks_trailing_leader_and_holds_h_months():
    idx = pd.period_range("2000-01", periods=40, freq="M")
    rng = np.random.default_rng(1)
    rr = pd.DataFrame({"A": rng.normal(0, 0.01, 40), "B": rng.normal(0, 0.01, 40)}, index=idx)
    rr.loc[idx[:20], "A"] += 0.02   # A leads early
    rr.loc[idx[20:], "B"] += 0.02   # B leads late
    sel, choice = L.ftl(rr, lookback=12, hold=3)
    # choice made at t uses returns up to t and applies to t+1
    assert choice.loc[idx[15]] == "A"
    assert choice.loc[idx[38]] == "B"
    # held for 3 months: choice only changes on re-selection dates
    changes = (choice != choice.shift()).iloc[13:]
    first = choice.first_valid_index()
    pos = [i for i, d in enumerate(idx) if changes.get(d, False)]
    assert all((p - idx.get_loc(first)) % 3 == 0 for p in pos)
    # selector return at t+1 equals chosen rule's return at t+1
    t = idx[30]
    assert sel.loc[idx[31]] == pytest.approx(rr.loc[idx[31], choice.loc[t]])


def test_hedge_weights_sum_to_one_and_favor_winner_without_lookahead():
    idx = pd.period_range("2000-01", periods=50, freq="M")
    rng = np.random.default_rng(2)
    rr = pd.DataFrame({"A": rng.normal(0.02, 0.01, 50), "B": rng.normal(-0.01, 0.01, 50)}, index=idx)
    w = L.hedge_weights(rr, eta=0.5, window=36, min_periods=12)
    valid = w.dropna()
    assert np.allclose(valid.sum(axis=1), 1.0)
    assert (valid["A"].iloc[-5:] > 0.5).all()
    rr2 = rr.copy(); rr2.iloc[30:] = -rr2.iloc[30:]
    w2 = L.hedge_weights(rr2, eta=0.5, window=36, min_periods=12)
    pd.testing.assert_frame_equal(w.iloc[:30], w2.iloc[:30])


def test_circular_shift_null_preserves_long_fraction():
    rng = np.random.default_rng(3)
    idx = pd.period_range("2000-01", periods=100, freq="M")
    pos = pd.DataFrame(np.sign(rng.normal(0.3, 1, (100, 2))), index=idx, columns=["a", "b"])
    shifted = L.circular_shift(pos, rng, min_shift=12)
    assert (shifted > 0).sum().tolist() == (pos > 0).sum().tolist()
    assert not shifted.equals(pos)


def test_random_selection_null_is_centred_near_zero_for_iid_rules():
    rng = np.random.default_rng(4)
    idx = pd.period_range("2000-01", periods=200, freq="M")
    rr = pd.DataFrame(rng.normal(0, 0.02, (200, 4)), index=idx, columns=list("ABCD"))
    ew = rr.mean(axis=1)
    null = L.random_selection_null(rr, ew, hold=1, start=idx[12], n=2000, rng=rng)
    assert abs(np.mean(null)) < 0.0005


def test_lot_rounding():
    assert L.round_lots(0.004) == 0.0
    assert L.round_lots(0.006) == pytest.approx(0.01)
    assert L.round_lots(-0.0149) == pytest.approx(-0.01)


# ---------- account-level (Amendment 1) ----------
def test_usd_pnl_per_lot_including_jpy():
    assert L.usd_pnl_per_lot("XAUUSD", 2000.0, 2010.0) == pytest.approx(100 * 10.0)
    # USDJPY long 1 lot, 150 -> 151: gain 100,000 JPY = 100000/151 USD
    assert L.usd_pnl_per_lot("USDJPY", 150.0, 151.0) == pytest.approx(100000 * 1.0 / 151.0)
    assert L.usd_notional_per_lot("USDJPY", 150.0) == 100000
    assert L.usd_notional_per_lot("EURUSD", 1.1) == pytest.approx(110000)


def test_top_k_picks_strongest_feasible_and_rounds_lots():
    syms = ["EURUSD", "XAUUSD", "USDJPY", "AUDUSD"]
    blend = pd.Series({"EURUSD": 1.0, "XAUUSD": 1.0, "USDJPY": -0.5, "AUDUSD": 0.25})
    strength = pd.Series({"EURUSD": 2.0, "XAUUSD": 3.0, "USDJPY": 1.0, "AUDUSD": 5.0})
    sigma = pd.Series({"EURUSD": 0.08, "XAUUSD": 0.20, "USDJPY": 0.08, "AUDUSD": 0.09})
    price = pd.Series({"EURUSD": 1.10, "XAUUSD": 4000.0, "USDJPY": 150.0, "AUDUSD": 0.70})
    lots = L.top_k_lots(blend, strength, sigma, price, budget=260.0, k=3)
    # gold infeasible (0.01 lot risk = 4000*0.2 = 800 > 520); AUD |blend|<0.5 excluded
    assert lots["XAUUSD"] == 0 and lots["AUDUSD"] == 0
    assert lots["EURUSD"] == pytest.approx(L.round_lots(260 / (0.08 * 110000)))
    assert lots["USDJPY"] < 0
    assert set(lots[lots != 0].index) == {"EURUSD", "USDJPY"}


def test_stop_rule_uses_trailing_pnl_and_is_flat_when_off():
    idx = pd.period_range("2000-01", periods=40, freq="M")
    pnl = pd.Series([10.0] * 20 + [-10.0] * 20, index=idx)
    on, stop = L.stop_rule(pnl, hold=1, lookback=12)
    # ON decided at t from pnl <= t, applies to t+1
    assert on.loc[idx[12]] == 1 and stop.loc[idx[13]] == pytest.approx(10.0)
    # after 12 months of losses trailing sum <= 0 -> off -> flat
    assert on.loc[idx[33]] == 0 and stop.loc[idx[34]] == 0.0
    pnl2 = pnl.copy(); pnl2.iloc[30:] = 99.0
    on2, _ = L.stop_rule(pnl2, hold=1, lookback=12)
    pd.testing.assert_series_equal(on.iloc[:30], on2.iloc[:30])


def test_swap_markup_calibration_reproduces_current_table():
    # gold: long -52.973 USD/lot/day on 100 oz at 3875.355, r_US = 4.12%
    mL, mS = L.calibrate_markups(long_usd_day=-52.973, short_usd_day=28.89, notional=387535.5, carry=0.0412)
    assert -(0.0412 + mL) == pytest.approx(-52.973 * 365 / 387535.5)
    assert (0.0412 - mS) == pytest.approx(28.89 * 365 / 387535.5)
