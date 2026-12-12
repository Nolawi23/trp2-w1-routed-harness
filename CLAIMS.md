> **FINAL** (12 Dec 2026). Every claim this submission makes, with its `file:line` evidence, confidence, and kind (`documented` / `observed` / `inferred`). Inferences are never upgraded to documented. Events behind each claim are in [notes/LOG.md](notes/LOG.md); held-out metrics are in [RESULTS.md](RESULTS.md).

# Claims

**Confidence**
- **high:** shown by a committed file, by source code, or by committed run artifacts in `runs/` or `evidence/`.
- **medium:** source reading or fake-Pi tests not yet reproduced in a real run, or a single isolated observation.
- **low:** an inference, or an observation with another possible cause.

**Kind**
- **documented:** stated by provider docs, specs, tutor rulings, or code reading without a live run observation.
- **observed:** directly recorded in committed run artifacts, traces, sessions, `RESULTS.md`, or passing unit tests.
- **inferred:** deduced from observations; not directly proven by logs or raw provider responses.

## Process

| # | Claim | Evidence | Confidence | Kind |
|---|---|---|---|---|
| 1 | Failure predictions were committed before the held-out tasks were known. | `PREDICTIONS.md:1-15` (`a440b49`, 9 Dec 17:33 EAT; sharpened `19c0394`, 18:25); `HELDOUT.md:1-9` posted 11 Dec 14:33 and committed in `532e9b7`. | high | documented |
| 2 | Which attempt counts is fixed by a rule committed before any held-out run, never by reward: the first attempt with at least one successful LLM call. | `eval/results.py:57-67` (`ATTEMPT_RULE`, committed in `3089bd0` before held-out runs); `RESULTS.md:9`. | high | documented |
| 3 | No held-out id × config is left out of `RESULTS.md`; trials with 0 successful calls are shown scored 0 with their quota/error reason. | `eval/results.py:678-698,801-808`; `RESULTS.md:54-56,108-110` (B `copier`, `fusesoc`, `ytmusicapi` shown scored 0, `quota-limited (0 successful calls)`). | high | observed |
| 4 | Per the tutor's ruling, the original held-out runs at tag `best-heldout-v5` (`e839c03`, policy v5) are the graded result; the plugin `0.6.0` `/route` and sub-task demo is reported separately and not a graded row. | `notes/LOG.md:473-480` (Slack ruling, **not independently verifiable** in repo); `RESULTS.md:3-5`. | medium (ruling is Slack-only); high for repo tag `e839c03` | documented |

## Plugin

| # | Claim | Evidence | Confidence | Kind |
|---|---|---|---|---|
| 5 | The policy loader refuses to start rather than guess: it rejects missing, misspelled, or unknown keys, models with no tier, and inverted tier pricing. | `plugin/src/policy.ts:158-173`; `plugin/test/policy.test.ts:82,94,117,222,232` (committed `d215e3d`). | high | observed |
| 6 | The switch-cost estimate reproduces the brief's worked example (warm 60K prefix, read 0.05×, write 1.25×, 1/5 target price → stay 3,000 vs switch 15,000 input-token equivalents). | `plugin/test/estimator.test.ts:136-139`. | high | observed |
| 7 | A model change decided at `turn_end` takes effect at the very next call. Observed both failing (Lightning → Flash-Lite at call 3 drew Google HTTP 400 missing `thought_signature`) and succeeding end-to-end (Flash-Lite → Lightning at Best pyinfra call 20, which then answered 26 calls and finished with reward 1). | `evidence/smoke/20261211T185149Z__Best-switchtest-lightning__macbre__sql-metadata-553/macbre__sql-metadata-553__KqNeYuw/agent/router/trace.jsonl:7-8`, session `:6,8,10,13`; `runs/Best/20261212T075600Z__Best__pyinfra-dev__pyinfra-1679_interface/pyinfra-dev__pyinfra-1679_interf__cntY7de/agent/router/trace.filled.jsonl:39,80,83`, session `:50,53,103`; Pi `dist/core/agent-session.js:521-527`. | high | observed |
| 8 | A plugin that fails to load fails the trial visibly: Pi exits 1 and Harbor raises. | Pi `dist/core/extensions/loader.js:541-569`, `dist/main.js:834-842`; Harbor `agents/installed/pi.py:577-580`, `installed/base.py:1084-1093`. | medium (source only, not seen in a run) | documented |
| 9 | A, B, and Best all load the same plugin (`0.5.0`, policy v5) and pace requests identically; A and B run with `ROUTER_OFF=1` (`routing_off` logged, model never changed). | `plugin/src/router.ts:232,247,373-395`; `RESULTS.md:127-141` (`plugin_loaded` `0.5.0 / 5` on all 15 trials, `routing_off` on A and B); `pace` lines in `runs/{A,B,Best}/*/*/agent/router/trace.filled.jsonl`. | high | observed |
| 10 | Sub-task routing (`plugin 0.6.0`, non-graded demo) spawns a fresh-context child session with its own trace and cache scope (`subtask-1`), completing 15 Flash-Lite calls (\$0.02114245) and logging a `subtask` summary record in the parent trace. | `evidence/smoke-subtask/20261212T090731Z__Best-subtask-demo__macbre__sql-metadata-553/macbre__sql-metadata-553__FrsJKj4/agent/router/trace.jsonl:1,4`; `…/agent/router/subtasks/1/trace.jsonl:1,3,31,34`; `…/agent/pi/sessions/2026-12-12T09-08-39-769Z_01a26982-f4d9-7536-af36-dd3819e4ae8c.jsonl:6-8`. | high (n=1 demo) | observed |

