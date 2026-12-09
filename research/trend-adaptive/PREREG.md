# Pre-registration: cross-asset trend with adaptive rule re-selection (MT5 Pro markets)

Written 2026-12-09 (Asia/Taipei) **before any strategy return was computed**. Data were loaded and checked for
coverage only (panel_monthly.csv: month-end prices, no returns inspected). Hash in PREREG.sha256; any later change
is appended as a dated amendment and re-hashed.

## 0. Motivation (user's idea)
The user does not need a strategy that worked for decades; one that works over the next month / quarter / year is
enough, and the user will switch when it stops. That idea is itself a testable rule: *every H months, use the rule
that worked best recently*. We test it out of sample over ~200 monthly re-selections instead of judging one period.

## 1. Data and universe
- Universe = the 11 markets of the user's MT5 Pro account that have a swap entry in broker-swap-pro.json:
  XAUUSD, XAGUSD, BRUSD, XTIUSD, XNGUSD, SPXUSD, NASUSD, EURUSD, GBPUSD, USDJPY, AUDUSD. BTC excluded (pct swap mode,
  short history).
- Month-end closes (sources in .cache/trend/SOURCES.md): Fed H.10 FX (EUR/GBP/AUD stored as units per USD -> inverted to
  USD per unit), WGC gold to 2024-08 spliced with Stooq spot, datahub/Stooq silver, EIA Brent/WTI/Henry Hub (GitHub
  datasets), S&P 500 price index (SteelCerberus to 2025-11, FRED after, ratio-spliced), FRED NASDAQ100.
- Returns: simple price returns r(i,t+1) = P(t+1)/P(t) - 1 (spot/CFD price; financing handled in the cost gate).
- **Evaluation (confirmatory) period: 2010-01 .. 2026-10** (202 monthly returns). 2026-11 dropped because the H.10 FX
  file ends 2026-11-23. Replication period (sanity only, not scored): 1995-01 .. 2009-12, markets entering as data exist
  (min 6 markets).

## 2. Building blocks
- Signals at month-end t (prices up to t only), position held over month t+1:
  TS_k = sign(ln P_t - ln P_{t-k}), k in {1, 3, 6, 12}; BLEND = mean(TS_1, TS_3, TS_6, TS_12); REV1 = -TS_1.
- **Menu M (fixed, 6 rules): TS1, TS3, TS6, TS12, BLEND, REV1.**
- Sizing: w(i,t) = signal(i,t) * (0.40 / sigma(i,t)) / N_t, sigma = annualised std of the last 24 monthly log returns
  (min 12), N_t = markets with a valid signal and sigma. Rule return = sum_i w(i,t) r(i,t+1) - cost.
- Interbank-level cost per unit one-way turnover |w(t) - w(t-1)|: FX 1 bp, gold 2 bp, silver 5 bp, Brent/WTI 5 bp,
  natural gas 10 bp, S&P/Nasdaq 2 bp.

## 3. Strategies
- BLEND (fixed, non-adaptive).
- EW = equal-weight average of the 6 menu rules' returns (the "don't choose" alternative).
- FTL-H (follow the leader), H in {1, 3, 12} months: at each re-selection date pick the menu rule with the highest
  trailing 12-month Sharpe (mean/std of its monthly net returns over the last 12 months, needs 12 months), hold it for
  the next H months. Ties -> lower menu index.
- HEDGE (online learning, exponential weights): weight_j(t) proportional to exp(eta * Z_j(t)), Z_j = sum of the rule's
  last 36 monthly net returns divided by their std (min 12 months), eta = 0.5, re-weighted monthly.

## 4. Confirmatory hypotheses (family m = 5, Holm at alpha = 0.05, one-sided)
- H1: BLEND mean net return exceeds the **circular-shift null** (each market's position series circularly shifted by
  an independent random offset of 12..(T-12) months within the evaluation window, 10,000 draws; preserves long/short
  fraction, spell lengths and turnover, destroys timing).
- H2-H4: mean(FTL-H - EW) exceeds the **random-selection null** (at each re-selection date a uniformly random menu rule,
  10,000 draws; statistic = mean(random selector - EW)).
- H5: mean(HEDGE - EW) exceeds the random-selection null for HEDGE (rule labels randomly permuted at each month,
  10,000 draws).

## 5. Pre-registered verdict tiers
- **DISPROVEN**: upper bound of the 90% CI of the strategy's annualised net Sharpe < 0.2 (stationary block bootstrap,
  mean block 6 months, 10,000 draws).
- **Tier A (statistical evidence)**, all of: Holm-adjusted p < 0.05; 90% CI lower bound of net Sharpe > 0;
  Deflated Sharpe ratio > 0.95 counting every variant evaluated (confirmatory + exploratory grid); tradeable gate (sec. 6)
  net mean > 0 at >= 3 of the 5 capital levels.
