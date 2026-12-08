# Gold calendar effect (upgraded) — pre-registration

Written 2026-12-08 (Asia/Taipei) BEFORE any gold calendar statistic was computed in this project.
Nothing below may be changed after data is opened. Any later change is reported as a deviation.

## Data
- D1 monthly: github.com/datasets/gold-prices `data/monthly.csv` (monthly AVERAGE of London fix, USD). Free-float period 1971-01..2026-11. Because averages smooth returns, month-average-to-month-average returns are a proxy only; month-end daily data (D2) is preferred wherever it exists.
- D2 daily: Stooq XAUUSD daily close (fetched through the user's Chrome), as far back as available.
- D3 intraday: user's MT5 Pro XAUUSD H1 bars in browser IndexedDB (broker time UTC+2; all hours below are UTC).
- Financing (for multi-day holds before the MT5 era): 3-month T-bill (FRED TB3MS) + 1.0%/yr broker markup, if obtainable; otherwise a flat 4.6%/yr (current Pro long swap -52.973 USD/lot/day on ~4,200 USD gold).
- MT5-era costs: Pro spread 0.09 USD (London/NY, observed) — Asian hours stressed at 0.25 USD base; commission 6 USD/lot round turn; long swap -52.973 USD/lot/day, Wednesday x3, at 22:00 UTC.

## Hypotheses (confirmatory family, m = 6; Holm applied across all six)
- H1a Months Sep+Nov long (Baur 2013, sample 1981-2010). Confirmatory test: post-publication 2011-01..2026-11. Statistic: mean return in Sep/Nov minus mean return in other months; also absolute mean minus financing.
- H1b January long (WGC). Evidence is in-sample for all years, so test 2011-2026 but label "contaminated".
- H2 Turn of month: long from close of trading day -3 to close of trading day +2 (holds TD -2,-1,+1,+2). Source sample 1998-2023 (Seasonax), so confirmatory windows are pre-1998 and 2024-01..2026-11.
- H3 Asian session: long 23:00 UTC -> 07:00 UTC same broker day (no rollover crossed), every weekday. Literature samples end <= 2013, so the whole MT5 period is post-publication.
- H4 Empirical-Bayes monthly model: each January, using only data available then (expanding window, burn-in 20 years, first prediction 1991), shrink each calendar month's mean return toward the grand mean (James-Stein / normal-normal, between-month variance estimated by method of moments). Hold gold in a month iff shrunk mean > financing cost for that month. Compared to H1a static rule and to buy-and-hold.
- H5 Regularised logistic (L2, C=1.0 fixed, no tuning): features = 12 month dummies, turn-of-month flag not used (monthly model), trend flag (price > 10-month SMA of month averages), 3-month realised vol z-score. Walk-forward yearly refit, expanding window, first prediction 1991. Exposure = 1 if p(up) > 0.5 + margin where margin covers financing; else 0.

Exploratory only (not in the pass decision): pre-FOMC drift; combined portfolio H1a+H2+H3 scaled by H4; day-of-week.

## Robustness neighbourhoods (fixed now)
- H2 entry TD in {-4,-3,-2} x exit TD in {+1,+2,+3}.
- H3 entry hour in {22:00 open after rollover -> use 23,00,01} x exit hour in {06,07,08}.
- H1a neighbours: {Aug,Sep,Nov}, {Sep,Oct,Nov}, {Sep,Nov,Dec}.

## Overfitting / validity checks
1. Post-publication out-of-sample as the primary test (above).
2. Walk-forward only for H4/H5; final lockbox 2025-01..2026-11 opened once at the end.
3. Placebos: (a) all 12C2 two-month sets ranked — where does {Sep,Nov} fall in OOS? (b) circular shifts of month labels; (c) random sets of equally many trading days (10,000 draws) for H2/H3.
4. Statistics: Newey-West t, stationary block bootstrap CI (mean block 3 months / 5 days), Holm across H1a,H1b,H2,H3,H4,H5, White Reality Check across the robustness neighbourhood of each hypothesis, Deflated Sharpe (trials = total variants evaluated), CSCV PBO across the variant grid.
5. Costs x2 stress. Capital 1000/2000/3000/4000/5000 USD with 0.01-lot granularity (1 oz per 0.01 lot).

## Pass criteria ("genuinely good") — all must hold for a hypothesis
- Confirmatory-window mean after costs > 0, Holm-adjusted p < 0.05.
- Deflated Sharpe probability > 0.95; PBO < 0.30.
- Still > 0 with 2x costs.
- Positive in >= 2/3 of non-overlapping sub-periods (decades for monthly, years for daily/intraday).
- Robustness: >= 2/3 of the pre-declared neighbours also positive.
If a hypothesis fails any criterion it is reported as "not proven", whatever its in-sample look.

---
## Amendment 1 (2026-12-08, after LLM Council round 1, still BEFORE any return was computed)
Only data inspected so far: H1 bar timestamps/hour counts (no prices compared) — used to establish the clock.

A1. Decision statistic: timing excess vs a matched random-exposure null. For each hypothesis the p-value is the one-sided
    percentile of the rule's net excess return among 10,000 random rules with the same number of exposure units, drawn from the
    same window, with identical costs, financing and swap timing. Holm is applied to these p-values. "Mean > 0" is no longer a gate.
    Direction is one-sided positive; a significant NEGATIVE result is reported as "reversed".
    H3 null: the same 8-hour long window placed at every other start hour + 10,000 random day-subsets; Asian-minus-US pair reported.
A2. Data: D1 (monthly averages) is dropped from all confirmatory use (cross-check only). Monthly hypotheses use month-end DAILY closes
    (Stooq XAUUSD daily, fetched via user's Chrome, HTML table pages since the CSV endpoint is refused).
    H3 uses the user's MT5 H1 bars 2020-01..2026-12 (all post-publication). Dukascopy not used (not reachable without bulk binary
    downloads) — recorded as a limitation.
A3. Clock: MT5 bars have NO bar in stored hour 22 in both January and July and weeks open at stored Sunday 23:00 in both seasons,
    so the stored clock is the broker's New-York-close clock (rollover = stored 22:00 all year). H3 hours are defined in that clock:
    entry at open of stored 23:00 bar, exit at open of stored 07:00 bar (= UTC 23->07 winter, 22->06 summer; always 1h before
    London open). Fill longs at bid + modelled spread (Asian 0.25 USD base, 0.50 stress). Offset verified against Stooq daily closes.
A4. Power rule (computed from assumed vol 16%/yr, before data): hypotheses with < 50% power at HALF the published effect, at
    alpha 0.05 one-sided, move to exploratory.
A5. Family: confirmatory = H3, H2, and H1a only if it passes A4. H1b, H4, H5 exploratory. m = actual confirmatory count.
A6. Pass gates (all three): Holm-adjusted p < 0.05 on A1 statistic; net excess > 0 at 2x costs; positive in >= 2/3 sub-periods.
    DSR, PBO, block-bootstrap CI and neighbour checks are reported but do not veto.
A7. Even a pass is labelled "historically supported"; "genuinely good" additionally requires a 6-month forward incubation at 0.01 lot
    with a pre-set threshold (defined in the report). Drawdown and margin per capital level are reported.

## Power results (A4 applied, computed before any return; run_vxjgcgsn4rnq8rgkky449vqxgw)
H1a 0.30, H1b 0.18, H2 pre-1998 0.66 / 2024-26 0.18 / combined 0.71, H3 (MT5 2020-26) 0.29.
=> Confirmatory family: H2 only (m = 1), confirmatory window = pre-1998 daily + 2024-01..2026-11 pooled.
   H1a, H1b, H3, H4, H5 are EXPLORATORY: reported with the same statistics, but cannot be called "historically supported".