## Measurements from the smoke run

One task (`macbre__sql-metadata-553`), Flash-Lite pinned, plain Pi with no plugin, on 11 Dec.

| # | Claim | Evidence | Confidence | Kind |
|---|---|---|---|---|
| 11 | In the plain-Pi smoke run, the first prompt was 1,435 tokens and the largest 21,702 (held-out prompts later peaked at 64,998 tokens). | `evidence/smoke/20261211T124235Z__pi-1.8.0__macbre__sql-metadata-553/…/agent/pi/sessions/*.jsonl`; held-out peak `runs/A/20261211T203427Z__A__sigma67__ytmusicapi-909_interface/sigma67__ytmusicapi-909_interfac__BT5ooQK/agent/router/trace.jsonl:30`. | high for these runs; low as a general claim | observed |
| 12 | One path-heavy tool result came to ~2.4 chars/token vs the plugin's 4 chars/token estimate. | Same smoke session, calls 3–4: prompt rose 1,929 → 19,590 tokens for 42,695 chars + 122 output tokens (`KNOWN_GAPS.md` #23). | medium (one tool result) | observed |
| 13 | Pi recorded 110,032 cached tokens (73.6% of prompt) in the smoke run and 69.5%–86.8% in held-out Flash-Lite runs, though Google's pricing page lists free-tier caching as "Not available". | `evidence/smoke/20261211T124235Z__pi-1.8.0__macbre__sql-metadata-553/…/agent/pi/sessions/*.jsonl`; `evidence/sources/gemini-pricing-flash-lite.md`; `RESULTS.md:30-34,73-77`. | high that Pi recorded them; **low** that Google cached/discounted them (no raw response saved, KNOWN_GAPS.md #14) | observed (Pi output) / inferred (billing) |

## Results (held-out, tag `best-heldout-v5`, `e839c03`, n=5 × 1 trial)

All numbers from [RESULTS.md](RESULTS.md) (generated by `eval/results.py`, policy v5 prices in `policy/policy.yaml`). Free tiers: actual spend \$0.00. No statistical significance claims (`n=5`, 1 trial each).