- **Tier B (relaxed; qualifies ONLY for forward paper trading, never real money)**, all of: net Sharpe >= 0.30 over
  2010-01..2026-10; not DISPROVEN; positive mean in both halves (2010-01..2018-05 and 2018-06..2026-10); Sharpe > 0
  when each asset class (metals; energy; equity indices; FX) is left out in turn; PBO < 0.5 over the exploratory
  lookback grid; for selectors additionally mean(selector - EW) > 0; tradeable gate net mean > 0 with max drawdown
  < 35% at >= 1 capital level.
- Anything else: NOT SUPPORTED -> do not trade.

## 6. Tradeable gate (user's account)
- Portfolio scaled to 15% annual target vol using trailing 36-month realised vol of the strategy (min 24, cap 3x).
- Capital 1,000 / 2,000 / 3,000 / 4,000 / 5,000 USD; lots = notional / (price * contract size), rounded to 0.01,
  |lots| < 0.005 -> 0; P&L in USD from rounded lots.
- Costs per trade: spread (Pro observed where available: EURUSD 0.1 pip floor, XAU 0.09, BRUSD 0.013 (also XTI); others
  provisional: GBPUSD 0.14 pip*0.30, AUDUSD 0.12 pip*0.30, USDJPY 0.012*0.30, XAG 0.03, XNG 0.006, SPX 0.5, NAS 1.5)
  + 6 USD per lot round trip. Swap: current broker-swap-pro.json long/short USD per lot per day (USDJPY from
  research-tw tables) * 30.4 days per month, applied to every month held (constant-table approximation; it reflects
  ~2026 rate levels and is conservative for the 2010-2021 low-rate years for longs, generous for shorts).

## 7. Exploratory (reported, not scored)
- FTL lookback grid L in {3, 6, 12, 24, 36} x H in {1, 3, 12}, top-1 and top-2; PBO by CSCV (S = 16) over the grid.
- Walk-forward ridge (alpha = 10, expanding window, min 60 months) predicting each rule's next-month return from
  the rules' trailing 1/3/12-month returns and the cross-asset average sigma; allocate to the predicted best rule.
