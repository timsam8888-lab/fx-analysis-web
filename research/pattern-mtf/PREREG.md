# Pre-registration: chart-pattern breakouts with a multi-timeframe trend filter

Written 2026-12-09 (Asia/Taipei) **before any return on real data was computed** (only synthetic random-walk smoke tests,
which showed no edge, win rate 36% vs 37.5% theoretical). Hash in PREREG.sha256; later changes appended and re-hashed.

## 0. User's request
No capital or lot constraints, larger drawdown acceptable. Trade classic patterns (bull/bear pennant-flag, triangle
breakout, range/consolidation breakout, wedge breakout, false breakdown reversal 破底翻 and its mirror), enter only after
the bar closes, look at the 1M/5M/15M/30M/1H/4H trends before entering, accept losses but stay flat when the failure
probability is too high.

## 1. Data
HistData.com 1-minute bars (EST clock, no DST), 2010-01 .. 2026-11, fetched and processed inside the user's Chrome:
EURUSD, GBPUSD, USDJPY, AUDUSD (fx); XAUUSD (metal); SPXUSD, NSXUSD (index); WTIUSD (energy). Bars aggregated to
5/15/30/60/240 minutes.

## 2. Rules (code: pattern_engine.mjs, runner.mjs; tests: pattern_engine.test.mjs, runner.test.mjs)
- Patterns detected on 1H bars at bar close i using bars <= i; priority pennant > triangle > wedge > squeeze_break >
  spring_sweep; one position per instrument at a time.
  - pennant/flag: pole >= 3 ATR within <= 10 bars, then 5-15 bars of consolidation with range <= 50% of the pole and no
    retrace beyond 50%; close beyond the consolidation in the pole direction.
  - triangle / wedge: fractal pivots (2 bars each side) over the prior 30 bars, regression lines through pivot highs and
    lows converging (width now < 60% of width at start); triangle = upper slope <= +0.02 ATR/bar and lower >= -0.02;
    falling wedge breaks up (long), rising wedge breaks down (short).
  - squeeze_break and spring_sweep: the user's own definitions in price-action-core.mjs (N = 12, box <= 2.5 ATR).
  - Every signal needs a bar closing in the trade direction (close > open for longs).
- Entry at the next 1H open; stop 1.5 ATR(14), target 2.5 ATR (the user's lab defaults); exit after 48 bars at the
  close otherwise; a bar touching both stop and target counts as a stop; gaps through a level fill at the open.
- Costs (round trip, futures/ECN level, price units): EURUSD 0.00006, GBPUSD 0.00008, USDJPY 0.007, AUDUSD 0.00007,
  XAUUSD 0.15, SPXUSD 0.35, NSXUSD 1.0, WTIUSD 0.03. Stress: 2x.
- Multi-timeframe trend state per TF in {1, 5, 15, 30, 60, 240} min, from the last bar CLOSED by the decision time:
  +1 if close > EMA20 and EMA20 above its value 3 bars earlier, -1 mirror, else 0; aligned = count of TFs agreeing
  with the trade direction (0-6).
- **Rule A (user's filter):** trade only if aligned >= 4.
- **Rule B (stay flat when failure is likely):** each year Y, an L2 logistic model trained on all candidate trades that
  exited before Y (patterns, the six TF states, ATR regime, hour, asset class) predicts the win probability p; trade only
  if p x 2.5/1.5 - (1 - p) - cost in R > 0.10.
- Sizing for the portfolio: risk 0.5% of fixed capital per trade (P&L = 0.005 x R), no lot rounding.

## 3. Periods
Confirmatory 2016-01-01 .. 2026-11-30 (by entry time). 2010-2015 = warm-up and Rule B training only.

## 4. Confirmatory hypotheses (Holm, m = 3, one-sided 0.05)
Statistic: mean net R per trade. Null: for every trade, a random entry bar of the same instrument, year and direction
with the same stop/target in ATR and the same cost (pre-simulated pool of all bars), 2,000 draws.
H1 all patterns unfiltered; H2 Rule A; H3 Rule B.

## 5. Verdict tiers (daily portfolio returns, weekdays, fixed capital)
- DISPROVEN: upper bound of the 90% block-bootstrap CI of annualised Sharpe < 0.2.
- Tier A: Holm p < 0.05; CI lower bound > 0; Sharpe > 0 with 2x costs; DSR > 0.95 (trials = all variants reported).
- Tier B (paper trading only): Sharpe >= 0.30; not DISPROVEN; mean R > 0 in both halves (2016-2020, 2021-2026);
  mean R > 0 in at least 3 of 4 asset classes; Sharpe > 0 with 2x costs; max drawdown < 50% (user accepts larger).
- Else NOT SUPPORTED. Win rate is reported for every set.

## 6. Exploratory
Per-pattern and per-class results, alignment thresholds 3/5/6, Rule B margins 0/0.2.

## 7. Power
With ~10 years and many trades per year, the Sharpe SE is ~0.32; per-trade mean R SE ~ 1.2/sqrt(n) (n in the
thousands -> ~0.02-0.03 R), so an edge of ~0.06 R per trade after costs would be detectable for H1.