| # | Claim | Evidence | Confidence | Kind |
|---|---|---|---|---|
| R1 | Pass rates and reference costs: **A** passed 1/5 (`pyinfra`, \$0.334570 total & per pass); **B** passed 0/5 (\$0.017644 across 2 counted tasks; 3 tasks quota-limited at 0 calls); **Best** passed 1/5 (`pyinfra`, \$0.366933 total & per pass). | `RESULTS.md:3,30-34,52-56,73-77,95-99`. | high | observed |
| R2 | Google's 250,000 input-tokens-per-minute free-tier limit (`GenerateContentInputTokensPerModelPerMinute-FreeTier`) ended all 5 A runs and 4/5 Best runs (`hermes`, `copier`, `fusesoc`, `ytmusicapi`); OpenRouter's 50/day free-tier limit ended 4/5 B runs (`pyinfra` after 28 calls; `copier`, `fusesoc`, `ytmusicapi` at 0 calls). | `RESULTS.md:30-34,52-56,73-77`; `notes/LOG.md:506,513,527`; `runs/Best/…/trace.filled.jsonl` (hermes `:36`, copier `:41`, fusesoc `:34`, ytmusicapi `:37`); `runs/B/…/trace.filled.jsonl` (pyinfra `:50`, copier/fusesoc/ytmusicapi `:4`). | high | observed |
| R3 | In Best `copier` call 17, the engine advised stepping down (`progress_turns_in_a_row=3`, 0 failures) and `quota_guard` refused it (24 OpenRouter requests left < `quota_guard_min_remaining` 25), keeping tasks 3–5 on Flash-Lite. | `runs/Best/20261212T080332Z__Best__copier-org__copier-2646/copier-org__copier-2646__PFzerwd/agent/router/trace.filled.jsonl:33`; `RESULTS.md:75-77`; `notes/LOG.md:499`. | high | observed |
| R4 | In Best `pyinfra`, Flash-Lite made the source edit (`client.py`) at call 19 and Lightning made the test-file edit (`test_sshuserclient.py`) at call 21; Flash-Lite's source edit likely earned the pass (assuming the grader applies its own tests; A's Flash-Lite alone also passed `pyinfra`). | `runs/Best/20261212T075600Z__Best__pyinfra-dev__pyinfra-1679_interface/pyinfra-dev__pyinfra-1679_interf__cntY7de/agent/pi/sessions/2026-12-12T07-57-22-199Z_01a26941-af96-7546-9bf7-94626c271b3d.jsonl:50,55`; `RESULTS.md:31,74`; `notes/LOG.md:498,504`. | low | inferred |
| R5 | Refuted earlier inference: Best `pyinfra`'s call 20 latency step-down was **not** caused by failed 503 attempts entering the window (see F10). Why the successful attempts of calls 16 (28.8 s) and 19 (27.9 s) were slow remains unproven. | `notes/LOG.md:510-512`; `runs/Best/20261212T075600Z__Best__pyinfra-dev__pyinfra-1679_interface/pyinfra-dev__pyinfra-1679_interf__cntY7de/agent/router/trace.filled.jsonl:30-39`. | high (refutation) / low (cause of slow calls) | observed (refutation) / inferred (unproven cause) |

## Findings nobody asked about

Things found along the way that the brief didn't ask for. Each could trip up anyone running Pi under Harbor.

