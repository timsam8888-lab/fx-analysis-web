"""Gold calendar-effect lab: pure functions used by the 2026-12-08 study (see PREREG.md).

All tests compare a rule against a matched random-exposure null (same count of windows/months,
drawn from the same period), so gold's own drift cannot pass as a calendar effect.
"""
from itertools import combinations

import numpy as np
import pandas as pd


def tom_windows(px: pd.Series, e: int = -3, x: int = 2) -> pd.DataFrame:
    """Turn-of-month windows. Entry at close of trading day e (-1 = last TD of previous month),
    exit at close of trading day x (+1 = first TD of the month). Returns log return per month."""
    idx = px.index
    per = idx.to_period("M")
    starts = np.flatnonzero(np.r_[True, per[1:] != per[:-1]])
    out = []
    for s in starts:
        i_in = s + e if e < 0 else s + e - 1
        i_out = s + x - 1
        if i_in < 0 or i_out >= len(px):
            continue
        out.append((idx[s], float(np.log(px.iloc[i_out] / px.iloc[i_in])), i_in, i_out))
    return pd.DataFrame(out, columns=["month", "r", "i_in", "i_out"]).set_index("month")


def random_window_null(px, n_win, length, lo, hi, draws=10000, seed=20261208):
    """Mean log return of n_win random windows of `length` trading days starting in [lo, hi-length]."""
    rng = np.random.default_rng(seed)
    lr = np.log(np.asarray(px, dtype=float))
    pos = np.arange(lo, hi - length + 1)
    starts = rng.choice(pos, size=(draws, n_win))
    return (lr[starts + length] - lr[starts]).mean(1)


def eb_shrunk(train: pd.Series):
    """James-Stein / normal-normal shrinkage of calendar-month means toward the grand mean."""
    g = train.mean()
    mk = train.groupby(train.index.month).mean()
    nk = train.groupby(train.index.month).size()
    s2 = train.var(ddof=1)
    tau2 = max(0.0, mk.var(ddof=1) - np.mean(s2 / nk))
    b = tau2 / (tau2 + s2 / nk)
    return g + b * (mk - g), tau2


def eb_walk_forward(r: pd.Series, first_year: int, fin_m: float) -> pd.Series:
    """Each year y: fit on months before y only; hold month k iff shrunk mean > monthly financing."""
    pos = pd.Series(0.0, index=r.index)
    for y in range(first_year, r.index.year.max() + 1):
        tr = r[r.index.year < y]
        te = r.index[r.index.year == y]
        sh, _ = eb_shrunk(tr)
        pos[te] = [1.0 if sh[m] > fin_m else 0.0 for m in te.month]
    return pos


def month_test(r: pd.Series, months, draws=10000, seed=20261208) -> dict:
    """Selected calendar months vs random equal-count months (p) and rank among all same-size month sets."""
    rng = np.random.default_rng(seed)
    sel = r[r.index.month.isin(months)]
    oth = r[~r.index.month.isin(months)]
    null = np.array([r.values[rng.choice(len(r), len(sel), replace=False)].mean() for _ in range(draws)])
    p = (1 + (null >= sel.mean()).sum()) / (draws + 1)
    vals = [r[r.index.month.isin(c)].mean() for c in combinations(range(1, 13), len(months))]
    rank = 1 + sum(v > sel.mean() for v in vals)
    return dict(n=len(sel), sel=sel.mean(), other=oth.mean(), diff=sel.mean() - oth.mean(),
                p_rand=p, rank=rank, n_sets=len(vals))
