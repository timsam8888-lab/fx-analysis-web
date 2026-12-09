"""Cross-asset trend + adaptive rule re-selection lab (pure functions, no I/O).

Convention: a weight/position dated t is formed from data up to month-end t and earns the return dated t+1.
"""
import numpy as np
import pandas as pd

MENU = ["TS1", "TS3", "TS6", "TS12", "BLEND", "REV1"]


def ts_signal(px: pd.DataFrame, k: int) -> pd.DataFrame:
    lp = np.log(px)
    return np.sign(lp - lp.shift(k))


def menu_signals(px: pd.DataFrame) -> dict:
    s = {f"TS{k}": ts_signal(px, k) for k in (1, 3, 6, 12)}
    s["BLEND"] = (s["TS1"] + s["TS3"] + s["TS6"] + s["TS12"]) / 4.0
    s["REV1"] = -s["TS1"]
    return {k: s[k] for k in MENU}


def vol_weights(sig: pd.DataFrame, px: pd.DataFrame, target=0.40, window=24, min_periods=12) -> pd.DataFrame:
    lr = np.log(px).diff()
    sd = lr.rolling(window, min_periods=min_periods).std() * np.sqrt(12)
    raw = sig * (target / sd)
    n = raw.notna().sum(axis=1).replace(0, np.nan)
    return raw.div(n, axis=0)


def portfolio_returns(w: pd.DataFrame, ret: pd.DataFrame, cost: pd.Series) -> pd.Series:
    """Return dated t+1 = sum_i w_i(t) r_i(t+1) - sum_i cost_i |w_i(t) - w_i(t-1)| (cost paid when trading at t)."""
    w0 = w.fillna(0.0)
    gross = (w0.shift(1) * ret).sum(axis=1)
    turn = (w0 - w0.shift(1).fillna(0.0)).abs()
    tc = (turn * cost.reindex(w.columns).fillna(0.0)).sum(axis=1).shift(1)
    out = gross - tc.fillna(0.0)
    out.iloc[0] = np.nan
    return out


def trailing_sharpe(rr: pd.DataFrame, lookback: int) -> pd.DataFrame:
    m = rr.rolling(lookback, min_periods=lookback).mean()
    s = rr.rolling(lookback, min_periods=lookback).std()
    return m / s


def ftl(rr: pd.DataFrame, lookback=12, hold=1, top=1):
    """Follow the leader. rr: rule returns dated by the month they are earned.
    At re-selection date t (every `hold` months after the first valid date) pick the rule(s) with the highest
    trailing Sharpe over months <= t; the pick earns months t+1..t+hold. Returns (selector returns, choice series)."""
    sc = trailing_sharpe(rr, lookback)
    valid = sc.dropna(how="all")
    choice = pd.Series(index=rr.index, dtype=object)
    if valid.empty:
        return pd.Series(np.nan, index=rr.index), choice
    first = rr.index.get_loc(valid.index[0])
    cur = None
    for i in range(first, len(rr.index)):
        if (i - first) % hold == 0:
            row = sc.iloc[i]
            order = [c for c in row.sort_values(ascending=False, kind="mergesort").index if np.isfinite(row[c])]
            # ties -> earlier menu column: stable sort on columns pre-ordered by menu index
            best = row.max()
            ties = [c for c in rr.columns if np.isfinite(row[c]) and row[c] == best]
            cur = ties[:top] if top == 1 else order[:top]
        choice.iloc[i] = cur[0] if top == 1 else tuple(cur)
    sel = pd.Series(np.nan, index=rr.index)
    for i in range(first, len(rr.index) - 1):
        c = choice.iloc[i]
        cols = [c] if top == 1 else list(c)
        sel.iloc[i + 1] = rr.iloc[i + 1][cols].mean()
    return sel, choice


def hedge_weights(rr: pd.DataFrame, eta=0.5, window=36, min_periods=12) -> pd.DataFrame:
    """Exponential weights from standardised trailing cumulative returns (data <= t), applied to t+1."""
    s = rr.rolling(window, min_periods=min_periods).sum()
    sd = rr.rolling(window, min_periods=min_periods).std()
    z = s / sd
    z = z.sub(z.max(axis=1), axis=0)
    e = np.exp(eta * z)
    return e.div(e.sum(axis=1), axis=0)


def weighted_selector(rr: pd.DataFrame, w: pd.DataFrame) -> pd.Series:
    return (w.shift(1) * rr).sum(axis=1, min_count=1).where(w.shift(1).notna().any(axis=1))


def circular_shift(pos: pd.DataFrame, rng, min_shift=12) -> pd.DataFrame:
    T = len(pos)
    out = pos.copy()
    for c in pos.columns:
        k = int(rng.integers(min_shift, T - min_shift))
        out[c] = np.roll(pos[c].values, k)
    return out


