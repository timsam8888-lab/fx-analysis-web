# Pre-registration: IBS mean-reversion screen across US-listed ETFs

Written and hashed BEFORE any return, trade, or statistic from this study is computed.
Confirms the existing H1 rule (IBS<0.2 → long, S&P 500 / Nasdaq 100, see
`research/ibs/PREREG.md`) still exists; this study asks whether it generalizes
across a broad set of liquid US ETFs, and which ones show it most strongly.
No parameter of the rule itself is re-tuned here — same threshold (0.2), same
side (long only; H2 short was already DISPROVEN in `research/ibs`), same
holding period (1 day) as the confirmed US result.

## 1. Universe (fixed before any data is fetched)

Liquid, US-listed, unleveraged, non-inverse ETFs, daily bars from Yahoo Finance
chart API (`query1.finance.yahoo.com/v8/finance/chart/<SYM>`), full available
history through 2026-12-08. Single-stock leveraged ETFs (e.g. TSLL, NVDL) are
excluded per the user's explicit request. Leveraged/inverse products generally
(2x/3x, -1x, UVXY, SQQQ, TQQQ, etc.) are excluded as a pre-registered scope
decision: their daily-rebalancing path-dependent decay would confound any
mean-reversion edge found, independent of whether IBS "works" on them.

Universe (103 tickers, fixed list, no post-hoc addition/removal — the "113"
total asserted below when this was first written was an arithmetic error in
the summary line only; the actual enumerated ticker list was never changed
and is exactly what was fetched and tested. See Deviation 1.):

Broad index (8): SPY, QQQ, DIA, IWM, MDY, IVV, VTI, VOO
Sector SPDR (11): XLK, XLF, XLE, XLV, XLY, XLP, XLI, XLB, XLU, XLRE, XLC
Vanguard sector (10): VGT, VFH, VDE, VHT, VDC, VIS, VAW, VPU, VOX, VNQ
Industry/thematic (22): SOXX, SMH, XBI, IBB, KRE, XRT, XHB, ITB, JETS, XOP,
  XME, ITA, IGV, SKYY, HACK, ARKK, ARKG, ARKW, FINX, TAN, ICLN, LIT
Metals/commodities (6): GLD, SLV, GDX, GDXJ, USO, UNG
Bonds (6): TLT, IEF, SHY, HYG, LQD, AGG
Real estate (2): IYR, SCHH
International developed (6): EFA, EWJ, EWG, EWU, EWC, EWA
International emerging (6): EEM, FXI, EWZ, INDA, EWT, EWY
China/other (3): KWEB, ASHR, EWH
Style/factor (6): VUG, VTV, IWF, IWD, MTUM, USMV
Dividend/income (4): SCHD, VYM, DVY, SDY
Small/mid cap (3): IJR, IJH, VB
Other (10): COPX, CARZ, MJ, BOTZ, QTUM, PBW, REMX, EPOL, EWS, EWW

Total = 8+11+10+22+6+6+2+6+6+3+6+4+3+10 = 103 (the header line above
originally mis-added this to "113"; corrected, see Deviation 1).

Any ticker whose Yahoo chart API returns an error or fewer than 252 daily bars
is dropped and logged as a deviation before any statistic is computed — never
dropped after seeing whether it would help or hurt the result.

## 2. Rule (identical mechanism to the confirmed US study, no new tuning)

For each ETF, each trading day t (t ≥ 21st bar so a 20-day vol window exists):
- `sig` = stdev of the trailing 20 daily close-to-close returns (days < t).
- `IBS_t = (Close_t − Low_t) / (High_t − Low_t)`.
- If `IBS_t < 0.20`: go long at Close_t, exit at Close_{t+1}. Else: flat.
  (Short side intentionally not tested — already disproven in the US study.)
- Skip a trade if the gap to the next trading day exceeds 4 calendar days
  (holiday/data-gap guard, same convention as `research/ibs` and
  `research/ibs-intl`).
