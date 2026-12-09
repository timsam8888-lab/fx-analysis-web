# Deviations and results pointer (written after the run; PREREG.md is left byte-identical to the hashed pre-run file)

## Deviations (append-only)
- D1 (before the run): VIX taken from the CBOE copy in `datasets/finance-vix` instead of Yahoo via Chrome (Chrome
  automation became stuck). Recorded in section 1 before hashing.
- D2 (before the run): the files could not be pushed to GitHub before the run (same Chrome problem). The SHA-256
  prefixes of PREREG.md, combo_engine.mjs, run.mjs and vix_daily.csv were posted in the chat with the user before the
  run (2026-12-10 ~03:10 Taipei) and checked with `sha256sum -c` immediately before it. This file and RESULTS.md
  were added after the run; PREREG.md itself still matches PREREG.sha256 (`sha256sum -c PREREG.sha256`).

## Results
See RESULTS.md. C1 NOT SUPPORTED (reversed); C2 NOT SUPPORTED (lenient: p 0.034 passes, Sharpe 0.76 < baseline 0.79
fails). Program-level stop applies.
- D3 (after the run, from the independent review): PREREG.md had first been appended in place, which broke its hash;
  the appended text was moved here and PREREG.md restored byte-for-byte (hash 47f38712... verified again).
