> **FINAL** (12 Dec 2026). Every failure seen in this project's runs, matched to a PREDICTIONS.md row where one fits. Events are in [notes/LOG.md](notes/LOG.md); held-out metrics are in [RESULTS.md](RESULTS.md).

# Failures

**PREDICTIONS.md** was committed in `a440b49` (9 Dec 17:33 EAT) and sharpened in `19c0394` (18:25), before any held-out run. Its rows and probabilities:
- C, plugin release passed its health check: 0.25
- B, cached tokens misread: 0.30
- A, a floor silently disappears: 0.10
- Extra, parallel runs exceed the rate limit: 0.60
- Extra (not built), compaction resets the cache: 0.10

**Plugin runs:**
- 11 Dec 21:51: Best switch-test smoke (plugin 0.2.0, policy v1). Failed on a real routing call — counts for PREDICTIONS.md row C (outcome 1: happened).
- 11 Dec 23:03–23:38: night run at `e839c03` (tag `best-heldout-v5`, policy v5): second switch test, B on `nesquena__hermes-webui-330_interface`, A on all 5 held-out tasks.
- 12 Dec 10:52–11:20: Best on all 5 held-out tasks (`runs/Best/run-all__20261212T075236Z.log`, tag `best-heldout-v5`).
- 12 Dec 11:30–11:42: B on the remaining 4 held-out tasks (`runs/B/run-all__20261212T083007Z.log`, `RUN_MIN_FREE_REQUESTS=0`).

Where each PREDICTIONS.md row stands and the final Brier score are in "PREDICTIONS.md outcomes" at the end.

The failures "before the plugin" were plain Pi (no router loaded) or the infrastructure around it, so none can be the plugin's fault. They are listed for completeness, and because they shaped the plugin (pacing).

## Before the plugin