- Short-window view (user's question): share of rolling 1-, 3- and 12-month windows with positive return for each
  strategy versus its null.
- Replication 1995-2009 for every strategy.

## 8. Power (computed before data)
SE of annualised Sharpe with 202 monthly returns ~ sqrt(12/202) = 0.244. One-sided 5% power: true SR 0.25 -> 27%,
0.30 -> 34%, 0.40 -> 50%, 0.50 -> 66%, 0.60 -> 79% (at Holm's strictest level 0.01: 10/14/25/39/55%). Published
diversified trend Sharpe (~1 in 58 markets) shrinks with 11 markets and post-publication decay; a realistic true SR is
0.25-0.5, so **all confirmatory tests are under-powered**. Expected outcome stated in advance: Tier A is unlikely
even if the effect is real; Tier B -> forward paper trading is the realistic path. Selector-vs-EW differences are
expected to be smaller still (literature on strategy timing finds little benefit over equal weighting).

---
## Amendment 1 (2026-12-09, after LLM Council round 1 and the user's choices; still BEFORE any strategy return)
All five council advisors independently found the same fatal flaw: sections 4-6 score an 11-market continuous-weight
portfolio the account cannot hold. A feasibility check (prices and volatility only, run_m837s9s21cqtwh23h8xbcvav4r)
confirmed it: at 15% target vol the 0.01-lot annual USD risk of gold (~890), silver (~1,070) and S&P (~950) exceeds
twice a 3-position budget even at 5,000 USD; at 1,000 USD only the four FX pairs fit. The user chose (AskUserQuestion,
2026-12-09): **primary capital 3,000 USD, target risk 15%/yr.** Sections 3-6 are replaced as follows.

A1. Universe: the 11 markets minus XNGUSD (Henry Hub spot omits a futures roll that can flip a short-gas trend from
loss to profit; it cannot be measured with the data here). Oil uses spot prices (roll not modelled; sensitivity below).
A2. Primary strategy ACCT-TOP3 (capital fixed at 3,000 USD, P&L not compounded): at each month-end t, candidate =
markets with |BLEND| >= 0.5 whose 0.01-lot annual USD risk (notional_t x sigma_t) <= 2 x B, B = 3,000 x 0.15 / sqrt(3)
= 260 USD. Rank by |BLEND|, ties by |12-month log return| / sigma; hold the top 3 in the BLEND direction, lots =
round_lots(B / (sigma_t x USD notional of 1 lot)). P&L(t+1) = lots x contract x price change (JPY converted at t+1),
minus trading cost on |delta lots| (half spread x contract + 3 USD per lot one way), plus monthly financing.
A3. Financing (historically varying, calibrated to the current table): metals, indices, oil: long pays r_US(t) + m_L,
short earns r_US(t) - m_S, where m_L, m_S are set so that r_US(2026-10) reproduces broker-swap-pro.json (oil, whose
current swap embeds curve shape, uses the index markups 2.2%/2.4%). FX: long base earns r_base(t) - r_quote(t) - m_L,
short earns the reverse - m_S, with pair-specific m_L, m_S calibrated the same way. Rates: fred_rates.txt 3M series
(US, DE for EUR, GB, JP, AU), last value carried forward.
A4. **Confirmatory family (m = 4, Holm, one-sided, alpha 0.05), all on ACCT-TOP3 USD P&L at 3,000 USD, 2010-01..2026-10:**
- H1: mean monthly P&L exceeds the circular-shift null (each market's BLEND signal series shifted independently by
  12..T-12 months, then the full top-3 / lot / cost pipeline re-run; 2,000 draws).
- H2-H4 (the user's "switch off when it stops working"): STOP-H, H in {1, 3, 12}: the strategy is ON for the next H
  months iff its own trailing 12-month net P&L (computed on the always-on shadow book) is > 0 at the check date; OFF =
  flat. Statistic mean(STOP-H - ALWAYS); null = the ON/OFF series circularly shifted (keeps ON fraction and spell
  lengths; 10,000 draws).
A5. FTL-H and HEDGE over the menu move to exploratory (council: the six rules are one trend bet plus its mirror, the
wrong axis for the user's idea); their null is a circular shift of the selector's own choice sequence.
A6. Tiers are evaluated at 3,000 USD only (no best-of-five capitals). Tier B: annualised Sharpe of monthly P&L >= 0.30;
not DISPROVEN; positive mean in both halves; Sharpe > 0 leaving out FX, energy, metals+indices in turn; max drawdown
< 35% of 3,000; for STOP-H also mean(STOP-H - ALWAYS) > 0. Tier A as before plus Holm p < 0.05 on its hypothesis.
A7. Forward paper trading (Option 2) rules, fixed now: 12 months from the 2026-12 month-end, signals frozen. It is an
**execution check, not proof of edge** (12-month Sharpe SE ~ 1.0). Kill if drawdown > 25% of 3,000 USD, or if actual
MT5 swap + spread cost exceeds the model by > 50% over any 3 months. Real money only after Tier A, or after >= 36
months of paper record whose Sharpe 90% CI lower bound is > 0.
A8. Exploratory additions: other capitals (1,000-5,000) and 25% vol; K = 1, 2; a continuous-weight 10-market "paper
fund" (separates signal from lot effects); oil roll sensitivity +/-5%/yr on longs; replication 1995-2009.

---
## Results record (2026-12-09, appended after the run; rules above unchanged)
Runs: run_tfervzrkst4c5pz6wbakqtst7d (pipeline), run_8mh8w5qrs9qrd1gyf2avhsp63d (confirmatory), run_78bfch9kpcxb1gt5hrzxjsvq3q
(exploratory), run_xxnw4genp76k36s3n5cybc8fpk (audit), run_t7b49p0edr10vr9ghpy1a9s8hv + run_bag79tfb7vht76d3cnpdmat6kb (council-requested checks).
- ACCT-TOP3 at 3,000 USD, 2010-01..2026-10: +12.56 USD/mo, Sharpe 0.21, 90% CI [-0.18, 0.59], realised vol 23.5%, maxDD -57.5% (fixed capital).
- H1 p = 0.21; H2-H4 (STOP-1/3/12) mean diff -5.2/-7.4/-7.6 USD/mo, p 0.57/0.72/0.68; Holm: H1 0.84, others 1. DSR (25 trials) 0.31.
- Tier B: FAILS 3 of 5 (Sharpe 0.21 < 0.30; leave-out metals+indices -0.04; maxDD 57.5% > 35%; equity-based sizing -45.7%).
  Passes: not disproven (upper 0.59); positive mean in both halves (+24.38 / +0.74 USD/mo; second half passes in name only).
- **Verdict: NOT SUPPORTED at 3,000 USD; STOP-H NOT SUPPORTED. Do not trade.** Per A7, a paper log is optional and exploratory
  only (execution check), outside any path to real money without a new pre-registration.
- Council round 2 correction adopted: "second half ~0" is not a Tier B failure. Follow-up: eligibility shrank only from 2022
  (S&P) and 2026 (gold/silver 0%); FX and oil (still affordable) lost after 2018, metals+indices kept earning.
