"""Market intraday momentum lab (pure functions). Rows = trading days with prices at 09:30, 10:00, 15:00, 15:30, 16:00 ET."""
import numpy as np
import pandas as pd


def onfh_signal(d: pd.DataFrame) -> pd.Series:
    """Previous day's 16:00 close to today's 10:00."""
    return d["p1000"] / d["p1600"].shift(1) - 1


def size_lots(d, contract, capital, risk_frac=0.0025, window=60, min_periods=40, cap_mult=5):
    """Lots for day t from last-half-hour return std over days < t; rounded to 0.01, < 0.005 -> 0, notional cap."""
    rlh = d["p1600"] / d["p1530"] - 1
    sd = rlh.rolling(window, min_periods=min_periods).std().shift(1)
    raw = capital * risk_frac / (sd * d["p1530"] * contract)
    cap = cap_mult * capital / (d["p1530"] * contract)
    raw = np.minimum(raw, cap)
    lots = raw.apply(lambda x: 0.0 if not np.isfinite(x) or x < 0.005 else round(x / 0.01) * 0.01)
    return lots.round(2)


def trade_pnl(sign, d, lots, contract, spread, comm=6.0):
    s = pd.Series(sign, index=d.index).fillna(0.0)
    held = s != 0
    gross = s * (d["p1600"] - d["p1530"]) * contract * lots
    cost = (spread * contract * lots + comm * lots) * held
    return (gross - cost).where(held, 0.0).fillna(0.0)


def sign_permutation_null(s, r, n, rng):
    s = np.asarray(s, float); r = np.asarray(r, float)
    return np.array([np.mean(rng.permutation(s) * r) for _ in range(n)])


def ann_sharpe(x):
    x = pd.Series(x).dropna()
    return float(x.mean() / x.std() * np.sqrt(252)) if x.std() > 0 else np.nan


def block_bootstrap_ci(x, rng, n=10000, block=5, level=0.90):
    x = np.asarray(pd.Series(x).dropna()); T = len(x); p = 1 / block; out = np.empty(n)
    for b in range(n):
        starts = rng.integers(T, size=T); jump = rng.random(T) < p
        idx = np.empty(T, int); idx[0] = starts[0]
        for t in range(1, T):
            idx[t] = starts[t] if jump[t] else (idx[t - 1] + 1) % T
        y = x[idx]; out[b] = y.mean() / y.std() * np.sqrt(252)
    a = (1 - level) / 2
    return float(np.quantile(out, a)), float(np.quantile(out, 1 - a))
