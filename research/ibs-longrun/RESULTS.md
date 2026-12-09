# IBS long-run split (HistData 2010-2026) — exploratory

Written 2026-12-10. **Not a new pre-registration**: it re-cuts the locked H1 rule of `research/ibs/PREREG.md`
(long when IBS < 0.2, SPXUSD + NSXUSD) with the unmodified `research/ibs/ibs_engine.mjs`, costs SPX 0.35 / NAS 1.0
index points round trip plus financing (rate minus 1.5% dividend), random-day null with 2,000 draws (the original
study used 5,000), seed 20261210. No new hypothesis, no new multiple-testing correction.

Data: HistData M1 (EST clock) supplied by the user as ZIPs: SPXUSD 2010-11-14..2026-11-13, NSXUSD 2010-11-14..2026-11-13.
**NSXUSD 2026-08 is missing** (file absent; NAS has 202 valid days in 2026 vs 224 for SPX). Duplicate timestamps dropped
(SPX 425, NAS 980). Code: `analyze.mjs`; numbers: `analysis.json`.

## Results (long only, locked costs; u = risk units per trade)

| Signal-day window | n | hit | mean u | random null | p | SPX n / mean | NAS n / mean |
|---|---|---|---|---|---|---|---|
| 2010-11..2015-12 | 440 | 52.7% | +0.046 | +0.010 | 0.25 | 217 / +0.077 | 223 / +0.016 |
| 2016-01..2025-07-10 | 835 | 56.5% | +0.125 | +0.033 | 0.0095 | 419 / +0.108 | 416 / +0.142 |
| 2025-07-11..2026-11 | 117 | 65.8% | +0.439 | +0.038 | 0.0005 | 57 / +0.346 | 60 / +0.527 |
| 2016-01..2026-11 (locked window) | 952 | 57.7% | +0.164 | +0.036 | 0.0005 | 476 / +0.137 | 476 / +0.191 |

The 2010-2015 row reproduces the earlier replication (n 440, +0.046, hit 52.7%); the 2016-2026 row reproduces the
earlier H1 (n 956, +0.165) up to the NAS 2026-08 gap and duplicate handling.

Reading: the edge is not stable over time. 2010-2015 alone is not significant. The latest 17 months (117 trades,
12.3% of trades) carry about one third of the total 2016-2026 gain (117 x 0.439 = 51 u of 952 x 0.164 = 156 u).
By year (mean u, SPX / NAS): 2018 -0.19 / -0.01, 2021 -0.13 / -0.08, 2022 +0.03 / -0.05 (see analysis.json `years`).

## HistData vs the user's MT5 feed (SPX, 2025-07-12..2026-11-13, 336 common valid days)

M1 -> M5, HistData EST clock -> UTC (+5h), MT5 server time -> New York (-7h wall clock). Best alignment at zero shift.
Daily IBS correlation 0.855, mean absolute difference 0.098; signal days: MT5 56, HistData 57, both 38 (about one third
of signal days differ). MT5 close is on average 7.3 points above HistData (stable offset; high-low range ratio median 1.000).
NAS was not compared (user's NAS MT5 file overlaps, HistData NAS not aligned yet).

Costs here are research-level, not MT5 Pro costs; the earlier audit in `research/ibs/PREREG.md` puts mean u near +0.10
for 2016-2026 with MT5 spreads and swaps.
