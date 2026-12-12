# Design detail (moved from DESIGN.md)

Detailed background, rejected pool options, extended smoke-run narratives, and Pi/Harbor source citations moved from [DESIGN.md](../DESIGN.md) to keep `DESIGN.md` within its 2-page (≤ 1000-word) limit. Line numbers and evidence labels are preserved as written in the 11 Dec `DESIGN.md` draft.

## How it loads (extended source citations)

- **In Harbor.** Harbor runs `pi --print --mode json --session-dir … --model M {extension_args}{cli_flags}"$instr"` (`harbor/agents/installed/pi.py:558-582`).
  - `--ak` can't add `-e`, because agent options forbid extra keys (`agents/options.py:53`).
  - So the plugin comes in through a custom agent class (`--agent module:Class`, `agents/factory.py:25-28`, `:141-155`). The class uploads `plugin/` and `policy/` in `configure()` (`agents/installed/base.py:1173-1180`) and adds `--extension` in `build_cli_flags` (`base.py:901-903`).
  - Pi itself is pinned with `--ak version=1.8.0` (`pi.py:263-282`).
  - Harbor copies `/logs/agent` into the trial's `agent/` folder, which is where traces and receipts are collected (`trial/trial.py:818-824`).
- **In Pi.**
  - Pi loads the TypeScript through jiti, with no build step (`plugin/PI-1.8.0-API.md:20`).
  - A load error makes Pi exit 1, and Harbor then raises for the trial (`pi-coding-agent/dist/core/extensions/loader.js:541-569`, `dist/main.js:834-842`; Harbor `pi.py:577-580`, `base.py:1084-1093`).
  - An error inside a handler is caught, and Pi carries on with the model it has (`dist/core/extensions/runner.js:828-853`).

## 0. Pool (rejected options and reachability)

