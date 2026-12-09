# Pre-registration: out-of-sample IBS test on non-US equity indices

Written 2026-12-09 (Asia/Taipei) **before any return on these indices was computed** (synthetic-noise test only). Hash in
PREREG.sha256 (with ibs_intl.mjs); later changes appended and re-hashed.

## 0. Purpose
research/ibs found that buying S&P 500 / Nasdaq 100 when IBS < 0.2 passed its pre-registered tiers (2016-2026). None of the
seven indices below were used in that work, so applying the **identical rule** to them is an out-of-sample test of whether
the effect is general or specific to US indices. No rule, threshold or holding period is changed.

## 1. Data
HistData 1-minute bars (EST clock, UTC-5 fixed), 2010-01 .. 2026-11, fetched and processed in the user's Chrome:
GRXEUR (DAX), FRXEUR (CAC 40), ETXEUR (Euro Stoxx 50), UKXGBP (FTSE 100), JPXJPY (Nikkei 225), AUXAUD (ASX 200),
HKXHKD (Hang Seng). Rows sorted and duplicate timestamps dropped.

## 2. Rule (code: ibs_intl.mjs + ../ibs/ibs_engine.mjs; tests: ibs_intl.test.mjs)
- Local cash sessions: Frankfurt/Paris/Euro Stoxx 09:00-17:30 CET/CEST; London 08:00-16:30 UK time; Tokyo 09:00-15:00 JST
  (15:30 from 2024-11-05); Sydney 10:00-16:00 (AU summer time); Hong Kong 09:30-16:00 HKT. EU and AU summer-time rules applied.
- IBS = (C - L)/(H - L) over bars from the open to 6 minutes before the close; C = close of that last bar. Trade price =
  last bar before the close. Long if IBS < 0.2; exit at the next trading day's trade price; skip if > 4 days later.
- Risk units and portfolio exactly as research/ibs (sigma = std of prior 20 daily returns; 1% daily-vol weight, cap 5x).
- Costs round trip (index points): DAX 2.0, CAC 1.0, Euro Stoxx 1.0, FTSE 1.0, Nikkei 10, ASX 1.0, Hang Seng 4.0
  (about 0.5-3 bp). Financing not modelled (local rates minus dividends are small for one-night holds); 2x cost stress.

## 3. Confirmatory hypotheses (Holm, m = 2, one-sided 0.05); statistic = mean u per long trade, all 7 indices pooled
- H1: 2010-01 .. 2026-11 (whole sample; all of it is out-of-sample for these markets).
- H2: 2016-01 .. 2026-11 (the US study's window).
- Null: random-day draws with the same number of long trades per (index, year), 5,000 draws.

## 4. Verdict
- REPLICATED (strong): Holm p < 0.05 for H1, Sharpe 90% CI lower bound > 0, Sharpe > 0 at 2x cost, mean u > 0 in >= 5 of 7 indices.
- PARTLY REPLICATED: mean u above the null and > 0 in >= 4 of 7 indices, but the strong criteria not all met.
- NOT REPLICATED: otherwise (then the US result is treated as possibly US-specific or chance).
Expected in advance: weaker than the US (no US option-dealer flows, different investor base); Europe's three indices are
highly correlated, so they count as one region in interpretation.

## Deviation 1 (2026-12-09, before any result was inspected)
HistData returns empty files for ETXEUR (Euro Stoxx 50) from 2019-03 onward, so that index covers 2010-11 .. 2019-02 only.
One GRXEUR month (2026-05) failed to download on the first pass (network); DAX was re-run with up to 3 retries per file.
The first run (2026-12-09 ~14:30) was lost when the user's computer shut down; nothing from it was read.

---
## Results record (2026-12-09 ~17:50, appended after the run; rules above unchanged)
Locked code verified in the page (ibs_intl.mjs a8768230, PREREG 23e4bb1f, ibs_engine.mjs 06a9d867). DAX re-run with retries (27/27 files).
- H1 pooled 2010-2026: n 5,239 long trades, hit 53.0%, mean u -0.046 (null +0.007), p 0.97 (Holm 1); Sharpe -0.45,
  90% CI [-0.82, -0.04]; 2x cost Sharpe -0.71; positive years 7/17.
- H2 pooled 2016-2026: n 3,402, hit 53.3%, mean u -0.037 (null +0.025), p 0.93 (Holm 1); Sharpe -0.35, CI [-0.82, 0.16]; years 4/11.
- By index 2010-2026 (mean u, hit): DAX -0.112 (51.6%), CAC -0.061 (52.9%), Euro Stoxx -0.097 (49.6%, to 2019-02), FTSE -0.097 (52.1%),
  Hang Seng -0.031 (53.6%), Nikkei +0.010 (54.9%), ASX +0.034 (54.6%). Positive in 2 of 7.
- Mean cost 0.027 u; before costs mean u -0.019. Average winning day +0.83 sigma vs losing day -0.97 sigma.
**Verdict: NOT REPLICATED.** The US IBS result does not generalise to non-US indices; treat it as possibly US-specific or chance.
