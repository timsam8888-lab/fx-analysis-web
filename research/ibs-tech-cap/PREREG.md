# Pre-registration: IBS long on 5 US tech ETFs, portfolio with a gross-exposure cap

Written, hashed and pushed to GitHub BEFORE any return from this study is computed.

## 0. Why this study, and the selection-bias problem it must avoid

`research/ibs-etf-screen` ranked 103 ETFs by mean IBS edge over 2016-01-01..2026-11-30.
The five strongest US tech/semiconductor ETFs were QQQ, SMH, XLK, SOXX, VGT. They were
**picked using 2016-2026 data**, so testing them again on 2016-2026 would only confirm the
selection (circular). The confirmatory test therefore uses data the selection never saw:

- **Confirmatory window: 2005-01-01 .. 2015-12-31** (all five ETFs trade over the whole
  window: XLK 1998, QQQ 1999, SMH 2000, SOXX 2001, VGT 2004). This window includes the
  2008-09 crash, so it is also a stress test.
- 2016-01-01 .. 2026-11-30 is reported as **in-sample, descriptive only** (not evidence).

That study also found that independently sizing every position (1% daily-vol target,
up to 5x each) and summing them, with no portfolio budget, gives meaningless drawdowns
when correlated names fire together. This study adds a portfolio-level cap.

## 1. Universe (fixed)

QQQ, SMH, XLK, SOXX, VGT. Daily OHLC from the Yahoo Finance chart API
(`query1.finance.yahoo.com/v8/finance/chart/<SYM>?period1=915148800&period2=1800000000&interval=1d`).
Known data caveat stated in advance: SMH before Dec 2011 was the Merrill Lynch
Semiconductor HOLDRS trust (same ticker, different structure); kept, not excluded.

## 2. Signal and trade (unchanged from research/ibs and research/ibs-etf-screen)

- `IBS_t = (Close_t - Low_t)/(High_t - Low_t)`; long at Close_t when `IBS_t < 0.20`,
  exit at Close_{t+1}. Long only. Gap to next bar > 4 calendar days: skip.
- `sig` = sample stdev of the trailing 20 close-to-close returns (days before t).
- Risk unit per trade: `u = raw/sig - (cost_bps/10000)/sig`, `raw = Close_{t+1}/Close_t - 1`.
- Cost 3 bp round trip; stress test at 6 bp (2x).
- Same disclosed idealization: entry at the closing print used for the signal.
- Code: `trades()` from `research/ibs-etf-screen/etf_engine.mjs`, unmodified.

## 3. Portfolio with gross-exposure cap (the new part)

For each signal day t, take the trades entered at Close_t:
- raw weight `w_i = min(0.01/sig_i, 5)` (same as before);
- if `sum_i w_i > G`, scale every weight by `G / sum_i w_i`, with **G = 2.0**
  (gross exposure never above 200% of capital);
- day return booked on the exit day = `sum_i w_i * (raw_i - cm*cost_bps/10000)`,
  cm = 1 (base) or 2 (stress).
- Equity is the running sum of daily returns (non-compounded), as in prior studies.

G = 2.0 is chosen in advance, not tuned; it is about what a margin account
(Reg-T overnight 2:1) or a modest MT5 CFD leverage allows.

## 4. Hypothesis and thresholds (single hypothesis, m = 1)

**H1**: in 2005-01-01..2015-12-31 (signal day in window), the capped portfolio has a
positive edge.

- **Tier A (must pass both)**: random-day null p < 0.05 for mean u (5000 draws, same
  construction as before: same ETF, same year, same trade count, long side); AND the
  90% stationary block-bootstrap CI (block 10, 4000 draws) of the capped portfolio's
  annualized Sharpe excludes 0.
- **Tier B (all must pass)**: Sharpe at 2x cost > 0; both halves positive
  (2005-2010 and 2011-2015, mean u); max drawdown of the capped portfolio no worse
  than -35% of capital; at least 4 of 5 ETFs with positive mean u.

Verdict wording fixed in advance: Tier A+B = SUPPORTED; Tier A only = WEAK;
Tier A fails = NOT SUPPORTED.

## 5. Also reported (descriptive, not tests)

Per-ETF n / hit / mean u; average and maximum gross exposure; share of signal days the
cap binds; the same numbers for 2016-2026 labelled IN-SAMPLE; QQQ-alone capped
portfolio for comparison.

## 6. Execution

Engine `tech_cap.mjs` + tests `tech_cap.test.mjs` (TDD), pushed with this file before the
run. The run happens in the user's Chrome on the Yahoo origin, importing the pushed modules
from jsDelivr pinned to the pushing commit, with SHA-256 of each loaded file checked against
the local files.

## 7. Deviations (append-only)

None. Run in Chrome on 2026-12-09 from jsDelivr pinned to commit 2faeaca989f5; SHA-256
prefixes of all five loaded files (PREREG.md, tech_cap.mjs, etf_engine.mjs, runner.mjs,
pattern_engine.mjs) matched the local files before the run. Data: QQQ 6,981 bars from
1999-03-10, SMH 6,668 from 2000-06-05, SOXX 6,389 from 2001-07-13, VGT 5,710 from
2004-01-30, XLK 7,026 from 1999-01-04, all to 2026-12-08.

## 8. Results

**Confirmatory, 2005-01-01..2015-12-31 (out of sample w.r.t. the selection):**
n = 2,913 trades on 924 signal days, hit 53.2%, mean u +0.0447 (null -0.0004),
p = 0.0106. Capped portfolio: Sharpe 0.586, 90% CI [0.116, 1.038], Sharpe at 2x cost
0.393, annual return +12.6% (non-compounded), max drawdown -45.7%. Average gross
exposure 1.65; the G = 2 cap bound on 57.8% of signal days (the five ETFs usually fire
together). Halves: 2005-2010 mean u +0.0771, 2011-2015 +0.0018. Per ETF: XLK +0.107,
QQQ +0.059, SMH +0.044, VGT +0.043, SOXX -0.021.

- Tier A: p 0.0106 < 0.05 PASS; Sharpe CI excludes 0 PASS -> **Tier A passes.**
- Tier B: 2x-cost Sharpe > 0 PASS; both halves positive PASS (second half only just);
  max drawdown -45.7% vs limit -35% **FAIL**; 4 of 5 ETFs positive PASS.
  -> **Tier B fails** (drawdown).

**Verdict (wording fixed in §4): WEAK** — a real but small edge out of sample, with a
drawdown beyond the pre-set tolerance and almost no edge in 2011-2015.

**In-sample 2016-01-01..2026-11-30 (descriptive only; the period the ETFs were picked
from):** n = 2,578, hit 60.4%, mean u +0.2018, Sharpe 1.261, CI [0.836, 1.701], 2x-cost
Sharpe 1.135, annual +33.4%, max drawdown -30.9%. Per-ETF mean u reproduces the
research/ibs-etf-screen table exactly (QQQ 0.2215, SMH 0.2125, XLK 0.1990, SOXX 0.1932,
VGT 0.1843), a consistency check on the code. Out of sample the mean edge is about 4.5x
smaller than in sample: most of the 2016-2026 strength is selection, not a stable effect.

**QQQ alone, capped (descriptive):** 2005-2015 Sharpe 0.334, CI [-0.146, 0.828],
p 0.135, max drawdown -22.9%; 2016-2026 Sharpe 1.118, max drawdown -10.4%. The 5-ETF
basket out of sample beat QQQ alone, but at twice the drawdown, because the cap lets
gross exposure reach 2x on days when all five fire.