| Date (EAT) | Run | Failure | Plugin's fault? | PREDICTIONS.md row | Evidence |
|---|---|---|---|---|---|
| 2026-12-09 12:09 | Codespace, Pi 1.8.0, `google/gemini-2.5-flash-lite`, `macbre__sql-metadata-553` | Google 404 NOT_FOUND: model "no longer available to new users". Pi stopped after one call. Harbor: 0 exceptions, reward 0. The author recalls a 46 s runtime (chat only, **not independently verifiable**). | No (no plugin) | none | `notes/model-facts.md:58`. Run files stayed in the Codespace and are lost (KNOWN_GAPS.md #2). |
| 2026-12-11 14:56 and 15:03 | GitHub Actions run 48777753556 (`smoke.yml`), two attempts | "The job was not started because your account is locked due to a billing issue." | No | none | https://github.com/Nolawi23/trp2-w1-routed-harness/actions/runs/48777753556 (job annotation) |
| 2026-12-11 15:31 and 15:33 | Daytona, oracle, `macbre__sql-metadata-553` (two attempts) | `DaytonaAuthenticationError: Failed to create sandbox: Invalid credentials`. No sandbox, no reward. The author reports the cause as a wrong key value pasted (**not independently verifiable**). | No (setup, not the plugin) | none | `runs/smoke-daytona/20261211T123120Z__oracle__…/…/result.json`, `runs/smoke-daytona/20261211T123325Z__oracle__…/…/result.json` (local only) |
| 2026-12-11 15:42 | Daytona, Pi 1.8.0, `google/gemini-3.5-flash-lite` (free tier), `macbre__sql-metadata-553` | 7 × 503 "high demand" (retried after 2/4/8 s), then 429 per-minute quota (limit 15). Pi treats the 429 as non-retryable and ended the run after 9 successful calls with no edits. Reward 0; Harbor `exception_info` null. | No (no plugin; one trial, no concurrency) | none. Closest is "Extra: parallel runs exceed the rate limit", but that row needs several concurrent trials whose plugin budgets add up; this was one trial without the plugin. | `evidence/smoke/20261211T124235Z__pi-1.8.0__macbre__sql-metadata-553/` (`agent/pi.txt`, `agent/pi/sessions/*.jsonl`, `result.json`); `pi-ai/dist/utils/retry.js:4-28`, `:261-267` |

Not counted as a failure: Pi recorded cached tokens on the Flash-Lite free tier, where Google lists caching as "Not available". It is unproven either way, and it is the measurement risk behind PREDICTIONS.md row B ("cached tokens misread"). It goes under that row only if a plugin receipt, trace or RESULTS figure turns out to be wrong because of it (KNOWN_GAPS.md #14).

## Plugin runs

| Date (EAT) | Run | Failure | Plugin's fault? | PREDICTIONS.md row | Evidence |
|---|---|---|---|---|---|
| 2026-12-11 21:51 | Daytona, Best switch-test smoke starting on Lightning, `macbre__sql-metadata-553`; plugin 0.2.0, policy version 1 | The plugin loaded and Lightning answered calls 0–2. At call 3 the plugin switched to `google/gemini-3.5-flash-lite` (`set_model: "ok"`). That call failed with a provider error (HTTP 400), and Pi stopped after 3 successful calls. Reward 0; Harbor `exception_info` null. | Yes. The plugin switched to a model that rejects the session's history. Gemini 3+ requires a thought signature on function calls in the current turn; Pi 1.8.0 sends Lightning's tool calls without one (`pi-ai/dist/api/google-shared.js:159-162`, `:271-281`; `pi-ai/dist/api/transform-messages.js:85-119`), so Google answered 400 INVALID_ARGUMENT. Fixed by `gemini_signature_lock` (policy v3; KNOWN_GAPS.md #27). | **Row C, outcome 1 (happened).** The plugin loaded cleanly (trace `:1`, no `load_error`) and failed on a real routing call in a Best tuning run, caught by the row C smoke-run commitment before any held-out run. | `evidence/smoke/20261211T185149Z__Best-switchtest-lightning__macbre__sql-metadata-553/macbre__sql-metadata-553__KqNeYuw/agent/router/trace.jsonl:1,7-9`; `…/agent/pi/sessions/*.jsonl:6,8,10,13`; `…/result.json`; `…/verifier/reward.txt` |
| 2026-12-11 23:04 | Night run, Best switch test starting on Flash-Lite, `macbre__sql-metadata-553`; plugin 0.5.0, policy version 5 | **No switch.** The engine advised "down" at all 24 decisions, and the policy refused each one with `step_down_blocked` (`progress_turns_in_a_row` never above 1; it needs 3). Then, at call 23, Google HTTP 429 on input tokens per minute (`GenerateContentInputTokensPerModelPerMinute-FreeTier`, limit 250,000). Pi didn't retry and ended. Reward 0. | No for the missing switch: policy refused as written. Partly for the 429: pacer limits RPM, not TPM (KNOWN_GAPS.md #31). | None (single trial; see outcomes). | `evidence/smoke/20261211T200324Z__Best-switchtest-flash-lite__macbre__sql-metadata-553/macbre__sql-metadata-553__eFVarzZ/agent/router/trace.jsonl:46,49`; `evidence/night__20261211T200323Z/1-switchtest.log` |
| 2026-12-11 23:09–23:13 | Night run, B (Lightning pinned, routing off), `nesquena__hermes-webui-330_interface` | Pi completed after 44 successful calls, no provider error. Reward 0 (`resolved: false`): the patch didn't pass the tests. | No (routing off; no provider error). | None | `runs/B/20261211T200728Z__B__nesquena__hermes-webui-330_interface/nesquena__hermes-webui-330_inter__Le43t46/agent/router/trace.jsonl` (`task_end`); `RESULTS.md:52` |
| 2026-12-11 23:13 | Night run, B on the other four held-out tasks | Not started: OpenRouter had 4 free requests left, below the night's threshold of 10 (run-config exit 75). | No: provider daily cap (50/day; KNOWN_GAPS.md #7). | None | `evidence/night__20261211T200323Z/2-B.log:53,56,59-64` |
| 2026-12-11 23:14–23:37 | Night run, A (Flash-Lite pinned, routing off) on all five held-out tasks | Every run ended on Google HTTP 429 `GenerateContentInputTokensPerModelPerMinute-FreeTier` (limit 250,000) after 14–23 successful calls: hermes-webui 19, pyinfra 21, copier 23, fusesoc 14, ytmusicapi 14. Pi didn't retry. Rewards: 1 (`pyinfra`), 0 on the other 4. | Not a routing fault (routing off). Partly a pacer gap: pacer spaces RPM, not TPM (KNOWN_GAPS.md #31). | None (single trial; see outcomes). | `runs/A/<stamp>__A__<task>/<trial>/agent/router/trace.jsonl` `provider_error` lines (hermes-webui `:40`, pyinfra `:37`, copier `:41`, fusesoc `:24`, ytmusicapi `:32`); `RESULTS.md:30-34` |
| 2026-12-12 10:52–11:20 | Best held-out (5 tasks, tag `best-heldout-v5`, policy v5) | 4/5 tasks ended on Google HTTP 429 `GenerateContentInputTokensPerModelPerMinute-FreeTier` (limit 250,000): hermes (call 17), copier (22), fusesoc (16, plus a 503 at call 4), ytmusicapi (18); all reward 0. `pyinfra` had 3 × Google 503 at calls 17 and 19, switched to Lightning at call 20 (`latency_over_target`, median 10,336 ms > 10,000 ms), had 17 step-up advisories refused by `gemini_signature_lock`, and completed at call 45 with reward 1. At `copier` call 17, `quota_guard` refused a step-down (24 < 25 OpenRouter requests left). | Partly for the 429s: pacer spaces RPM, not TPM. `latency_over_target`, `gemini_signature_lock`, and `quota_guard` behaved as specified in policy v5. | None (single trial; no floor missed; no compaction). | `runs/Best/run-all__20261212T075236Z.log`; `trace.filled.jsonl` lines: hermes `:36`, pyinfra `:32,:36-39,:49,:72,:80,:83`, copier `:33,:41`, fusesoc `:11,:34`, ytmusicapi `:37`; `RESULTS.md:73-77` |
| 2026-12-12 11:30–11:42 | B remaining 4 held-out tasks (`RUN_MIN_FREE_REQUESTS=0`, tag `best-heldout-v5`) | All 4 ended on OpenRouter HTTP 429 `free-models-per-day` (6 `provider_error` lines each, Pi retries 0–5): `pyinfra` after 28 successful calls (call 28 retry 0–5; OpenRouter used 26 → 54 of 50), and `copier`, `fusesoc`, `ytmusicapi` with 0 successful calls (call 0 retry 0–5; quota-limited). All reward 0. | No: OpenRouter 50/day free-tier cap (KNOWN_GAPS.md #7). | None (provider daily cap, single trial). | `runs/B/run-all__20261212T083007Z.log`; `trace.filled.jsonl` lines: pyinfra `:48,:50,:52-58`, copier `:4,:6-12`, fusesoc `:4-11`, ytmusicapi `:4,:6-12`; `RESULTS.md:53-56` |

Not counted as a failure: in B's night run (`nesquena`), the plugin counted 44 OpenRouter requests vs OpenRouter's 43 (`evidence/night__20261211T200323Z/2-B.log:6,48,53`). In today's 4 B runs, the plugin counted 46 (`pyinfra`) and 18 (`copier`, `fusesoc`, `ytmusicapi`) because it counts Pi retries + SDK retries (`plugin/src/router.ts:479-491`), while OpenRouter's "used" counted only the 28 successful calls (`26 → 54`, unchanged through 54 rejected attempts). Over-counting is in the safe direction for `quota_guard`.

## Plugin bugs found before the held-out runs (not from a run)

| Found (EAT) | Bug | Plugin's fault? | PREDICTIONS.md row | Evidence |
|---|---|---|---|---|
| 2026-12-11, while making the `/testbed` change in `dcd61b1` | With Pi started in `/root`, the payments/auth floors could never fire: task code is in `/testbed`, so relative floor globs (`**/payments/**`, `**/auth/**`) never matched absolute paths outside `/root`. Fixed by starting Pi in `/testbed` for A, B and Best before any held-out run. | Yes, a plugin bug. | None (found in code before any held-out run; row A requires a run to be affected). | `plugin/src/glob.ts:53-64`; `harbor_agents/routed_pi.py:76-78`, `:178-190` (`dcd61b1`); KNOWN_GAPS.md #28 |

## PREDICTIONS.md outcomes

Final scoring on 12 Dec 2026 after all held-out runs of A (5/5), B (5/5), and Best (5/5). Row B stays **UNRESOLVED** and is excluded from the Brier score.

| Row | P | Outcome | $(P - \text{outcome})^2$ | Evidence & Basis |
|---|---|---|---|---|
| C: plugin release passed its health check (`plugin-release-passed-healthcheck`) | 0.25 | **1 (happened)** | `0.5625` | 21:51 Best switch-test smoke loaded cleanly (`evidence/smoke/20261211T185149Z__Best-switchtest-lightning__macbre__sql-metadata-553/macbre__sql-metadata-553__KqNeYuw/agent/router/trace.jsonl:1`) then failed on call 3 with HTTP 400 (`trace.jsonl:7-8`, session `:13`). |
| B: cached tokens misread (`cache-hits-dropped-overnight`) | 0.30 | **UNRESOLVED** (excluded) | — | Raw provider response check was never performed (KNOWN_GAPS.md #14). Partial check: plugin receipts match Pi sessions exactly (e.g. B hermes 1,818,432/1,917,606, A pyinfra 461,301/561,744, `RESULTS.md:31,52`), and Pi reports 69.5–86.8% cached tokens on Flash-Lite free tier (`RESULTS.md:30-34,73-77`), unproven against Google billing. |
| A: a floor silently disappears (`payments-reviews-cheap-model`) | 0.10 | **0 (did not happen)** | `0.0100` | All 15 held-out runs loaded policy v5 through the strict loader (`trace.jsonl:1`, `RESULTS.md:127-141`); 0 decisions across all 15 traces had non-empty `floor.globs` and 0 `floor_unmet_abort` lines occurred (verified across `runs/{A,B,Best}/*/*/agent/router/trace.jsonl`). |
| Extra: parallel runs exceed the rate limit | 0.60 | **0 (did not happen as defined)** | `0.3600` | Every held-out run executed serially (`"n_concurrent_trials": 1` in all 15 job `config.json` files, e.g. `runs/Best/20261212T075237Z__Best__nesquena__hermes-webui-330_interface/config.json:14`), so no concurrent-trial overlap occurred. |
| Extra: compaction resets the cache (`cost-per-task-doubled`) | 0.10 | **0 (did not happen)** | `0.0100` | 0 `compaction` trace or session events across all 15 held-out runs; largest prompt was 64,998 tokens (`runs/A/20261211T203427Z__A__sigma67__ytmusicapi-909_interface/sigma67__ytmusicapi-909_interfac__BT5ooQK/agent/router/trace.jsonl:30`) vs 1M context window. |

**Brier score (4 resolved rows; Row B excluded as UNRESOLVED):**

$$\text{Brier} = \frac{1}{4}\sum_{i=1}^{4} (P_i - y_i)^2 = \frac{(0.25 - 1)^2 + (0.10 - 0)^2 + (0.60 - 0)^2 + (0.10 - 0)^2}{4} = \frac{0.5625 + 0.0100 + 0.3600 + 0.0100}{4} = \frac{0.9425}{4} = \mathbf{0.235625}$$

`PREDICTIONS.md:15` pre-registered an average over all 5 rows; with row B scored it would be `0.2065` (B=0) or `0.2865` (B=1).

**Why each miss happened (1–2 lines):**
- **Row C (P = 0.25, outcome = 1; largest penalty 0.5625):** Under-estimated the probability of a cross-provider runtime incompatibility; Pi's `thought_signature` requirement for Gemini 3+ wasn't checked in `pi-ai` source before running the first real Lightning → Flash-Lite switch.
- **Extra — parallel runs exceed the rate limit (P = 0.60, outcome = 0; penalty 0.3600):** Serial execution (`n_concurrent_trials: 1`) prevented the predicted multi-trial RPM collision, yet single-trial runs still hit Google's 250K input-tokens-per-minute 429 because pacing used only the RPM limit even though `notes/model-facts.md:41` listed 250K TPM.
- **Row A (P = 0.10, outcome = 0) & Extra — compaction (P = 0.10, outcome = 0):** Low-probability calibration held (`0.0100` each); strict schema loading + pre-run `/testbed` fix prevented silent floor loss, and prompts stayed far below 1M tokens.
