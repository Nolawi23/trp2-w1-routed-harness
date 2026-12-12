> **DRAFT** (11 Dec 2026). Every claim this submission makes, with its evidence and how confident it is. Claims about results are added after the held-out runs, from RESULTS.md only. Events behind each claim are in [notes/LOG.md](notes/LOG.md). Plugin line numbers refer to the working tree on 11 Dec.

# Claims

**Confidence**
- **high:** shown by a committed file, by source code, or by a run in `evidence/`.
- **medium:** source reading or fake-Pi tests, not yet seen in a real run; or one observation.
- **low:** an inference, or an observation with another possible cause.

## Process

| # | Claim | Evidence | Confidence |
|---|---|---|---|
| 1 | Failure predictions were committed before the held-out tasks were known. | `PREDICTIONS.md`: `a440b49` (9 Dec 17:33 EAT), sharpened in `19c0394` (18:25). The held-out list was posted 11 Dec 14:33 and committed in `532e9b7`. | high |
| 2 | Which attempt counts is fixed by a rule set before any held-out run, and never by reward: the first attempt with at least one successful LLM call. | `eval/results.py` (`ATTEMPT_RULE`), printed at the top of RESULTS.md. | medium; high once `eval/results.py` is committed before the first held-out run (it is untracked today) |
| 3 | No held-out id × config is left out of RESULTS.md. Without a successful call, the last attempt is shown scored 0, with the reason (quota, provider error, infra); with no attempt, the row says "no run". | `eval/results.py` (`task_table`, `no_success_marker`); tested on `runs/smoke-daytona` and on scratch configs (11 Dec). | high |

## Plugin

