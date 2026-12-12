> **DRAFT** (11 Dec 2026). Every failure seen in this project's runs, matched to a PREDICTIONS.md row where one fits. Events are in [notes/LOG.md](notes/LOG.md).

# Failures

**PREDICTIONS.md** was committed in `a440b49` (9 Dec 17:33 EAT) and sharpened in `19c0394` (18:25), before any held-out run. Its rows and probabilities:
- C, plugin release passed its health check: 0.25
- B, cached tokens misread: 0.30
- A, a floor silently disappears: 0.10
- Extra, parallel runs exceed the rate limit: 0.60
- Extra (not built), compaction resets the cache: 0.10

**One plugin run so far:** the Best switch-test smoke on 11 Dec 21:51. It failed on a real routing call, and it counts for PREDICTIONS.md row C (outcome 1: it happened). The cause is confirmed ("Plugin runs" below).

The failures "before the plugin" were plain Pi (no router loaded) or the infrastructure around it, so none can be the plugin's fault. They are listed for completeness, and because they shaped the plugin (pacing).

## Before the plugin

| Date (EAT) | Run | Failure | Plugin's fault? | PREDICTIONS.md row | Evidence |
|---|---|---|---|---|---|
| 2026-12-09 12:09 | Codespace, Pi 1.8.0, `google/gemini-2.5-flash-lite`, `macbre__sql-metadata-553` | Google 404 NOT_FOUND: model "no longer available to new users". Pi stopped after one call. Harbor: 0 exceptions, reward 0. The author recalls a 46 s runtime (chat only, **not independently verifiable**). | No (no plugin) | none | `notes/model-facts.md` ("Observed"). Run files stayed in the Codespace and are lost (KNOWN_GAPS.md #2). |
| 2026-12-11 14:56 and 15:03 | GitHub Actions run 48777753556 (`smoke.yml`), two attempts | "The job was not started because your account is locked due to a billing issue." | No | none | https://github.com/Nolawi23/trp2-w1-routed-harness/actions/runs/48777753556 (job annotation) |
| 2026-12-11 15:31 and 15:33 | Daytona, oracle, `macbre__sql-metadata-553` (two attempts) | `DaytonaAuthenticationError: Failed to create sandbox: Invalid credentials`. No sandbox, no reward. The author reports the cause as a wrong key value pasted (**not independently verifiable**). | No (setup, not the plugin) | none | `runs/smoke-daytona/20261211T123120Z__oracle__…/…/result.json`, `runs/smoke-daytona/20261211T123325Z__oracle__…/…/result.json` (local only) |
| 2026-12-11 15:42 | Daytona, Pi 1.8.0, `google/gemini-3.5-flash-lite` (free tier), `macbre__sql-metadata-553` | 7 × 503 "high demand" (retried after 2/4/8 s), then 429 per-minute quota (limit 15). Pi treats the 429 as non-retryable and ended the run after 9 successful calls with no edits. Reward 0; Harbor `exception_info` null. | No (no plugin; one trial, no concurrency) | none. Closest is "Extra: parallel runs exceed the rate limit", but that row needs several concurrent trials whose plugin budgets add up; this was one trial without the plugin. | `evidence/smoke/20261211T124235Z__pi-1.8.0__macbre__sql-metadata-553/` (`agent/pi.txt`, `agent/pi/sessions/*.jsonl`, `result.json`); `pi-ai/dist/utils/retry.js:4-28`, `:261-267` |

Not counted as a failure: Pi recorded cached tokens on the Flash-Lite free tier, where Google lists caching as "Not available". It is unproven either way, and it is the measurement risk behind PREDICTIONS.md row B ("cached tokens misread"). It goes under that row only if a plugin receipt, trace or RESULTS figure turns out to be wrong because of it (KNOWN_GAPS.md #14).

## Plugin runs

| Date (EAT) | Run | Failure | Plugin's fault? | PREDICTIONS.md row | Evidence |
|---|---|---|---|---|---|
| 2026-12-11 21:51 | Daytona, Best switch-test smoke starting on Lightning, `macbre__sql-metadata-553`; plugin 0.2.0, policy version 1 | The plugin loaded and Lightning answered calls 0–2. At call 3 the plugin switched to `google/gemini-3.5-flash-lite` (`set_model: "ok"`). That call failed with a provider error (HTTP 400), and Pi stopped after 3 successful calls. Reward 0; Harbor `exception_info` null. | Yes. The plugin switched to a model that rejects the session's history. Gemini 3+ requires a thought signature on function calls in the current turn; Pi 1.8.0 sends Lightning's tool calls without one (`pi-ai/dist/api/google-shared.js:159-162`, `:271-281`: another model's tool calls go out as plain `functionCall` parts; `pi-ai/dist/api/transform-messages.js:85-119` drops other models' signatures; Pi has no placeholder or setting for this), so Google answered 400 INVALID_ARGUMENT, as Google's "Thought signatures" page describes (https://aistudio.google.com/docs/thought-signatures.md?generate-content=true, read 11 Dec 2026). Confirmed by the other session from Pi's source; the Pi lines were rechecked against the Pi 1.8.0 npm tarball. Not transient and not a missing key: the request reached Google and failed on content validation. Pi retries neither 400 path. Fixed by the policy's `gemini_signature_lock` (policy version 3; KNOWN_GAPS.md #27) | Row C: "A run uses a plugin build that loads cleanly in Pi (no startup error) but fails on real routing calls…" Row C also says "My smoke run before full runs catches it early, but that still counts." **Row C, outcome 1 (happened).** The plugin loaded cleanly (trace line 1, no `load_error`) and failed on a real routing call in a Best tuning run. This was found from the run, not from a load check. It was caught by the design commitment for row C (a real routing call before full runs; DESIGN.md §6), before any held-out run. | `evidence/smoke/20261211T185149Z__Best-switchtest-lightning__macbre__sql-metadata-553/macbre__sql-metadata-553__KqNeYuw/agent/router/trace.jsonl` lines 1, 7-9; `…/agent/pi/sessions/*.jsonl`; `…/result.json`; `…/verifier/reward.txt` |

## Plugin bugs found before the held-out runs (not from a run)

| Found (EAT) | Bug | Plugin's fault? | PREDICTIONS.md row | Evidence |
|---|---|---|---|---|
| 2026-12-11, while making the `/testbed` change in `dcd61b1` (found by the other session) | With Pi started in `/root`, the payments/auth floors could never fire. The plugin turns a tool's path into a path relative to Pi's working folder, and keeps any path outside that folder absolute. The task's code is in `/testbed`, outside `/root`, so its paths stayed absolute and the relative floor globs (`**/payments/**`, `**/auth/**`) never matched them. Fixed by starting Pi in `/testbed` for A, B and Best, before any held-out run. | Yes, a plugin bug. | None. It was found in the code before any held-out run, not from a run. Row A ("a floor silently disappears") is about a run, and no run was affected. | `plugin/src/glob.ts:53-64`; `harbor_agents/routed_pi.py:76-78`, `:178-190` (`dcd61b1`); KNOWN_GAPS.md #28 |