def random_selection_null(rr: pd.DataFrame, ew: pd.Series, hold, start, n, rng, lookback_valid=None):
    """Distribution of mean(random selector - EW) over months after `start`: at each re-selection date (every `hold`
    months from `start`) a uniformly random rule is held for the next `hold` months."""
    i0 = rr.index.get_loc(start)
    R = rr.values
    T, J = R.shape
    months = np.arange(i0 + 1, T)
    ewv = ew.values[months]
    out = np.empty(n)
    for d in range(n):
        picks = rng.integers(0, J, size=(len(months) + hold) // hold + 1)
        idx = picks[(months - (i0 + 1)) // hold]
        out[d] = np.nanmean(R[months, idx] - ewv)
    return out


def round_lots(lots: float) -> float:
    a = abs(lots)
    if a < 0.005:
        return 0.0
    return float(np.sign(lots) * np.round(a / 0.01) * 0.01)


def ann_sharpe(r: pd.Series) -> float:
    r = pd.Series(r).dropna()
    return float(r.mean() / r.std() * np.sqrt(12)) if r.std() > 0 else np.nan


def stationary_bootstrap_sharpe_ci(r, rng, n=10000, block=6, level=0.90):
    x = np.asarray(pd.Series(r).dropna())
    T = len(x)
    p = 1.0 / block
    sr = np.empty(n)
    for b in range(n):
        idx = np.empty(T, dtype=int)
        idx[0] = rng.integers(T)
        jumps = rng.random(T) < p
        starts = rng.integers(T, size=T)
        for t in range(1, T):
            idx[t] = starts[t] if jumps[t] else (idx[t - 1] + 1) % T
        y = x[idx]
        sr[b] = y.mean() / y.std() * np.sqrt(12)
    a = (1 - level) / 2
    return float(np.quantile(sr, a)), float(np.quantile(sr, 1 - a))


# ---------- account-level (Amendment 1) ----------
CONTRACT = dict(XAUUSD=100, XAGUSD=5000, BRUSD=1000, XTIUSD=1000, XNGUSD=10000, SPXUSD=100, NASUSD=10,
                EURUSD=100000, GBPUSD=100000, USDJPY=100000, AUDUSD=100000)


def usd_notional_per_lot(sym, price):
    return CONTRACT[sym] if sym == "USDJPY" else CONTRACT[sym] * price


def usd_pnl_per_lot(sym, p0, p1):
    d = CONTRACT[sym] * (p1 - p0)
    return d / p1 if sym == "USDJPY" else d


def top_k_lots(blend, strength, sigma, price, budget, k=3, min_abs_blend=0.5):
    """Lots per market for month t (data <= t). Feasible: 0.01-lot annual USD risk <= 2 * budget."""
    lots = pd.Series(0.0, index=blend.index)
    cand = []
    for s in blend.index:
        b, sd, p = blend.get(s), sigma.get(s), price.get(s)
        if not (np.isfinite(b) and np.isfinite(sd) and np.isfinite(p)) or abs(b) < min_abs_blend or sd <= 0:
            continue
        unit = usd_notional_per_lot(s, p)
        if 0.01 * unit * sd > 2 * budget:
            continue
        st = strength.get(s)
        cand.append((abs(b), st if np.isfinite(st) else 0.0, s, unit, sd, np.sign(b)))
    cand.sort(key=lambda x: (-x[0], -x[1], x[2]))
    for ab, st, s, unit, sd, sg in cand[:k]:
        lots[s] = round_lots(sg * budget / (sd * unit))
    return lots


def stop_rule(pnl: pd.Series, hold=1, lookback=12):
    """ON for the next `hold` months iff trailing `lookback`-month sum of the always-on P&L (<= t) is > 0."""
    trail = pnl.rolling(lookback, min_periods=lookback).sum()
    on = pd.Series(np.nan, index=pnl.index)
    first = trail.first_valid_index()
    if first is None:
        return on, pd.Series(np.nan, index=pnl.index)
    i0 = pnl.index.get_loc(first)
    state = None
    for i in range(i0, len(pnl)):
        if (i - i0) % hold == 0:
            state = 1.0 if trail.iloc[i] > 0 else 0.0
        on.iloc[i] = state
    stop = on.shift(1) * pnl
    return on, stop


def calibrate_markups(long_usd_day, short_usd_day, notional, carry):
    """carry = annual financing cost a long pays before markup (r_US for metals/indices; r_quote - r_base for FX).
    Returns (m_long, m_short) with long_ann = -(carry + m_long), short_ann = carry - m_short."""
    long_ann = long_usd_day * 365.0 / notional
    short_ann = short_usd_day * 365.0 / notional
    return -long_ann - carry, carry - short_ann