- Risk unit: `u = raw/sig − cost_bps/10000/sig`, `raw = Close_{t+1}/Close_t − 1`.
- **Disclosed idealization**: unlike the 1-minute-bar US/international studies,
  this study uses only daily OHLC (no intraday 1-minute data exists for 113
  tickers at reasonable cost), so entry is modeled at the same closing price
  used to compute the signal. This assumes tradability at the close print —
  an idealization versus the MT5 EA's actual pre-close decision. Documented
  here, not discovered after seeing results.

## 3. Cost assumption (fixed before computing, stress-tested at 2x)

Round-trip cost = 3 bp (`cost_bps=3`) of notional, applied once per trade via
the formula above. This approximates spread + any residual commission for
liquid, screen-listed ETFs. A 2x-cost run (`cost_bps=6`) is the stress test,
exactly as in prior studies.

## 4. Hypotheses and thresholds (Holm correction, m=2 families)

- **H1_pooled**: equal-risk-weighted portfolio across every qualifying ETF
  (position size = 1% daily-vol target / sig, capped at 5x), confirmation
  window 2016-01-01 to 2026-11-30 (same window as `research/ibs`/`ibs-intl`).
  This is the **primary, confirmatory** test.
- **H2_pooled_excl_broad**: same pooled test, excluding the 8 broad-index
  ETFs (SPY/QQQ/DIA/IWM/MDY/IVV/VTI/VOO), i.e. sector/thematic/international
  only — tests whether any edge is driven by the already-confirmed
  SP500/Nasdaq mechanism leaking through correlated broad trackers, or is
  present in the wider ETF universe too.

Holm correction applied across {H1_pooled, H2_pooled_excl_broad}, m=2.

**Tier A (statistical)**: Holm-adjusted p < 0.05 AND 90% bootstrap CI for
portfolio Sharpe excludes 0.
**Tier B (robustness, informal — for honest reporting only)**: positive in
both halves (2016-2020 / 2021-2026), Sharpe stays positive at 2x cost,
majority of individual ETFs (bySym) show same-sign meanU as the pooled result.

## 5. Secondary, explicitly non-confirmatory output

A per-ETF ranking table (n, hit rate, meanU) answers the user's actual
question — "which ETFs look most suitable" — but is reported as **exploratory
screening, not m=113 individually-hypothesis-tested results**: no per-ETF
p-value is treated as standalone evidence. The honest multiple-testing unit is
the two pooled families above.

## 6. Null model

Random-day null, 5000 draws, same construction as `research/ibs`/`ibs-intl`
(same-ETF-same-year day pool, matched trade counts per side).

## 7. Deviations log (append-only, filled only with what actually happened,
   before inspecting any result)

1. **Universe count arithmetic error.** The header originally summed the
   13 category subtotals to "113"; the correct sum is 103, matching the
   enumerated ticker list, which was never altered. Caught when the fetch
   loop's actual count (103 symbols fetched, 103 kept, 0 dropped) was
   compared against the stated total, after computation. This did not
   change which tickers were used — the enumerated list, fixed before any
   fetch, is exactly what was run — so it does not affect the result's
   validity, only the document's bookkeeping, which is corrected above.
2. **Data availability**: all 103 tickers returned usable Yahoo Finance daily
   OHLC with ≥252 bars. Zero tickers dropped (contrary to the contingency
   planned in §1).
3. **Position-sizing breakdown discovered during analysis (methodological
   limitation, reported honestly rather than smoothed over).** The pooled
   portfolio construction (§4, `portfolio()`: each trade independently sized
   to a 1%-daily-vol target, capped at 5x leverage, summed across every
   concurrently-open position) was carried over unchanged from the 2-symbol
   (research/ibs) and 7-symbol (research/ibs-intl) studies. At 103 tickers —
   many highly correlated or near-duplicate (SPY/IVV/VOO/VTI; the 11 sector
   SPDRs sum back to ~S&P 500) — this convention does not impose any
   portfolio-level gross-exposure budget, so days when many correlated ETFs
   fire the same signal simultaneously (e.g. a broad risk-off selloff) stack
   their individually-computed 5x-leveraged positions into extreme aggregate
   swings. The resulting maxDD (-1454%) and annualized return (+191%) below
   are not realistic for any real account and are reported as evidence the
   sizing convention needs a portfolio-level constraint before being used at
   this scale — not as tradeable figures. This was discovered after running
   the pre-registered computation, not before; it is disclosed in full
   rather than silently patched, and no re-sizing was applied post-hoc to
   make the numbers look better.

