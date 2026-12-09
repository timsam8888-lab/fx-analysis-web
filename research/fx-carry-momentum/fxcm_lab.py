"""FX carry / momentum lab for the 2026-12-08 study (see PREREG.md).

Conventions: monthly DataFrames are indexed by pandas monthly Periods, columns = currencies.
Weights at the end of month t earn the excess return of month t+1 (ret is indexed by the month the return is earned).
"""
import numpy as np
import pandas as pd


# ---------------- portfolio construction ----------------
def xs_weights(sig: pd.DataFrame, n=3, min_n=7, tie=0.0) -> pd.DataFrame:
    """Long top-n / short bottom-n by signal, ±1/n each. Flat if fewer than min_n currencies have a signal.
    tie: a held currency keeps its side unless beaten by more than `tie` (signal units); then alphabetical."""
    cols = list(sig.columns)
    out = pd.DataFrame(0.0, index=sig.index, columns=cols)
    prev = pd.Series(0.0, index=cols)
    for t, row in sig.iterrows():
        avail = row.dropna()
        if len(avail) < min_n:
            prev = pd.Series(0.0, index=cols)
            continue
        score = avail + tie * np.sign(prev.reindex(avail.index).fillna(0.0))
        frame = pd.DataFrame({"s": score, "name": score.index})
        longs = frame.sort_values(["s", "name"], ascending=[False, True]).index[:n]
        shorts = frame.sort_values(["s", "name"], ascending=[True, True]).index[:n]
        w = pd.Series(0.0, index=cols)
        w[list(longs)] = 1.0 / n
        w[list(shorts)] = -1.0 / n
        out.loc[t] = w
        prev = w
    return out


def portfolio_returns(w: pd.DataFrame, ret: pd.DataFrame, cost_bp=3.0):
    """Net monthly return (indexed by the month earned) and the turnover paid at each rebalance."""
    w = w.reindex(columns=ret.columns).fillna(0.0)
    ret = ret.reindex(w.index)
    gross = (w.shift(1) * ret).sum(axis=1).iloc[1:]
    turnover = (w - w.shift(1).fillna(0.0)).abs().sum(axis=1).iloc[:-1]
    net = gross.values - turnover.values * cost_bp * 1e-4
    return pd.Series(net, index=gross.index), pd.Series(turnover.values, index=gross.index)


def _switch_months(w: pd.DataFrame) -> np.ndarray:
    sides = np.sign(w.values)
    sw = np.ones(len(w), dtype=bool)
    sw[1:] = (sides[1:] != sides[:-1]).any(axis=1)
    return sw


def spell_matched_null_books(w: pd.DataFrame, n=3, draws=1000, seed=0, avail=None):
    """Random n-long/n-short books redrawn only on the rule's switch months; gross scale copied from the rule each month."""
    rng = np.random.default_rng(seed)
    cols = np.array(w.columns)
    av = (avail.reindex(index=w.index, columns=w.columns).fillna(False).values
          if avail is not None else np.ones(w.shape, dtype=bool))
    scale = w.abs().sum(axis=1).values / 2.0
    sw = _switch_months(w)
    books = []
    for _ in range(draws):
        cur = np.zeros(len(cols))
        arr = np.zeros(w.shape)
        for t in range(len(w)):
            if scale[t] == 0:
                cur = np.zeros(len(cols))
            elif sw[t] or not cur.any():
                pick = rng.permutation(np.flatnonzero(av[t]))
                cur = np.zeros(len(cols))
                cur[pick[:n]] = 1.0 / n
                cur[pick[n:2 * n]] = -1.0 / n
            arr[t] = cur * (scale[t] if scale[t] else 0.0)
        books.append(pd.DataFrame(arr, index=w.index, columns=cols))
    return books


def spell_matched_null_means(w, ret, n=3, draws=10000, cost_bp=3.0, seed=0, avail=None, window=None):
    """Mean net return of spell-matched random books, each charged the RULE's turnover cost."""
    _, rule_turn = portfolio_returns(w, ret, cost_bp)
    rng = np.random.default_rng(seed)
    cols = list(w.columns)
    W = w.reindex(columns=ret.columns).fillna(0.0)
    R = ret.reindex(W.index).reindex(columns=W.columns).values
    av = (avail.reindex(index=W.index, columns=W.columns).fillna(False).values
          if avail is not None else ~np.isnan(R) | True)
    scale = W.abs().sum(axis=1).values / 2.0
    sw = _switch_months(W)
    months = W.index[1:]
    mask = np.ones(len(months), dtype=bool) if window is None else np.asarray(window(months))
    cost = rule_turn.values * cost_bp * 1e-4
    Rn = np.nan_to_num(R)
    out = np.empty(draws)
    k = len(cols)
    for d in range(draws):
        cur = np.zeros(k)
        g = np.zeros(len(W) - 1)
        for t in range(len(W) - 1):
            if scale[t] == 0:
                cur = np.zeros(k)
            elif sw[t] or not cur.any():
                pick = rng.permutation(np.flatnonzero(av[t]))
                cur = np.zeros(k)
                cur[pick[:n]] = 1.0 / n
                cur[pick[n:2 * n]] = -1.0 / n
            g[t] = (cur * scale[t] * Rn[t + 1]).sum()
        out[d] = (g - cost)[mask].mean()
    return out


