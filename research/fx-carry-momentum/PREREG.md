# FX carry / momentum (upgraded) — pre-registration

Written 2026-12-08 (Asia/Taipei) BEFORE any return in this study was computed. Changes after data is opened are reported as deviations.
Answer to "selected with hindsight": no instrument selection. A fixed universe, rules and parameters copied from the published papers,
and the post-publication period as the confirmatory window.

## Universe and data
- 9 currencies vs USD: AUD, CAD, CHF, DKK, JPY, NOK, NZD, SEK, GBP, plus DEM until 1998-12 then EUR (counted as one slot).
- Spot: github.com/datasets/exchange-rates `data/daily.csv` (Fed H.10 noon rates); month-end = last daily observation in the month.
  (The repo's monthly.csv holds monthly AVERAGES and is not used.)
- Interest rates: OECD MEI 3-month interbank rates (FRED IR3TIB01xxM156N, monthly averages, % p.a.) read through the user's Chrome;
  where a 3-month series is missing for a month, that currency is out of the universe that month (no filling, no substitution).
- Excess return of currency i over month t+1 (USD investor long i): log(S_i,t+1 / S_i,t) + (r_i,t − r_US,t)/12, S in USD per unit of i.
- Costs: 3 bp per unit of notional traded at each rebalance (base), 6 bp (stress). Bank-financing carry; retail swaps tested separately.

## Strategies (all rebalanced at month-end, signals use data up to that month-end only)
- S1 Carry (Lustig-Roussanov-Verdelhan 2011 style): rank by r_i − r_US; long top 3, short bottom 3, equal weight (±1/3 each).
- S2 Cross-sectional momentum (Menkhoff-Sarno-Schmeling-Schrimpf 2012): rank by past 3-month cumulative excess return; long top 3 / short bottom 3.
- S3 Time-series momentum (Moskowitz-Ooi-Pedersen 2012): each currency sign of past 12-month excess return, weight 1/N, each leg scaled
  to 10% annual vol by its own past 63-day daily spot volatility (cap 2x).
- Upgrade A vol targeting: a sleeve's weights × min(2, 0.10 / σ̂), σ̂ = annualised std of the sleeve's daily spot returns over the past 63 trading days.
- Upgrade B crash filter (carry only): FXVOL_t = mean across currencies of past-21-day realised daily vol; if FXVOL_t > 80th percentile of its own
  history up to t (expanding, needs 60 months), carry weights = 0 for month t+1.
- U1 COMPOSITE = 0.5 × S1(A+B) + 0.5 × S2(A).  <- the ONLY confirmatory strategy (chosen now, before data; m = 1).
- ML (exploratory): Ridge(alpha=1.0, fixed) on the currency-month panel; features cross-sectionally z-scored each month: carry, 1m, 3m, 12m
  momentum, 63-day vol. Yearly refit on all data before that year (expanding), first prediction 1990-01. Long top 3 / short bottom 3 by prediction.
  Compared to the equal-weight z-score composite of the same features (no learning).

## Windows
- Replication check (expect positive if pipeline is right): 1976-01..2009-12 (published samples).
- Confirmatory (post-publication): 2012-01..2026-11. 2010-2011 = publication years, reported but not used for decisions.

## Decision statistic (lesson from the gold study)
- Excess over a matched random null: each month, every sleeve's 3-long/3-short pick is replaced by a random pick from the same available
  currencies, keeping that month's scale factors and filter decisions; 10,000 draws. p = share of draws with mean net return >= the rule's.
  S3 null: random signs per currency, same scaling. Direction one-sided; significant negative = "reversed".

## Power (computed from published effect sizes before data: carry annual SR 0.6, XS-mom 0.4, TS-mom 0.5; composite assumed 0.7)
Reported in the amendment below. Whatever it is, U1 stays the single confirmatory test; a fail with low power is reported as "not proven",
not "disproven".

## Pass gates for U1 (all)
1. p < 0.05 vs the matched random null in 2012-01..2026-11.
2. Mean net return > 0 at 2x costs.
3. Positive in >= 2 of 3 sub-periods 2012-16, 2017-21, 2022-26.
Reported, no veto: Deflated Sharpe (trials = all variants evaluated), CSCV PBO over the variant grid, stationary block bootstrap CI, drawdown.
Tradeability (reported): the user's MT5 Pro swap table vs interbank differential — share of the carry a retail account actually earns.
Capital 1000-5000 USD: 6 legs × 0.01 lot minimum -> leverage per capital level.
Even a pass is "historically supported"; "genuinely good" also needs a forward record.

## Power results (computed before data; run_ayfkhwnfghn2tstfj1empe121f; 179 months, one-sided 0.05)
Full published effect -> half effect: S1 carry 0.75 -> 0.31; S2 XS-mom 0.46 -> 0.19; S3 TS-mom 0.61 -> 0.25; U1 composite 0.86 -> 0.38.
U1 is the single confirmatory test (m = 1). At half the published effect its power is 0.38, so a fail means "not proven", not "no effect".

---
## Amendment 1 (after LLM Council round 1; data fetched but NO return computed yet)
Data inspected so far: only rate-series coverage (start/end months) and checksums.
A1 Null (fixes "fixed bet vs reshuffled" too-narrow null): for each sleeve, random 3-long/3-short picks are redrawn ONLY on the months the
   rule itself changes its long or short set, and held otherwise (same spell lengths, same switch dates). Each draw is charged the RULE's
   turnover cost, so costs cannot separate them. 10,000 draws. Sensitivities: circular-shift null (signals shifted k = 12..T-12 months
   against returns) and leave-JPY-out.
A2 Confirmatory statistic stays interbank, net of 3 bp (replicates the papers' construction). Tradeable return becomes a binding
   go/no-go TRADING gate: interbank minus a constant per-leg retail swap markup estimated from the user's MT5 Pro swap table vs the latest
   interbank differential, minus per-pair retail spreads, with 0.01-lot rounding at each capital level.
A3 Verdicts: PASS = gates 1-3 (as above). DISPROVEN = upper end of the 90% block-bootstrap CI of the annualised Sharpe < 0.2.
   Otherwise NOT PROVEN. Trading only if PASS and tradeable mean > 0. "Not proven" means do not trade.
A4 Universe: DKK dropped (EUR peg) -> AUD, CAD, CHF, JPY, NOK, NZD, SEK, GBP + EUR slot (DEM before 1999). A sleeve is flat in any month
   with fewer than 7 currencies available. Ties: differentials within 5 bp keep the current holding, remaining ties alphabetical.
A5 Rate fallbacks (each flagged; results also reported with fallback months excluded):
   EUR slot = German 3-month (FRED IR3TIB01DEM156N, continuous 1975-12..2026-10).
   JPY before 2002-04 and CHF before 1999-07: call-money rate (IRSTCI01) + mean (3M - call) gap over the first 24 overlap months.
   GBP after 2026-01: call-money + trailing 24-month mean (3M - call) gap. US 2020-04 (missing): mean of 2020-03 and 2020-05.
   Signal at end of month t uses month-t rates; carry accrual over t+1 uses month-t rates. Last return month 2026-11.
A6 Universe NOT widened to emerging markets (would itself be a hindsight choice); EM arm not run in this study.

## Deviation 1 (implementation bug, found after the first run)
The first run's time-series momentum sleeve was all zeros after 2012, and the vol-scaling / crash-filter overlays mis-estimated volatility:
the daily H.10 file has no quote for some currencies on their market holidays (missing rows, not zeros; corrected wording 2026-12-09 after an audit found 0 zero-coded quotes), so every rolling window held a gap. Fix (no design change):
prices are carried over holidays (ffill, max 5 days) before daily changes are taken, and rolling vol needs 2/3 of the window
(test `test_ts_momentum_survives_missing_daily_quotes`). The first run's U1 result (-1.99 %/yr, p = 0.826) is superseded by the fixed run;
both are reported.


## Audit after LLM Council round 2 (2026-12-09)
- Month-end prices are unaffected by the holiday gaps (max difference vs last valid quote = 0), so monthly returns and carry signals were never affected.
- TS-mom replication SR 0.80 (1982-2009); with the signal lagged one extra month SR 0.53, so no look-ahead artifact.