| # | Finding | Evidence | Confidence | Kind |
|---|---|---|---|---|
| F1 | **Harbor breaks Pi's Google models unless a hidden flag is passed.** Harbor 0.28.0 renames `google` to `gemini`, which Pi 1.8.0 rejects; `--sm` (`--skip-model-parsing-and-provider-mapping`, `hidden=True`) preserves `google/<model>`. | Harbor `agents/agent_auth_resolution.py:312`, `cli/jobs.py:669-678`, `:1728-1730`; Pi `dist/core/model-resolver.js:322-330`; `evidence/smoke/20261211T124235Z__pi-1.8.0__macbre__sql-metadata-553/config.json`. | high | observed |
| F2 | **Harbor silently drops a model setting it can't parse.** `parse_model_name` returns `(None, model)` instead of failing. | Harbor `agents/agent_auth_resolution.py:324-341`; `notes/harbor-findings.md`. | high (by source) | documented |
| F3 | **A provider error looks like a failed fix.** Pi exits 0 in `--mode json` even when its last call failed, so Harbor reports `exception_info: null` and reward 0, indistinguishable from a wrong patch. | Pi `dist/modes/print-mode.js:18`, `:117-139`; `RESULTS.md:30-34,53-56,73-77` (14 trials with provider errors, 0 Harbor exceptions). | high | observed |
| F4 | **Pi 1.8.0's default Google model (`gemini-2.5-flash-lite`) is refused by Google (HTTP 404).** Pi's built-in catalog is not a reliable source for prices or availability. | `notes/model-facts.md:7,21,58`; `notes/harbor-findings.md:53`. | high (catalog) / medium (404, Codespace logs lost) | documented / observed |
| F5 | **Pi doesn't retry Google's per-minute quota 429** ("Quota exceeded" / "billing" match Pi's non-retryable patterns), even when Google's response specifies a short `retryDelay`. | Pi `pi-ai/dist/utils/retry.js:4-28` (`:17-18`), `:261-267`; `evidence/smoke/20261211T124235Z__pi-1.8.0__macbre__sql-metadata-553/…/agent/pi.txt`; all 9 Google 429s in `runs/A` and `runs/Best` (1 `provider_error` each). | high | observed |
| F6 | **Failed 503 attempts appear to count toward Google's per-minute RPM limit.** 16 requests in 45.8 s drew a 15-RPM 429 when only 9 had succeeded. | `evidence/smoke/20261211T124235Z__pi-1.8.0__macbre__sql-metadata-553/…/agent/pi.txt`; `notes/LOG.md` (11 Dec 15:42). | low | inferred |
| F7 | **Free-tier cached tokens:** see Claim 13. Either Google caches on Flash-Lite free tier despite its pricing page or Pi's mapping misreports. | Claim 13; `RESULTS.md:30-34,73-77`. | low | inferred |
| F8 | **Pi retries OpenRouter's daily-limit 429 up to 5 times per call (`retry` 0–5), unlike Google's quota 429 (0 retries).** Combined with `provider_max_retries=2`, each failing OpenRouter call emits 6 `provider_error` lines and 18 counted HTTP requests (`6 × 3`). | `runs/B/20261212T083007Z__B__pyinfra-dev__pyinfra-1679_interface/pyinfra-dev__pyinfra-1679_interf__yHTGhiT/agent/router/trace.filled.jsonl:1,50,52-57`; `runs/B/20261212T083446Z__B__copier-org__copier-2646/copier-org__copier-2646__W3sdqi6/agent/router/trace.filled.jsonl:1,4,6-11`; `plugin/src/router.ts:479-491`; `notes/LOG.md:529,534-535`. | high | observed |
| F9 | **OpenRouter's `"used"` counter counts only successful requests, and served 4 requests past the 50/day limit.** `"used"` rose `26 → 54` during B `pyinfra`'s 28 successful calls and stayed `54` through 54 rejected 429 attempts (`copier`, `fusesoc`, `ytmusicapi`, 18 plugin-counted each); enforcement lag is inferred. | `runs/B/run-all__20261212T083007Z.log`; `runs/B/20261212T083007Z__B__pyinfra-dev__pyinfra-1679_interface/pyinfra-dev__pyinfra-1679_interf__yHTGhiT/agent/router/trace.filled.jsonl:48,57`; `notes/LOG.md:520-521,532-533`. | high (counts) / low (lag cause) | observed (counts) / inferred (enforcement lag) |
| F10 | **Failed 503 attempts are excluded from the router's latency window.** `onAssistantEnd` returns on `stopReason === "error"` before `latency.record()`, and `before_provider_request` resets `attemptStart` before each retry. Best `pyinfra` call 20's `recent_ms = [6472, 28791, 10336, 3641, 27898]` came solely from the winning attempts of calls 15–19 (excluding 503 latencies `9974`, `3597`, `3767` ms). | `plugin/src/router.ts:411-430,481`; `runs/Best/20261212T075600Z__Best__pyinfra-dev__pyinfra-1679_interface/pyinfra-dev__pyinfra-1679_interf__cntY7de/agent/router/trace.filled.jsonl:30-39`; `notes/LOG.md:507,511`. | high | observed |
| F11 | **Harbor's token totals include `usage` from failed 503 assistant messages, whereas `eval/results.py` sums only successful calls.** Best `fusesoc` differs by +10,424 input / +579 output tokens (359,877 vs 349,453; 14,451 vs 13,872) and Best `pyinfra` by +77,375 input / +3,768 output tokens (1,368,793 vs 1,291,418; 47,740 vs 43,972). | `RESULTS.md:118,120`; `eval/results.py:411-415,506-511`; `runs/Best/20261212T081220Z__Best__olofk__fusesoc-776_interface/olofk__fusesoc-776_interface__KdkhkeN/result.json`; `runs/Best/20261212T075600Z__Best__pyinfra-dev__pyinfra-1679_interface/pyinfra-dev__pyinfra-1679_interf__cntY7de/result.json`. | high | observed |
| F12 | **Best's only switch across 5 held-out tasks was latency-triggered, and `gemini_signature_lock` then refused 17 step-ups.** At `pyinfra` call 20, `latency_over_target` stepped down Flash-Lite → Lightning (median 10,336 ms > 10,000 ms; engine advised tier 2); the lock then blocked all 17 step-up advisories (calls 25–34, 40–46). | `runs/Best/20261212T075600Z__Best__pyinfra-dev__pyinfra-1679_interface/pyinfra-dev__pyinfra-1679_interf__cntY7de/agent/router/trace.filled.jsonl:39,49,72`; `RESULTS.md:74,83`; `notes/LOG.md:495-496`. | high | observed |