# ---------------- overlays ----------------
def _month_end_dates(daily_index: pd.DatetimeIndex, months: pd.PeriodIndex):
    s = pd.Series(daily_index, index=daily_index.to_period("M"))
    last = s.groupby(level=0).max()
    return last.reindex(months)


def vol_scale(w: pd.DataFrame, daily_ret: pd.DataFrame, window=63, target=0.10, cap=2.0) -> pd.DataFrame:
    """Scale each month's weights by min(cap, target / realised vol of those weights over the past `window` days)."""
    ends = _month_end_dates(daily_ret.index, w.index)
    D = daily_ret.reindex(columns=w.columns)
    pos = {d: i for i, d in enumerate(D.index)}
    out = w.copy() * 0.0
    for t in w.index:
        d = ends.get(t)
        if pd.isna(d) or w.loc[t].abs().sum() == 0:
            continue
        i = pos[d]
        if i + 1 < window:
            continue
        x = D.iloc[i + 1 - window:i + 1].fillna(0.0).values @ w.loc[t].values
        sig = x.std(ddof=1) * np.sqrt(252)
        if sig > 0:
            out.loc[t] = w.loc[t] * min(cap, target / sig)
    return out


def crash_flags(daily_ret: pd.DataFrame, months: pd.PeriodIndex, window=21, pct=0.8, min_months=60) -> pd.Series:
    """True where cross-currency mean realised vol (past `window` days) exceeds the pct-quantile of its own history to date."""
    ends = _month_end_dates(daily_ret.index, months)
    rv = daily_ret.rolling(window, min_periods=max(10, window * 2 // 3)).std() * np.sqrt(252)
    fx = rv.mean(axis=1)
    vals = fx.reindex(ends.values).values
    flags, hist = [], []
    for v in vals:
        if np.isnan(v):
            flags.append(False); continue
        flags.append(len(hist) >= min_months and v > np.quantile(hist, pct))
        hist.append(v)
    return pd.Series(flags, index=months)


def ts_weights(ret: pd.DataFrame, daily_ret: pd.DataFrame, avail: pd.DataFrame, lookback=12, target=0.10, cap=2.0, min_n=7):
    """Time-series momentum: sign of past `lookback`-month excess return, each leg vol-scaled, 1/N weights."""
    mom = ret.rolling(lookback, min_periods=lookback).sum()
    ends = _month_end_dates(daily_ret.index, ret.index)
    rv = daily_ret.rolling(63, min_periods=40).std() * np.sqrt(252)   # holidays leave gaps in daily data
    out = pd.DataFrame(0.0, index=ret.index, columns=ret.columns)
    for t in ret.index:
        a = avail.loc[t] & mom.loc[t].notna()
        d = ends.get(t)
        if a.sum() < min_n or pd.isna(d):
            continue
        vol = rv.loc[d].reindex(ret.columns)
        lev = np.minimum(cap, target / vol)
        w = np.sign(mom.loc[t]) * lev / a.sum()
        out.loc[t] = w.where(a, 0.0).fillna(0.0)
    return out


# ---------------- machine learning layer ----------------
def zscore_cs(df: pd.DataFrame) -> pd.DataFrame:
    return df.sub(df.mean(axis=1), axis=0).div(df.std(axis=1, ddof=0).replace(0, np.nan), axis=0)


def ridge_walk_forward(features: dict, ret: pd.DataFrame, first_year=1990, alpha=1.0):
    """Yearly refit on (features_t -> ret_{t+1}) pairs whose return month is before the year; predicts each month of the year."""
    from sklearn.linear_model import Ridge
    Z = {k: zscore_cs(v) for k, v in features.items()}
    names = list(Z)
    idx = ret.index
    stacked = []
    for i in range(len(idx) - 1):
        t, t1 = idx[i], idx[i + 1]
        X = np.column_stack([Z[k].loc[t].values for k in names])
        y = ret.loc[t1].values
        for j, c in enumerate(ret.columns):
            stacked.append((t, t1, c, X[j], y[j]))
    preds = pd.DataFrame(np.nan, index=idx, columns=ret.columns)
    for year in range(first_year, idx[-1].year + 1):
        train = [(x, y) for (t, t1, c, x, y) in stacked if t1.year < year and np.all(np.isfinite(x)) and np.isfinite(y)]
        if len(train) < 200:
            continue
        Xtr = np.array([a for a, _ in train]); ytr = np.array([b for _, b in train])
        model = Ridge(alpha=alpha).fit(Xtr, ytr)
        for t in idx[idx.year == year]:
            X = np.column_stack([Z[k].loc[t].values for k in names])
            ok = np.all(np.isfinite(X), axis=1)
            p = np.full(len(ret.columns), np.nan)
            if ok.any():
                p[ok] = model.predict(X[ok])
            preds.loc[t] = p
    return preds
