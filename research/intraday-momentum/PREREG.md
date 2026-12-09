# Pre-registration: market intraday momentum on S&P 500 / Nasdaq 100 CFDs (MT5 Pro)

Written 2026-12-09 (Asia/Taipei) **before any strategy return was computed**. Data download (HistData 1-minute
SPXUSD / NSXUSD via the user's Chrome) was running while this was written; only file sizes and row formats were seen.
Hash in PREREG.sha256; later changes appended as dated amendments.

## 0. Why this candidate
Searched for strategies that avoid the three failure causes of earlier studies (swap markup, 0.01-lot rounding,
monthly low power). Gao, Han, Li & Zhou (JFE 2018; SPY 1993-2013): the return from the previous close to 10:00 ET
predicts the last half-hour return (15:30-16:00 ET). Replicated in 16 developed markets; linked to option-dealer gamma
hedging (Baltussen, Da, Lammers & Martens, JFE 2021). Intraday -> no swap; ~250 trades/yr -> more power.

## 1. Data
- HistData.com 1-minute bars, SPXUSD (S&P 500) and NSXUSD (Nasdaq 100, proxy for MT5 NASUSD), 2010-01 .. 2026-11,
  timestamps EST without DST, converted to New York time with US DST rules.
- Per trading day: P(t) = close of the last 1-minute bar starting in [t-10 min, t-1 min] (else open of bar t), at
  t = 09:30, 10:00, 15:00, 15:30, 16:00 ET. Days missing any of these are dropped.

## 2. Strategy (fixed)
- Signal: r_ONFH = P(10:00 today) / P(16:00 previous trading day) - 1.
- Trade: at 15:30 ET take sign(r_ONFH) (long if > 0, short if < 0, flat if 0); exit at 16:00 ET. Same day, no overnight.
- Sizing (capital fixed at **5,000 USD**, the user's latest choice; 3,000 reported as a sensitivity): each index sized
  so that its expected last-half-hour P&L std = 0.25% of capital (12.5 USD), using the std of the last-half-hour
  return over the previous 60 trading days (min 40); lots = round to 0.01 (< 0.005 -> 0); notional cap 5x capital.
  Contract: SPXUSD 100 x index per lot, NASUSD 10 x index per lot.
- Costs per round trip: full spread (SPX 0.5, NAS 1.5 index points; provisional, not observed) x contract x lots
  + 6 USD per lot commission. Stress: 2x spread. No swap.

## 3. Periods
- **Confirmatory: 2015-01-02 .. 2026-11-30** (after the paper's SSRN circulation in 2014).
- Replication only: 2010-2014.

## 4. Confirmatory hypotheses (Holm, m = 3, one-sided alpha 0.05)
- H1: combined book (SPX + NAS) mean daily net P&L > sign-permutation null.
- H2: SPX alone; H3: NAS alone (same test).
- Null: the day's signs randomly permuted across days within the confirmatory period (10,000 draws): keeps the long
  fraction and the realised last-half-hour returns, destroys the link between the morning and the close (controls for
  upward drift).

## 5. Verdict tiers (combined book, 5,000 USD)
- DISPROVEN: upper bound of the 90% CI of annualised net Sharpe (sqrt(252) scaling) < 0.2 (stationary block bootstrap,
  mean block 5 days, 10,000 draws).
- Tier A: Holm p(H1) < 0.05; CI lower bound > 0; Deflated Sharpe > 0.95 counting all variants run; net positive with
  2x spread.
- Tier B (forward paper trading only): net Sharpe >= 0.30; not DISPROVEN; positive mean in both halves (2015-2020,
  2021-2026); Sharpe > 0 for SPX and for NAS separately; positive mean with 2x spread; max drawdown < 35% of 5,000.
- Else NOT SUPPORTED.

## 6. Exploratory (not scored)
- Add the 15:00-15:30 return as a second signal (Gao et al.); trade only when |r_ONFH| is above its trailing median;
  exclude US early-close days; 3,000 USD capital; replication 2010-2014; per-year results.

## 7. Power (before data)
Annualised Sharpe SE ~ 1/sqrt(years) = 1/sqrt(11.9) = 0.29. One-sided 5% power at true Sharpe 0.3 / 0.5 / 0.8:
~22% / 46% / 83% (strictest Holm level 0.017: ~11% / 30% / 68%). The original paper's timing strategy is reported
near Sharpe 1 before costs; half of that after decay and costs gives roughly even odds of a confirmatory pass.

---
## Results record (2026-12-09, appended after the run; rules above unchanged)
Data: HistData 1-minute SPXUSD 3,917 days / NSXUSD 3,905 days (2010-11-15 .. 2026-11-13), downloaded and reduced to the five
daily prices inside the user's Chrome (in memory, no file saved). Because moving ~380 KB of rows out of the browser was
impractical, the pre-registered computation was run in the page in JavaScript (same rules as intraday_lab.py; the Python
lab and its 4 tests were written alongside, not used for the run).
- Confirmatory 2015-01-02 .. 2026-11-13, combined book at 5,000 USD, 2,903 days: mean -2.45 USD/day (-12.4%/yr),
  Sharpe -1.40, 90% CI [-1.98, -0.85] -> **DISPROVEN** (upper < 0.2). Max drawdown -7,192 USD (fixed capital).
- Gross (before costs) +1,318 USD vs costs 8,437 USD. Timing edge 0.75 bp per trade before costs (2015-2026), 0.00 bp in
  2010-2014; round-trip cost ~1.6 bp (SPX) / ~1.9 bp (NAS). Commission alone (0.60 USD/day) exceeds gross P&L (0.45 USD/day).
- Sign-permutation p: H1 0.12, H2 0.23, H3 0.17 (Holm 0.36 each). SPX Sharpe -1.18, NAS -1.45; halves -1.85 / -0.85;
  2x spread Sharpe -2.71.
- Verdict: DISPROVEN. Do not trade.
