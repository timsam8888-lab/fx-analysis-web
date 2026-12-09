# LLM Council — chairman synthesis (2026-12-10)

All five advisors and all five peer reviewers agreed on:
1. C1 and C2 are filters (subsets of the baseline IBS trades), not new trades. Adding them to IBS would double size on the
   same days. Test them as REPLACEMENTS of the baseline.
2. A random-day null only re-tests IBS, and any subset of a Sharpe-0.84 strategy clears Sharpe >= 0.30 by inheritance.
   The right statistic is mean u of KEPT trades minus mean u of REMOVED trades, with a null that shuffles keep/drop labels
   across the baseline's signal days (strongest response, D; picked by all 5 reviewers).
3. The strict window 2010-2015 is underpowered (baseline n 440 and not significant there; and its weak result has already
   been seen). Report the minimum detectable effect before any result.
4. C3 (next-day intraday) is a decomposition of the baseline trade, not a candidate: report descriptively, no test slot.
5. C4 (VIX spike, up to 5 nights) is rare, clustered, overlaps IBS days, pays triple Friday swap: drop.
6. Deflate Sharpe for the project's ~24 trials; a pass licenses demo trading only; write a demo stop rule.

Disagreements and how the chairman resolved them:
- C2 (VIX): the Executor noted MT5 has no spot VIX. The user explicitly asked for VIX, so C2 stays on VIX (previous day's
  close), with the executability caveat recorded; no realized-vol substitute is added (it would be an extra fork).
- C1 and C2 bet on opposite regimes: both directions are pre-registered; both are tested; at most one is expected to hold.
- The Expansionist's multi-day exit (E1) and 2x sizing at IBS<0.1 (E2) were rejected by every reviewer as new degrees of
  freedom; the dose-response check (IBS < 0.1 vs 0.1-0.2) is kept as a DESCRIPTIVE mechanism check only.
- Executor's "no Friday entry" variant: kept as a descriptive cost check only (swap arithmetic), no test slot.
- Reviewers' extra points adopted: SPX and NAS are not independent confirmations (labels are shuffled within instrument,
  pooled statistic is the single test); program-level stop rule; demo-monitoring power is low (stated, not tested).
