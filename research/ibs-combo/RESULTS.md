# research/ibs-combo — results (run 2026-12-10, rules in PREREG.md, unchanged)

Run: `IBS_M1_DIR=... node run.mjs run` with the files whose SHA-256 is in PREREG.sha256 (checked before the run;
prefixes posted in the chat at the time because GitHub could not be reached from the browser). Numbers: results.json.

## Verdicts (wording fixed in PREREG section 5)
| Candidate | Strict (正統) | Lenient (寬鬆) | Verdict |
|---|---|---|---|
| C1 keep only above 200-day average | Holm p 0.26 (underpowered: MDE 0.37); D < 0 in 2016-2026 | p 0.96 (wrong direction) | **NOT SUPPORTED** |
| C2 keep only when VIX > its 20-day mean | Holm p 0.26 (MDE 0.24) | p 0.034 PASS; Sharpe 0.76 vs baseline 0.79 FAIL; 2x cost 0.66 PASS | **NOT SUPPORTED** (fails one lenient criterion) |

Program-level stop (PREREG 5) applies: no further IBS filters are tested in this project; recommendation stays the
unfiltered baseline on demo.

## Kept vs removed trades (mean u, risk units)
| | window | kept n / mean | removed n / mean | D | p (10,000 shuffles) |
|---|---|---|---|---|---|
| C1 | 2010-15 | 333 / +0.065 | 53 / -0.087 | +0.152 | 0.200 |
| C1 | 2016-26 | 731 / +0.123 | 221 / **+0.301** | **-0.178** | 0.962 |
| C1 | full | 1,064 / +0.105 | 274 / +0.226 | -0.121 | 0.917 |
| C2 | 2010-15 | 194 / +0.124 | 246 / -0.016 | +0.141 | 0.128 |
| C2 | 2016-26 | 432 / **+0.247** | 520 / +0.095 | **+0.153** | **0.034** |
| C2 | full | 626 / +0.209 | 766 / +0.059 | +0.150 | 0.016 |
Seeds 7 and 99 give the same p to the second decimal (verify_seeds.txt); D for C2 2016-26 recomputed by hand (+0.1525).
With Holm across both candidates, C2's 2016-26 p would be 0.068; the full-window p includes the 2016-26 trades, so it is not independent support.

## Strategy with MT5 Pro costs (gross cap 2x, non-compounded)
| | window | trades | Sharpe [90% CI] | Sharpe 2x cost | %/yr | max DD | deflated SR (N=24) |
|---|---|---|---|---|---|---|---|
| Baseline | 2016-26 | 952 | 0.79 [0.37, 1.23] | 0.61 | 10.3 | -22.4% | 0.74 |
| C1 | 2016-26 | 731 | 0.45 [0.03, 0.92] | 0.27 | 4.6 | -29.5% | 0.32 |
| C2 | 2016-26 | 432 | 0.76 [0.38, 1.19] | 0.66 | 8.0 | **-15.8%** | 0.71 |
| Baseline | full | 1,392 | 0.61 [0.22, 1.01] | 0.43 | 7.8 | -29.4% | 0.68 |
| C2 | full | 626 | 0.65 [0.28, 1.02] | 0.54 | 6.6 | -20.0% | 0.73 |
| Baseline | 2010-15 | 440 | 0.23 [-0.50, 1.05] | 0.05 | 2.9 | -27.2% | 0.08 |
None of the deflated Sharpe ratios reaches 0.95: after counting the project's ~24 trials, even the baseline is not
proven beyond doubt.

## Descriptive (no tests)
- **Where the IBS gain comes from** (mean per trade): 2016-26 overnight 16:00->09:35 +7.6 bp, day 09:35->16:00
  +14.1 bp; 2010-15 overnight +5.1 bp, day -0.6 bp. A swap-free day-only version would have earned nothing in 2010-15.
- **Dose-response** (mechanism check): IBS < 0.10 mean u +0.243 (n 520) vs 0.10-0.20 +0.069 (n 432) in 2016-26;
  +0.066 vs +0.026 in 2010-15. Deeper closes near the low bounce more, as a real effect should.
- **Friday entries** (triple swap): net +11.2 bp per trade vs +21.1 bp on other days (2016-26).
- Index buy-and-hold Sharpe (equal SPX+NAS): 0.84 (2016-26), 0.86 (2010-15) — the IBS book is not better than simply
  holding the indices on a Sharpe basis, but it is invested on only ~20% of days.
- Year-by-year D: results.json `years`.

## Reading (descriptive; none of this is a tested claim)
1. "Buy the pullback only in an uptrend" (C1) did not help: in 2016-2026 the IBS trades taken **below** the 200-day
   average averaged +0.30 vs +0.12 for those above (untested direction, two-sided p about 0.08). In 2010-2015 the sign
   was the other way (+0.15). So the trend filter is unreliable in both directions.
2. C2 kept the better trades in every window (D about +0.14 to +0.15), but the 2016-2026 gap rests mostly on 2020 and
   2025-26 (yearly D 0.38, 0.74, 0.67); 2016-2024 averaged only about +0.06. Its lower drawdown comes mainly from being
   invested less often (8.0 vs 10.3 %/yr). By the pre-set rule it does not pass.
3. Dose-response (IBS < 0.10 better than 0.10-0.20) is consistent with a genuine bounce effect, but it is an untested
   description and the 2010-2015 gap is small (0.04).
4. Nothing here licenses a change to the EA. The program-level stop means no further IBS filters are tested on this
   historical data. Recording the VIX state next to each demo signal costs nothing and would allow a fresh, separately
   pre-registered forward check later; that would be a new study on new data, not a continuation of this one.

## Limits
HistData is a proxy for the MT5 feed (about 1/3 of signal days differ); NAS 2026-08 missing; MT5 swap modelled as a
rate (an assumption, not the broker's history); fills assumed at the 16:00 price; the strict window was underpowered by
design (section 7 of PREREG); C2 needs a daily VIX file for a live EA.
