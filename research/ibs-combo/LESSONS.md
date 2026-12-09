# Lessons from earlier studies in this repo (input to research/ibs-combo)

| Study | Verdict | Why it failed / what held |
|---|---|---|
| ibs (SPX+NAS, HistData) | H1 long IBS<0.2 SUPPORTED 2016-2026 (mean u +0.165, SR 0.84); short DISPROVEN; FX+gold NOT SUPPORTED | Only robust edge found. Weak 2010-2015 (+0.046, n 440); losing years 2018, 2021 (bear / choppy regimes) |
| ibs-intl (7 non-US indices) | NOT REPLICATED (SR -0.45) | Edge may be US-specific or chance -> treat US IBS edge as fragile |
| ibs-etf-screen (103 ETFs) | NOT CONFIRMED (Tier A) | Naive per-trade 5x sizing across correlated names -> meaningless drawdown; bonds negative |
| ibs-tech-cap (5 tech ETFs, G=2) | WEAK out of sample (SR 0.59, DD -46%) | In-sample edge 4.5x larger than OOS -> selection effect dominates; correlated names fire together |
| intraday-momentum (Gao et al., SPX/NAS) | DISPROVEN (SR -1.40) | Published edge gone after costs; swap-free intraday is not automatically profitable |
| pattern-mtf (classic candlestick/chart patterns, MTF filter) | DISPROVEN (SR -1.66 / -0.86) | Mechanical patterns had no edge on any class after costs -> do not add pattern rules |
| trend-adaptive (cross-asset trend, 3k USD) | NOT SUPPORTED (SR 0.21, DD -57%) | Multi-week holds pay ~6%/yr broker swap; 0.01-lot rounding at small capital; weak second half |
| fx-carry-momentum, gold-calendar | not proven / exploratory | Monthly frequency -> low power |

Failure causes to design around:
1. Swap: broker long swap ~6%/yr of notional (rate + markup). Fatal for multi-week holds; ~10-35% of the edge for 1-night holds.
2. Spread + commission: fatal for small intraday edges (intraday momentum).
3. Low power: monthly or rare signals cannot be confirmed.
4. Selection / data mining: ~20 hypotheses tested so far; in-sample strength shrinks out of sample.
5. Correlated stacking: SPX and NAS fire on the same days -> need a portfolio gross cap.
6. Regime: IBS long loses in persistent downtrends (2018 Q4, 2022) -> candidate filters target this.
7. Feed mismatch: HistData vs user's MT5 disagree on ~1/3 of signal days -> results are approximations of the account.
