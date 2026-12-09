# Pre-registration: complements to the US index IBS long rule (research/ibs-combo)

Written 2026-12-10 (Asia/Taipei) **before any return of the variants below was computed.** Hashed (PREREG.sha256,
incl. combo_engine.mjs and run.mjs) and pushed to GitHub before the run. Later changes are appended as dated deviations.

## 0. Why, and how the candidates were chosen
User request: find a strategy that complements IBS (mentions VIX, buying pullbacks in an uptrend, basic patterns),
judged by a strict and a lenient test. Inputs: `LESSONS.md` (all earlier studies in this repo) and an LLM Council
(5 advisors + 5 anonymous peer reviews, `COUNCIL_SYNTHESIS.md`). The council rejected two of the four draft candidates
(next-day intraday = a decomposition, not a candidate; VIX-spike entry = rare, clustered, multi-night swap) and changed
the test: C1 and C2 are **filters that replace the baseline**, judged by whether the trades they keep beat the trades
they remove. Mechanical chart patterns are not tested again (DISPROVEN in research/pattern-mtf).

## 1. Data and baseline (unchanged code)
- HistData 1-minute SPXUSD and NSXUSD, 2010-11-14 .. 2026-11-13 (EST clock -> New York time with US DST, as in
  research/ibs). NSXUSD 2026-08 is missing in the supplied files. Duplicate timestamps dropped.
- Daily bars and trades: `dailyBars(m,'index')` and `trades(days, sym, 'index', cost, 0.2, 0.8)` from
  `research/ibs/ibs_engine.mjs`, unmodified. Baseline = long trades (IBS < 0.2 at 15:54, enter at the 16:00 price,
  exit next trading day 16:00). `u` = the engine's risk units with the locked research costs (SPX 0.35, NAS 1.0 index
  points) and its financing.
- VIX: CBOE daily closes 2010-01-04 .. 2026-12-07 from the GitHub dataset `datasets/finance-vix` (data/vix-daily.csv),
  saved as `vix_daily.csv`. (Planned source was Yahoo `^VIX` via Chrome; the Chrome session became stuck, so the CBOE
  copy was used. Spot check: 2010-01-04 close 20.04 in both.)

## 2. Candidates (m = 2) and pre-registered direction
- **C1 trend filter ("buy the pullback in an uptrend")**: keep a baseline trade on day t only if P(t-1) > mean of
  P(t-200..t-1) (16:00 prices of the 200 previous trading days of the same index). Expected: kept > removed.
- **C2 VIX fear filter**: keep a baseline trade on day t only if the latest VIX close dated before t exceeds the mean
  of the 20 VIX closes ending at that date. Expected: kept > removed.
  (C1 and C2 bet on opposite regimes; at most one is expected to hold. MT5 has no spot VIX: a live EA would need a
  daily VIX file; recorded as an executability caveat.)
- Trades with no label (insufficient history) are excluded from that candidate's test and counted.