| # | Claim | Evidence | Confidence |
|---|---|---|---|
| 4 | The policy loader refuses to start rather than guess. It rejects a missing, misspelled or unknown key, a model with no tier (there is no default tier) and a higher tier priced below a lower one. | `plugin/src/policy.ts:158-173`; tests in `plugin/test/policy.test.ts` ("a missing top-level key" :82, "a misspelled key…" :94, "an unknown key: there is no default tier to set" :117, price order :222, :232); core committed in `d215e3d` | high (unit tests) |
| 5 | The switch-cost estimate reproduces the brief's example. A warm 60K prefix (read 0.05×, write 1.25×, target at 1/5 the price) gives stay = 3,000 and switch = 15,000 input-token equivalents. | `plugin/test/estimator.test.ts:136-139` | high (unit test) |
| 6 | A model change decided at `turn_end` takes effect at the very next call. In the 21:51 switch-test smoke, after `set_model` returned "ok", the next assistant message (session line 13) came from `google/gemini-3.5-flash-lite`; the messages before it were Lightning's. That same call failed with Google's HTTP 400 ("Function call is missing a thought_signature in functionCall parts"), so a Lightning→Gemini switch inside one session does not lead to a working session. This claim does not say that switching works end to end. | `evidence/smoke/20261211T185149Z__Best-switchtest-lightning__macbre__sql-metadata-553/macbre__sql-metadata-553__KqNeYuw/agent/pi/sessions/2026-12-11T18-53-00-992Z_01a26673-96c0-71b5-bc15-42ae60ccb28b.jsonl` (lines 6, 8, 10: `openrouter`; line 13: `google`, error); `evidence/smoke/20261211T185149Z__Best-switchtest-lightning__macbre__sql-metadata-553/macbre__sql-metadata-553__KqNeYuw/agent/router/trace.jsonl` lines 7-8 (`provider_error` 400; decision with `applied.set_model: "ok"`). Source reading: Pi `dist/core/agent-session.js:521-527`; `plugin/PI-1.8.0-API.md:80-91`. One session (n=1). | high that the change takes effect at the next call (n=1); not claimed: a working session after a switch (KNOWN_GAPS.md #26, #27) |
| 7 | A plugin that fails to load fails the trial visibly: Pi exits 1, and Harbor raises. | Pi `dist/core/extensions/loader.js:541-569`, `dist/main.js:834-842`; Harbor `agents/installed/pi.py:577-580`, `installed/base.py:1084-1093` | medium (source only, not seen in a run) |
| 8 | A, B and Best are paced the same way: A and B load the plugin with `ROUTER_OFF=1`, which never changes the model but still paces. | `plugin/src/router.ts:11`, `:233`; `plugin/test/pacer.test.ts:65` | medium (uncommitted; fake Pi only) |

## Measurements from the smoke run

One task (`macbre__sql-metadata-553`), Flash-Lite pinned, plain Pi with no plugin, on 11 Dec.

| # | Claim | Evidence | Confidence |
|---|---|---|---|
| 9 | The first prompt was 1,435 tokens and the largest 21,702, not the ~33K in the tutors' guide. | `evidence/smoke/20261211T124235Z__pi-1.8.0__macbre__sql-metadata-553/…/agent/pi/sessions/*.jsonl` (assistant `usage`) | high for this run; low as a general claim (one task, one model) |
| 10 | One path-heavy tool result came to about 2.4 characters per token, against the plugin's estimate of 4. | Same session, calls 3 and 4: the prompt went from 1,929 to 19,590 tokens, for 42,695 characters plus 122 output tokens (KNOWN_GAPS.md #23) | medium (one tool result) |
| 11 | Pi recorded 110,032 cached tokens (73.6% of 149,591 prompt tokens) on the Flash-Lite free tier, where Google lists context caching as "Not available". | Same session; `evidence/sources/gemini-pricing-flash-lite.md` | high that Pi recorded them; **low** that Google cached or discounted them: no raw response was saved (KNOWN_GAPS.md #14) |

## Results

To be added after the held-out runs, from RESULTS.md only.

## Findings nobody asked about

Things found along the way that the brief didn't ask for. Each could trip up anyone running Pi under Harbor.

| # | Finding | Evidence | Confidence |
|---|---|---|---|
| F1 | **Harbor breaks Pi's Google models unless a hidden flag is passed.** Harbor 0.28.0 renames the provider `google` to `gemini`, a name Pi 1.8.0 doesn't have. Passing `--sm` (`--skip-model-parsing-and-provider-mapping`, `hidden=True`) sends `google/<model>` through unchanged. | Harbor `agents/agent_auth_resolution.py:312`, `cli/jobs.py:669-678`, `:1728-1730`; Pi `dist/core/model-resolver.js:322-330`. The 11 Dec smoke run used it and reached Google: `evidence/smoke/…pi-1.8.0…/config.json` (`"skip_model_parsing": true`, `"model_name": "google/gemini-3.5-flash-lite"`). | high |
| F2 | **Harbor silently drops a model setting it can't parse.** `parse_model_name` returns `(None, model)` instead of failing. The model reaches Pi with no provider and no key, and Harbor raises no error. | Harbor `agents/agent_auth_resolution.py:324-341`; `notes/harbor-findings.md` | high by source; not reproduced in a run |
| F3 | **A provider error looks like a failed fix.** Pi exits 0 in `--mode json` even when its last call failed, so Harbor reports `exception_info: null` and reward 0, the same as a wrong patch. | Pi `dist/modes/print-mode.js:18`, `:117-139`. Seen twice: 9 Dec, a Google 404 (run files lost, `notes/model-facts.md:58`); 11 Dec, a 429 (`evidence/smoke/…pi-1.8.0…/…/result.json`). | high |
| F4 | **Pi 1.8.0's default Google model is refused by Google.** `gemini-2.5-flash-lite` is still in Pi's catalog, as its cheapest Flash-Lite at $0.10 / $0.40. Google answers 404 NOT_FOUND, "no longer available to new users". Pi's catalog is therefore not a source for prices or availability. | `notes/model-facts.md:7`, `:21`, `:58`; `notes/harbor-findings.md:53` | high for the catalog entry; medium for the 404 (run files lost with the Codespace) |
| F5 | **Pi doesn't retry a per-minute quota 429.** The message contains "Quota exceeded" and "billing", which match Pi's non-retryable patterns. So a 15-RPM limit ends the run, though Google's message says "Please retry in 19.23802066s". Pi retries 503s only three times, after 2, 4 and 8 s. | Pi `pi-ai/dist/utils/retry.js:4-28` (`:17`, `:18`), `:261-267`, `:163-166`; `evidence/smoke/…pi-1.8.0…/…/agent/pi.txt` | high |
| F6 | **Failed 503 attempts seem to count toward Google's per-minute limit.** 16 requests in 45.8 s drew a 429 at a 15 RPM limit, though only 9 had succeeded. | Same run (`notes/LOG.md`, 11 Dec 15:42). Google doesn't say. | low (inference) |
| F7 | **Free-tier cached tokens**: see claim 11. Either Google caches on the free tier although its pricing page says "Not available", or Pi's mapping misreports. | Claim 11 | low |