- **Rule.** Two models from different makers, at least 3× apart on both input and output price, at $0 spend.
  - "Provider" means "the company behind the model, not necessarily the API service you're accessing it through" (Maedot, tutor, Slack #all-general, 9 Dec).
  - Reference prices are provider-reported usage × published paid prices, which a tutor accepted on 11 Dec (KNOWN_GAPS.md #6).
- **Reachable.** Daytona Tier 1 sandboxes reach only a whitelist: Gemini, OpenRouter, Groq, Cerebras and Hugging Face are on it; NVIDIA's own API, Mistral, Together and GitHub Models are not (KNOWN_GAPS.md #19).
- **Rejected:**
  - 3.8 Flash and 4-Hydrogen as A: 20 requests a day.
  - Groq: 8K TPM free.
  - Cerebras gpt-oss-120b: 30K uncached TPM is about one ~20K-token call a minute; also 5 RPM and a 65K free context.
  - Hugging Face: no free credits.
  - Mistral: no free API since early November 2026, per third-party quotes of Mistral's docs.
  - OpenCode's free models: "Free-tier chat models require OpenCode and return HTTP 403 from Pi" (Abdulhamid, Slack #all-resources, 8 Dec). The tutors' guide adds that they need a funded Console workspace; that guide isn't in the repo, so this part is **not independently verifiable**.
  - Cerebras qwen-3.8-27b had usable limits but runs on trial credits. So Flash-Lite is not the only A with enough daily requests for five tasks; it is the one without trial credits.
- **Prices and limits come from the providers' pages, never from Pi's catalog.** Pi 1.8.0 still lists `gemini-2.5-flash-lite` at $0.10 / $0.40, and Google rejected it with a 404 on 9 Dec (`notes/model-facts.md:3`, `:21`; `notes/harbor-findings.md:53`).
- Full reasons: `notes/LOG.md` (11 Dec, pool research and pool decision). Dated excerpts of the pages behind these prices, limits and the whitelist: `evidence/sources/`.

## 1. Engines and interface (test history and earlier line refs)

- **Interface input & config:** `suggest()` takes the run signals plus `current_tier` and `max_tier` (`types.ts:12-35`). Both `rules` and `score` are tuned in `plugin/engines.config.yaml` and chosen with `ROUTER_ENGINE` (`plugin/src/engines/index.ts:11-20`; `plugin/src/router.ts:113-116`).
- **Floor fail-closed citation (11 Dec `dcd61b1`):** when `gemini_signature_lock` forbids a floor's tier, the router ends the session before the call (`floor_unmet_abort`, `plugin/src/router.ts:301-319`; policy version 4; moved to `router.ts:334-351` at `e839c03`).
- **Tests (earlier milestones):** 105 tests at `d215e3d` (core) and 134 at `0cf289f` (Pi wiring), both counts from the commit messages; policy v4 had 161 (`dcd61b1`), policy v5 had 183 (`e839c03`), and plugin 0.6.0 has 207 (worktree branch `subtask`).
- Original 11 Dec `decide()` order before policy v3–v5 additions (`plugin/src/decide.ts:4-18`):
  1. step up / step down (`:162-185`)
  2. floors from the paths touched (`:187-194`)
  3. latency over target (`:196-207`)
  4. cost ceiling (`:209-239`)
  5. no-switch vetoes (`:256-285`)
  Policy v5 (`e839c03`, `plugin/src/decide.ts:4-30`) inserts `gemini_signature_lock` (`:259-279`) and `quota_guard` (`:281-306`) before no-switch vetoes (`:326-351`).

## 2. Routing levels and context (smoke prompt-size observations)

- **Retry & context citations (11 Dec draft):** a failed attempt keeps its call's decision, so Pi's retry goes to the same model (`router.ts:365-366`). Next-prompt estimate: last prompt + last output + new tool-result characters / 4 (`router.ts:248-257`, `:364`; method string `plugin/src/trace.ts:88`). Each model's cache warmth: `router.ts:212-225`.
- **Prompt-size estimate observations (11 Dec smoke run):**
  - The first prompt was 1,435 tokens and the largest 21,702.
  - One 42,695-character `find` output came to about 2.4 characters per token, so ÷ 4 would have estimated 10,674 tokens against about 17,539 (KNOWN_GAPS.md #23).
- **Pre-0.6.0 sub-task note:** In policy v5 / plugin 0.5.0 (used for the held-out runs), there was one cache scope, `session` (`router.ts:56-57`); `CacheTracker.startSubtask` existed (`plugin/src/estimator.ts:76-82`) but nothing called it, and a router loaded with `-e` would not run inside a Pi sub-agent (`plugin/PI-1.8.0-API.md:70-78`). See KNOWN_GAPS.md #11.
- **Rate-limit pacing context:** Added after the 11 Dec smoke run hit Google's 15 RPM limit (`notes/LOG.md`). The wait happens in `before_provider_request`, in every config including routing off (`router.ts:250-272`, `:350-353`). Flash-Lite's 15 RPM is observed: the 429 body said `limit: 15`. Lightning's 20 RPM is from OpenRouter's limits page. The pacer is per process, so trials run one at a time (PREDICTIONS.md commitment "a shared counter or one trial at a time" and Daytona memory cap, KNOWN_GAPS.md #9, #18).

## 3. Switch-cost model (pricing assumptions and Pi/Harbor usage fields)

- **Warmth & veto citations (11 Dec draft):** a model is warm if its last call in this scope cached a prompt and is younger than the model's assumed cache lifetime (`estimator.ts:63-69`; both ASSUMED, KNOWN_GAPS.md #13). Veto thresholds (`plugin/src/decide.ts:267-284`): step up refused above `max_step_up_premium_usd`; step down refused above `max_step_down_payback_calls`; neither applies to switches forced by floor or ceiling.
- **Prices used.** Flash-Lite's paid list prices are $0.30 input, $0.03 cached input and $2.50 output per 1M (Google, read 9 and 11 Dec).
  - Google publishes no cache-write premium, so written tokens are priced at input (ASSUMED).
  - Lightning `:free` is priced at the paid id's published $0.025 input, $0.005 cached input and $0.10 output; its cache-write price is set to input (ASSUMED). Policy version 4 (same values as 3) and version 5 (`e839c03`) keep these prices (POLICY.md; `evidence/sources/openrouter-models-lightning.md`).
- **Checked against the brief's example.** For a warm 60K prefix (read 0.05×, write 1.25×, target at 1/5 the price), staying costs 3,000 and switching 15,000 input-token equivalents (`plugin/test/estimator.test.ts:136-139`).
- **Pi and Harbor usage fields:**
  - Every decision logs the stay estimate and, for a proposed switch, both sides (`decide.ts:241-254`, `:299`). The provider's reported usage is logged on the same line after the call (`plugin/src/trace.ts`, `reported_usage`).
  - Pi's usage per call holds `input`, `output`, `cacheRead`, `cacheWrite`, `totalTokens` and an optional `reasoning`, plus a `cost` object {`input`, `output`, `cacheRead`, `cacheWrite`, `total`, optional boolean `totalFromProvider`} (`pi-ai/dist/types.d.ts:303-337`).
  - For Google, `input` excludes cached tokens: `input = promptTokenCount − cachedContentTokenCount`, and `cacheRead = cachedContentTokenCount` (`pi-ai/dist/api/google-generative-ai.js:174-176`).
  - Harbor's `n_input_tokens` adds them back (input + cacheRead + cacheWrite, `harbor/agents/installed/pi.py:832`).
  - Harbor's `cost_usd` is Pi's list-price estimate, not spend.
- TO VERIFY IN A REAL RUN: the estimate against the reported `cacheRead` per call. Flash-Lite's free-tier cached tokens are themselves unproven, and the check against a raw provider response that PREDICTIONS.md row B promises hasn't been done (KNOWN_GAPS.md #14).

## 4. What each switch loses (effort slide note)

- **Latency window citation (11 Dec draft):** the latency window is per model, so after a switch the latency rule waits for 5 new calls on that model (`decide.ts:196-199`; `router.ts:220`).
- A tutor slide says that on Gemini an effort change loses the cache like a switch does. This is **not independently verifiable**: the slide isn't in the repo (KNOWN_GAPS.md #10). If effort is ever applied, it needs a switch-cost line of its own.
- Switching back within the assumed lifetime finds the old model still warm.

## 5. Compaction (threshold timing)

- Threshold compaction runs before the next turn's request (`plugin/PI-1.8.0-API.md:48`).
- In the 11 Dec smoke run prompts peaked at 21,702 tokens; in the held-out runs the largest prompt was 64,998 tokens (A, `sigma67__ytmusicapi-909_interface`), against 1M-token context windows (`notes/LOG.md`), and no `compaction` line appeared in any trace.

## 6. Model-change timing and switch-test smoke runs (full narrative)

- **Tested with the fake Pi:** `plugin/test/router.test.ts:151` checks that after a floor-forced switch the next call's `reported_usage.model` is the new model. The fake sets `ctx.model` inside `setModel` (`plugin/test/fake-pi.ts:50-53`), so this test repeats the source reading; it doesn't prove Pi's behaviour.
- **Observed in a real run (Requirement 9), 11 Dec 21:51:**
  - The decision for call 3 switched from Lightning to `google/gemini-3.5-flash-lite` with `applied.set_model: "ok"` (`evidence/smoke/20261211T185149Z__Best-switchtest-lightning__macbre__sql-metadata-553/macbre__sql-metadata-553__KqNeYuw/agent/router/trace.jsonl` line 8).
  - The next assistant message in Pi's session, line 13, has `provider` `google` and `model` `gemini-3.5-flash-lite`. Lines 6, 8 and 10 before it are `openrouter` / `nvidia/nemotron-3.5-lightning:free` (`evidence/smoke/20261211T185149Z__Best-switchtest-lightning__macbre__sql-metadata-553/macbre__sql-metadata-553__KqNeYuw/agent/pi/sessions/2026-12-11T18-53-00-992Z_01a26673-96c0-71b5-bc15-42ae60ccb28b.jsonl`).
  - Google answered that request: HTTP 400, "Function call is missing a thought_signature in functionCall parts" (trace line 7; `agent/pi.txt` lines 32-35). That text is Google's, so the request reached Google.
  - Not shown by that run: a successful answer from the switched-to model (KNOWN_GAPS.md #26).
  - PREDICTIONS.md row C commitment (a smoke run of Best makes at least one real routing call before full runs): done on 11 Dec 21:51, and that run is where row C happened (FAILURES.md).
- **Switch-test smoke (`ROUTER_ENGINE_CONFIG=plugin/engines.switchtest.yaml`, smoke runs only):**
  - Originally added a schedule to `rules`: advise one tier down after call 2 and one tier up after call 4, at confidence 1 (`plugin/src/engines/rules.ts:34-47`; `plugin/src/router.ts:175`). Started on Flash-Lite, both scheduled moves were refused or out of range (KNOWN_GAPS.md #25). Started on Lightning, fake Pi applied the step up at `call_index` 4 (`plugin/test/switchtest.test.ts:128-135`); in the 11 Dec 21:51 real run, the switch fired at `call_index` 3 because the rules engine's own no-progress threshold (3 turns, `plugin/engines.config.yaml:13`) fired before the schedule.
  - **Since policy version 3 (plugin 0.3.0):** `gemini_signature_lock` (`plugin/src/decide.ts:250-270`) refuses every step up to a model with `requires_thought_signatures: true` once the session holds another model's tool calls (recorded at `plugin/src/router.ts:372-375`). The redesigned switch test starts on Flash-Lite, advises "down" at every decision (`plugin/engines.switchtest.yaml`), allows step down after 3 progress turns with no failures, then advises "up" (refused by lock) and ends after 2 calls on Lightning (`switch_test_end` line; `plugin/src/router.ts:465-470`; fake Pi: `plugin/test/switchtest.test.ts`).
  - **Real run, night of 11 Dec (policy version 5):** no switch. All 24 decisions were `step_down_blocked`, because `progress_turns_in_a_row` never passed 1 (it needs 3). Ended on Google's token-per-minute 429 (KNOWN_GAPS.md #31). Evidence: `evidence/smoke/20261211T200324Z__Best-switchtest-flash-lite__macbre__sql-metadata-553/macbre__sql-metadata-553__eFVarzZ/agent/router/trace.jsonl`.
  - **Since policy version 4 (plugin 0.4.0, `dcd61b1`):** a floor the lock forbids ends the session (KNOWN_GAPS.md #29), and Pi starts in `/testbed` in every config (KNOWN_GAPS.md #28).