## 3. Test statistic and null
- D = mean u (kept) - mean u (removed), pooled over SPX and NAS.
- Null: shuffle keep/drop labels among the labelled baseline trades **within each index**, 10,000 permutations,
  one-sided p = (1 + #{D* >= D}) / (1 + 10,000). Seed 20261210.
- Minimum detectable D (sd(u) ~ 1 by construction, alpha 0.05 one-sided, power 0.8) is computed from label counts
  only and recorded in section 7 before the run.

## 4. Strategy-level numbers with MT5 Pro costs (for Sharpe tests and reporting)
- Weight per trade w = min(0.01/sigma, 5); trades entered the same day share a gross cap G = 2 (scaled pro rata);
  daily returns booked on the exit day; non-compounded; Sharpe = mean/sd x sqrt(252) over the window's exit days;
  90% stationary block bootstrap CI (block 10, 4,000 draws) from research/pattern-mtf/runner.mjs.
- Cost per trade (fraction of notional): spread_now x P(t)/P_ref / P(t) + 6 USD/lot round-trip commission /
  (contract x P(t)); spread_now SPX 0.5, NAS 1.5 points; P_ref = mean 16:00 price over the last 20 trading days in
  the data. Swap: nights from `nightsHeld` (Mon-Thu 1, Fri 3) x annual rate / 360, rate = US 3M yearly mean
  (`US_RATE` in ibs_engine.mjs) + markup, markup = implied current rate - US 3M 2026 (3.81%), implied from the
  user's MT5 screenshot of 2026-12-10: SPX long -128.022, NAS long -47.084 points per lot per night; contract 100 / 10.
- Stress: cost and swap x 2.

## 5. Verdicts (per candidate; wording fixed)
- **STRICT PASS (正統通過)**: (a) in 2010-11-14..2015-12-31, Holm-adjusted p (m = 2) < 0.05 for D; (b) D > 0 in
  2016-01-01..2026-11-30; (c) the filtered strategy's Sharpe at 2x MT5 cost > 0 over 2010-11..2026-11.
- **LENIENT PASS (寬鬆通過, demo trading only)**: in 2016-01-01..2026-11-30: (a) unadjusted p < 0.10 for D;
  (b) filtered strategy Sharpe (MT5 cost) >= baseline Sharpe over the same window; (c) Sharpe at 2x MT5 cost > 0.
  Deflated Sharpe (Bailey & Lopez de Prado) with N = 24 project trials is reported, not gating.
- Otherwise **NOT SUPPORTED** (a failure in 2010-2015 with a minimum detectable D above ~0.3 is reported as
  "underpowered", not as evidence against).
- **Program-level stop**: if neither candidate reaches LENIENT PASS, no further IBS filters are tested in this project;
  the recommendation stays the unfiltered baseline on demo.

## 6. Descriptive only (no test, no verdict)
- Decomposition of the baseline trade: overnight leg (16:00 -> next day 09:35 price) vs day leg (09:35 -> 16:00).
- Dose-response: mean u for IBS < 0.10 vs 0.10-0.20.
- Friday entries vs other entries (net of MT5 swap, which is triple on Friday).
- Year-by-year D and kept/removed counts; full-window 2010-2026 D; index buy-and-hold Sharpe on the same window.
- Demo stop rule (recommendation): with expected mean u ~0.165 and sd ~1, after 60 trades stop if mean u < -0.10.
  False-kill chance if the edge is real ~2%; chance of stopping a dead (zero) edge only ~22%: a demo cannot quickly
  prove the edge, it can only catch a clear breakdown.

## 7. Power (filled in before the run, from label counts only; `node run.mjs power`)
Baseline trades: strict 440, recent 952, full 1,392.
| Candidate | window | kept | removed | unlabeled | min. detectable D |
|---|---|---|---|---|---|
| C1 SMA200 | strict 2010-15 | 333 | 53 | 54 | 0.368 |
| C1 SMA200 | recent 2016-26 | 731 | 221 | 0 | 0.191 |
| C1 SMA200 | full | 1,064 | 274 | 54 | 0.168 |
| C2 VIX | strict 2010-15 | 194 | 246 | 0 | 0.239 |
| C2 VIX | recent 2016-26 | 432 | 520 | 0 | 0.162 |
| C2 VIX | full | 626 | 766 | 0 | 0.134 |
Reading in advance: C1's strict test is underpowered (only 53 removed trades; a D below ~0.37 would likely be missed),
so a C1 strict failure is labelled "underpowered". C2's strict test can only detect large differences (~0.24, larger
than the whole baseline edge of ~0.16). Both STRICT verdicts are therefore unlikely; the LENIENT test is the realistic
decision. P_ref: SPX 7,613.37, NAS 28,591.13 (mean 16:00 price of the last 20 trading days).

## 8. Design decisions checked in a grill-style design tree (self-check; plan defaults approved by the user)
- Q: Filter or add-on? -> Replacement of the baseline (avoids doubling the same days).
- Q: Which statistic? -> kept minus removed, label shuffle within index (random-day null would re-test IBS).
- Q: Which windows? -> strict = 2010-2015 confirm + 2016-2026 same sign; lenient = 2016-2026 (user's recent-data view).
- Q: Which costs? -> MT5 swap as a rate (avoids applying 2026 point swaps to 2010 prices); spread scaled with price.
- Q: Look-ahead? -> SMA uses P up to t-1; VIX uses the latest close dated before t.
- Q: Thresholds (200, 20, 0.2)? -> textbook values, not tuned; no robustness grid (would add forks).
- Q: SPX and NAS independent? -> No; one pooled test, shuffles within index.
- Q: What if both fail? -> program-level stop (section 5).
- Tools: Codebase Memory MCP was not connected in this session (repo read with grep); Chrome DevTools MCP does not
  work here (Claude in Chrome was tried for the VIX download, then the CBOE GitHub copy was used); ECC replaced by a manual session log.
