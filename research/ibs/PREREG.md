# Pre-registration: IBS (internal bar strength) daily mean reversion

Written 2026-12-09 (Asia/Taipei) **before any return on real data was computed** (synthetic-noise test only). Hash in
PREREG.sha256 (includes ibs_engine.mjs); later changes appended and re-hashed.

## 0. Source of the idea
User asked for ways to read market sentiment from candles alone. Of the methods found (close location / IBS, shadow
lengths, classic candlestick patterns, NR4/NR7, VIX candle shadows), IBS had the most consistent evidence: low IBS
(close near the day's low) tends to be followed by a rise the next day, high IBS by a fall, mainly in equity indices.

## 1. Data
HistData 1-minute bars (EST clock, converted to New York time with US DST), 2010-01 .. 2026-11, fetched and processed
in the user's Chrome. Index: SPXUSD, NSXUSD. FX/metal: EURUSD, GBPUSD, USDJPY, AUDUSD, XAUUSD.

## 2. Daily bars and rule (code: ibs_engine.mjs; tests: ibs_engine.test.mjs)
- Index day = 09:30-16:00 ET. IBS = (C - L)/(H - L) from bars starting 09:30-15:54; C = close of the 15:54 bar.
  Trade price P = close of the last bar before 16:00 (enter at the close, exit at the next day's close).
- FX/gold day = 17:00 (previous day) - 17:00 ET. IBS from bars 17:00-16:49; trade price = last bar before 16:55.
- Long if IBS < 0.2, short if IBS > 0.8, hold to the next trading day's trade price. Skip if the next day is > 4 days later.
- Risk units: u = side x (P_next/P - 1)/sigma - cost/(P x sigma) - side x financing/sigma, sigma = std of the prior 20
  daily returns (days before t only).
- Costs round trip (futures/ECN level): SPX 0.35, NAS 1.0 index points; XAU 0.15; EURUSD 0.00006, GBPUSD 0.00008,
  USDJPY 0.007, AUDUSD 0.00007. Stress 2x.
- Index financing (futures carry): (US 3M yearly mean - 1.5% dividend)/365 x calendar days held; longs pay, shorts earn.
  FX/gold financing ignored (one-day holds, small).
- Portfolio: each trade weight = 1% daily-vol target / sigma (cap 5x), P&L booked on exit day; no lot rounding.

## 3. Periods
Confirmatory 2016-01-01 .. 2026-11-30 (signal day). 2010-2015 replication only.

## 4. Confirmatory hypotheses (Holm, m = 3, one-sided 0.05); statistic = mean u per trade
- H1: index long on IBS < 0.2 (SPX + NAS).
- H2: index short on IBS > 0.8 (SPX + NAS).
- H3: FX + gold, both sides.
- Null: random-day draws with the same number of trades per (instrument, year, side), u computed for that side
  (keeps drift, volatility regime and cost), 5,000 draws.

## 5. Verdict tiers (portfolio daily returns)
- DISPROVEN: upper bound of 90% block-bootstrap CI of annualised Sharpe < 0.2.
- Tier A: Holm p < 0.05; CI lower bound > 0; Sharpe > 0 at 2x cost.
- Tier B (paper trading only): Sharpe >= 0.30; not DISPROVEN; mean u > 0 in both halves (2016-2020, 2021-2026);
  mean u > 0 for each index (H1/H2) or for >= 3 of 5 instruments (H3); Sharpe > 0 at 2x cost; max drawdown < 50%.

## 6. Power
IBS < 0.2 occurs on roughly 15-20% of days -> ~80-100 index trades/yr per hypothesis, ~900-1,100 in 10.9 years; SE of
mean u ~ 1/sqrt(1000) = 0.03, so an edge of ~0.08 risk units per trade would be detected. Expected in advance: H1
most likely to work (equity long drift plus reversal); H2 fights the drift; H3 has weak prior evidence.

---
## Results record (2026-12-09, appended after the run; rules above unchanged)
Run in the user's Chrome with the locked code (page copies' SHA-256: ibs_engine.mjs 06a9d867, PREREG 02bdba41, runner.mjs 89f7699d).
Duplicate 1-minute timestamps dropped as in the pattern study (e.g., SPX 425, NAS 1,018, XAU 2,456 rows).
Confirmatory 2016-01 .. 2026-11:
- **H1 index long, IBS < 0.2: n 956 (88/yr), hit 57.6%, mean u +0.165 (null +0.035), p 0.0006, Holm 0.0018. Sharpe 0.84,
  90% CI [0.44, 1.28], 12.5%/yr at 1% daily-vol per trade, max drawdown -22.9%, Sharpe at 2x cost 0.78; halves +0.180 / +0.154;
  SPX +0.137 (n 476, hit 55.9%), NAS +0.192 (n 480, hit 59.4%). -> Tier A met (Holm p < 0.05, CI lower > 0, 2x cost > 0); Tier B met.**
- H2 index short, IBS > 0.8: n 1,733, mean u -0.072 (null -0.076), p 0.44; Sharpe -0.61, CI [-1.13, -0.09] -> DISPROVEN.
- H3 FX + gold both sides: n 7,110, mean u +0.011 (null -0.022), p 0.009, Holm 0.018; Sharpe 0.18, CI [-0.31, 0.65], 2x cost -0.07;
  XAU negative -> NOT SUPPORTED (fails CI and Sharpe >= 0.30).
Audit (exploratory): independent recomputation of H1 mean u = engine (0.1647); by year H1 positive in 8 of 11 years
(negative 2018 -0.107, 2021 -0.102, 2022 -0.012); replication 2010-2015 weaker: n 440, mean u +0.046, hit 52.7%;
with MT5 Pro CFD costs (spread 0.5/1.5, swap -130.731/-48.756 USD per lot per night) mean u +0.100.
Caveat: across all studies run today about 20 hypotheses were tested; H1's raw p 0.0006 would still pass a Bonferroni
correction for 20 (0.012).
