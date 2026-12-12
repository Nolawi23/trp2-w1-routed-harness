# Memo: Pin Flash-Lite rather than route

*Basis: held-out runs (`RESULTS.md`, tag `best-heldout-v5`, `e839c03`, policy v5; `5×1`, free tiers, `$0.00` spend) and `CLAIMS.md`. `/route` and sub-task (`0.6.0`): built after the held-out runs, not evaluated (`RESULTS.md`; `CLAIMS.md` #4).*

## Recommendation

**Pin `google/gemini-3.5-flash-lite` (A) rather than route (Best) under these free-tier limits.** Best matched A's `1/5` passes at higher reference cost (`$0.366933` vs `$0.334570`), while pinned Lightning (B) passed `0/5`—only `2` of B's `5` tasks got real attempts (`3` were quota-limited with `0` successful calls), so B's result says nothing about Lightning's ability on those tasks (`RESULTS.md` §Per config, §Config B; `CLAIMS.md` R1).

## Evidence

- **Passes & cost:** Best `1/5` (`pyinfra`), `$0.366933` total/per pass; A `1/5`, `$0.334570`; B `0/5`, `$0.017644` (`2/5` counted) (`RESULTS.md` §Per config; `CLAIMS.md` R1).
- **Rate limits:** `9/10` A/Best runs (`5/5` A, `4/5` Best) ended on Google's `250,000` input-tokens-per-minute 429 (unretried by Pi); `4/5` B runs hit OpenRouter's `50/day` 429 (`RESULTS.md` §Config A–Best; `CLAIMS.md` R2, F5).
- **One switch:** Best switched once—`pyinfra` call `20`, `latency_over_target` (`10,336` vs `10,000` ms, failed `503`s excluded)—while engine advised tier `2` (`CLAIMS.md` F10, F12).
- **Lock & quota guard:** `gemini_signature_lock` refused `17` step-ups (calls `25–34`, `40–46`; `26` Lightning calls); `copier` call `17` step-down blocked by `quota_guard` (`24` < `25`), keeping tasks `3–5` on Flash-Lite (`RESULTS.md` §Config Best; `CLAIMS.md` R3, F12).
- **Source fix before switch:** Best `pyinfra` Flash-Lite edited `client.py` (call `19`), Lightning edited tests (call `21`); Flash-Lite earning the pass is **inferred** (A passed alone on Flash-Lite) (`RESULTS.md` §Config A, §Config Best; `CLAIMS.md` R4).

## Why routing didn't pay here

Best ran Flash-Lite only on `4/5` tasks (`RESULTS.md` §Config Best), switching on `pyinfra` after slow calls (`28.8 s`, `27.9 s`) pushed the median to `10,336` ms (`CLAIMS.md` R5, F10, F12). That one-way switch locked Lightning on, used `26/50` daily OpenRouter requests, and triggered `quota_guard` (`CLAIMS.md` R3, F12). Input-tokens-per-minute pacing letting A/Best run longer is **inferred** (`CLAIMS.md` R2, F5).

## What would change the recommendation

Re-evaluate if (**inferred**):
1. **Paid tier without `250,000` TPM / `50/day` caps** (or TPM pacing), avoiding 429 cutoffs (`CLAIMS.md` R2).
2. **Same-provider tier pair**, avoiding `gemini_signature_lock` on step-ups (`CLAIMS.md` #7, F12).
3. **A latency rule with margin above the observed trigger (`10,336` ms vs a `10,000` ms target)**, or one that ignores provider-side slowness, so switches follow task signals (`CLAIMS.md` R5, F12).

## Limits

- **Small sample:** `n=5`, `1` trial each; no significance claims (`RESULTS.md` §Per config; `CLAIMS.md` §Results).
- **Quota-limited B:** `0` calls on `copier`, `fusesoc`, `ytmusicapi`; `28` on `pyinfra` (`RESULTS.md` §Config B).
- **Cost comparison is weak (inferred):** `9` of `10` A and Best runs were cut off by the same input-tokens-per-minute 429, so the cost gap mostly reflects how many calls ran before the cutoff. Counting Harbor's extra usage on failed 503 messages would raise Best's cost further (`CLAIMS.md` F11).
- **Unproven cache pricing:** Pi reported `69.5%–86.8%` cached tokens on Flash-Lite free tier (`RESULTS.md` §Config A, §Config Best), listed "Not available" by Google; no raw response checked (`CLAIMS.md` #13, F7).