## 8. Results (appended after computation — never edited to fit the hypothesis)

**H1_pooled** (all 103 ETFs, equal-risk-weighted, 2016-01-01 to 2026-11-30):
n=58,184 trades, hit rate 53.9%, mean u = +0.0332 (null mean −0.0148),
p = 0.0002 (Holm 0.0004). Portfolio Sharpe 0.395, **90% bootstrap CI
[−0.060, 0.871] — crosses zero.** 2x-cost Sharpe 0.045 (barely positive).
Both halves positive (2016–2020: +0.0266, 2021–2026: +0.0382). 77 of 103
individual ETFs (75%) show the same sign as the pooled result. maxDD
−1453.9%, annRet +190.5% — both flagged as sizing-convention artifacts, see
Deviation 3, not real tradeable figures.

**Tier A: FAILS** — Holm p (0.0004) passes, but the Sharpe CI includes 0, so
both Tier A conditions are not jointly met.
**Tier B (informal): partially supportive** — same-sign in both halves,
2x-cost Sharpe stays (barely) positive, majority of ETFs same-sign — but
this is undercut by the sizing-convention problem in Deviation 3, which
makes the portfolio-level Sharpe/CI untrustworthy at this universe size.

**H2_pooled_excl_broad** (95 ETFs, excluding the 8 broad-index trackers):
n=54,149, hit rate 53.8%, mean u = +0.0291, p = 0.0002 (Holm 0.0004), Sharpe
0.370, CI90 [−0.084, 0.862] — also crosses zero. Same qualitative picture as
H1: the edge is not confined to ETFs that merely proxy the already-confirmed
S&P 500/Nasdaq 100 result, but the portfolio-level statistic is equally
unreliable here for the same sizing reason.

**Overall verdict: NOT CONFIRMED under the pre-registered Tier A test.** The
very low p-values reflect that *some* same-direction edge is pervasive
across many ETFs (consistent with the already-confirmed US-index mechanism
leaking into correlated instruments), but the portfolio-level Sharpe/CI/maxDD
numbers are not trustworthy at 103 correlated names under this sizing
convention, so this study cannot certify a tradeable multi-ETF portfolio.

**Secondary, exploratory per-ETF ranking (§5 — not individually
hypothesis-tested, for screening only):**

Strongest (by mean risk-unit u, long IBS<0.2): QQQ (+0.222, n=477, hit 59%),
SMH (+0.213), XLK (+0.199), SOXX (+0.193), VGT (+0.184), MTUM (+0.142), EWJ
(+0.138), GDX (+0.134), IWF (+0.126), EWY (+0.119) — dominated by US
tech/growth equity (consistent with the confirmed Nasdaq-100 mechanism) plus
a cluster of Asia-listed-in-US-hours ETFs (EWJ/EWY/EWH/EWT/ASHR), which trade
during the US session and so may share the same US-hours flow mechanism
rather than genuinely reflecting their home markets (unlike research/ibs-intl,
which tested each market in its own local session and found NOT REPLICATED).

Weakest/negative: SHY (−0.290), AGG (−0.121), LQD (−0.110), HYG (−0.098),
UNG (−0.067), IEF (−0.061), KWEB (−0.058) — bond ETFs cluster at the bottom
uniformly. Plausible explanation: bond ETFs have very low daily volatility,
so the vol-normalized cost term dominates any genuine signal, and/or the IBS
mean-reversion mechanism (thought to be driven by equity-options
dealer-hedging and retail dip-buying flow) does not apply to bonds.

**Recommendation to the user**: do not treat this as a validated 103-ETF
portfolio — the position-sizing convention breaks down at this scale and
correlation level (Deviation 3). If pursuing further, the honest next step
is a fresh pre-registered study with a portfolio-level gross-exposure cap,
focused on the exploratory shortlist above (US tech/growth ETFs, which
overlap with the already-confirmed mechanism) rather than the full universe.
