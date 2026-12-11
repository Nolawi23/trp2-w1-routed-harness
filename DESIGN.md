> **DRAFT** (11 Dec 2026). Skeleton: what `plugin/` implements now, with file:line references (working tree of 11 Dec; the plugin is still changing). Final length: 2 pages at most. "TO VERIFY IN A REAL RUN" marks behaviour so far tested only with the fake Pi (`plugin/test/fake-pi.ts`), not in a Harbor run. `plugin/src/router.ts` changed on the evening of 11 Dec, after its line numbers here were taken; re-check them before submission.

# Design

The router is a Pi 1.8.0 extension (`pi -e plugin/src/index.ts`, `plugin/src/index.ts:20-27`). Before each LLM call it decides which model in the pool makes that call, writes one JSONL line per decision (`agent/router/trace.jsonl`), and writes a receipt at the end of the task. Pool: tier 1 `openrouter/nvidia/nemotron-3.5-lightning:free`, tier 2 `google/gemini-3.5-flash-lite` (`policy/policy.yaml`). Configs: A pins Flash-Lite, B pins Lightning, Best routes.

**How it loads.**
- **In Harbor.** Harbor runs `pi --print --mode json --session-dir … --model M {extension_args}{cli_flags}"$instr"` (`harbor/agents/installed/pi.py:558-582`).
  - `--ak` can't add `-e`, because agent options forbid extra keys (`agents/options.py:53`).
  - So the plugin comes in through a custom agent class (`--agent module:Class`, `agents/factory.py:25-28`, `:141-155`). The class uploads `plugin/` and `policy/` in `configure()` (`agents/installed/base.py:1173-1180`) and adds `--extension` in `build_cli_flags` (`base.py:901-903`). That class is in `harbor_agents/` (in progress, uncommitted).
  - Pi itself is pinned with `--ak version=1.8.0` (`pi.py:263-282`).
  - Harbor copies `/logs/agent` into the trial's `agent/` folder, which is where traces and receipts are collected (`trial/trial.py:818-824`).
- **In Pi.**
  - Pi loads the TypeScript through jiti, with no build step (`plugin/PI-1.8.0-API.md:20`).
  - A load error makes Pi exit 1, and Harbor then raises for the trial (`pi-coding-agent/dist/core/extensions/loader.js:541-569`, `dist/main.js:834-842`; Harbor `pi.py:577-580`, `base.py:1084-1093`).
  - An error inside a handler is caught, and Pi carries on with the model it has (`dist/core/extensions/runner.js:828-853`).
- **A and B** load the same plugin with `ROUTER_OFF=1`. It never changes the model, but it still paces and records usage, so all three configs see the same pacing (`plugin/src/router.ts:11`, `:233`; KNOWN_GAPS.md #9).

## 0. Pool

- **Rule.** Two models from different makers, at least 3× apart on both input and output price, at $0 spend.
  - "Provider" means "the company behind the model, not necessarily the API service you're accessing it through" (Maedot, tutor, Slack #all-general, 9 Dec).
  - Reference prices are provider-reported usage × published paid prices, which a tutor accepted on 11 Dec (KNOWN_GAPS.md #6).
- **Reachable.** Daytona Tier 1 sandboxes reach only a whitelist: Gemini, OpenRouter, Groq, Cerebras and Hugging Face are on it; NVIDIA's own API, Mistral, Together and GitHub Models are not (KNOWN_GAPS.md #19).
- **Chosen.**
  - A = Gemini 3.5 Flash-Lite (Google), $0.30 / $2.50 per 1M.
  - B = Nemotron 3.5 Lightning `:free` (NVIDIA) via OpenRouter, $0.025 / $0.10 paid.
  - That is 12× on input and 25× on output.
  - "Strongest" means dearer, not measured (KNOWN_GAPS.md #5).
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

## 1. Engines and interface

- **Interface.** An engine implements one method: `suggest(features): {tier, effort, confidence, reasons}` (`plugin/src/engines/types.ts:37-48`).
  - Its input is the run signals plus `current_tier` and `max_tier` (`types.ts:12-35`).
  - An engine never sees the policy (`types.ts:4-5`).
- **Two engines, no LLM.**
  - `rules`: signal thresholds relative to the current tier (`plugin/src/engines/rules.ts:1-10`).
  - `score`: a weighted linear score cut into tier bands, with confidence from the distance to a band edge (`plugin/src/engines/score.ts:1-12`).
  - Both are tuned in `plugin/engines.config.yaml` and chosen with `ROUTER_ENGINE` (`plugin/src/engines/index.ts:11-20`; `plugin/src/router.ts:113-116`).
- **Policy over advice.** `decide()` applies the policy to the engine's advice in a fixed order (`plugin/src/decide.ts:4-18`):
  1. step up / step down (`:162-185`)
  2. floors from the paths touched (`:187-194`)
  3. latency over target (`:196-207`)
  4. cost ceiling (`:209-239`)
  5. no-switch vetoes (`:256-285`)

  Floors are absolute; the ceiling overrides everything but floors. When `gemini_signature_lock` forbids a floor's tier, the router ends the session before the call (`floor_unmet_abort`, `plugin/src/router.ts:301-319`; policy version 4).
- **The policy loader refuses to start rather than guess.** It rejects:
  - a missing, misspelled or unknown key
  - a model with no tier (there is no default tier)
  - a higher tier that is cheaper than a lower one on input or output (`plugin/src/policy.ts:158-173`)

  This is the PREDICTIONS.md row A commitment.
- **Tests.** 105 tests at `d215e3d` (core) and 134 at `0cf289f` (Pi wiring), both counts from the commit messages; the pacing work is uncommitted.
- **Signals** come from Pi's tool results: failed commands, failing test runs, same-region edits, and progress or no-progress turns (`plugin/src/signals.ts:1-23`).
- TO VERIFY IN A REAL RUN: engine advice and the rule that settles it, on real held-out tasks.

## 2. Routing levels and context

- **Level: per call, within one task.**
  - The first call's decision is made at `turn_start`; every later one at `turn_end` of the previous call (`plugin/src/router.ts:346-349`, `:364-369`).
  - A failed attempt keeps its call's decision, so Pi's retry goes to the same model (`router.ts:365-366`).
- **Context the decision sees:**
  - an estimate of the next prompt: last prompt + last output + new tool-result characters / 4 (`router.ts:248-257`, `:364`; method string `plugin/src/trace.ts:88`)
    - In the 11 Dec smoke run, the first prompt was 1,435 tokens and the largest 21,702.
    - One 42,695-character `find` output came to about 2.4 characters per token, so ÷ 4 would have estimated 10,674 tokens against about 17,539 (KNOWN_GAPS.md #23).
  - the paths touched (for floors)
  - the spend so far
  - the current model's last 5 latencies (`plugin/src/latency.ts:6`)
  - each model's cache warmth (`router.ts:212-225`)
- **Sub-task level: not built.** There is one cache scope, `session` (`router.ts:56-57`). `CacheTracker.startSubtask` exists (`plugin/src/estimator.ts:76-82`) but nothing calls it. A router loaded with `-e` wouldn't run inside a Pi sub-agent (`plugin/PI-1.8.0-API.md:70-78`). See KNOWN_GAPS.md #11.
- **Rate-limit pacing** (added after the 11 Dec smoke run hit Google's 15 RPM limit, `notes/LOG.md`):
  - Requests to a model start at least 60 / floor(0.8 × policy rpm) seconds apart (`plugin/src/pacer.ts:8-22`).
  - The wait happens in `before_provider_request`, in every config including routing off (`router.ts:250-272`, `:350-353`).
  - Flash-Lite's 15 RPM is observed: the 429 body said `limit: 15`. Lightning's 20 RPM is from OpenRouter's limits page.
  - The pacer is per process, so trials run one at a time. That is the PREDICTIONS.md commitment ("a shared counter or one trial at a time") and the Daytona memory cap (KNOWN_GAPS.md #9, #18).
  - TO VERIFY IN A REAL RUN: no 429 at 0.8 × 15 RPM on Flash-Lite; the `pace` lines in the trace.

## 3. Switch-cost model

- **One call's cost.** For a model at its warmth, a call costs cached tokens × cached price + written tokens × cache-write price + plain uncached × input price + expected output × output price (`plugin/src/estimator.ts:98-121`).
  - A prompt below the model's minimum cacheable size counts as uncached.
- **Warmth.** A model is warm if its last call in this scope cached a prompt and is younger than the model's assumed cache lifetime (`estimator.ts:63-69`). Both numbers are ASSUMED in the policy (KNOWN_GAPS.md #13).
- **Stay vs switch.** The model computes `delta_usd` (next call on the candidate minus staying) and `payback_calls` (delta ÷ steady-state saving per call; null if the switch never pays back) (`estimator.ts:156-164`).
- **Veto thresholds** (`plugin/src/decide.ts:267-284`):
  - A step up is refused above `max_step_up_premium_usd`.
  - A step down is refused when payback takes more than `max_step_down_payback_calls`.
  - Neither veto applies to a switch the floor or the ceiling forces.
- **Prices used.** Flash-Lite's paid list prices are $0.30 input, $0.03 cached input and $2.50 output per 1M (Google, read 9 and 11 Dec).
  - Google publishes no cache-write premium, so written tokens are priced at input (ASSUMED).
  - Lightning `:free` is priced at the paid id's published $0.025 input, $0.005 cached input and $0.10 output; its cache-write price is set to input (ASSUMED). Policy version 4 (same values as 3), frozen for the held-out runs (POLICY.md; `evidence/sources/openrouter-models-lightning.md`).
- **Checked against the brief's example.** For a warm 60K prefix (read 0.05×, write 1.25×, target at 1/5 the price), staying costs 3,000 and switching 15,000 input-token equivalents (`plugin/test/estimator.test.ts:136-139`).
- **Logging.** Every decision logs the stay estimate and, for a proposed switch, both sides (`decide.ts:241-254`, `:299`). The provider's reported usage is logged on the same line after the call (`plugin/src/trace.ts`, `reported_usage`).
  - Pi's usage per call holds `input`, `output`, `cacheRead`, `cacheWrite`, `totalTokens` and an optional `reasoning`, plus a `cost` object {`input`, `output`, `cacheRead`, `cacheWrite`, `total`, optional boolean `totalFromProvider`} (`pi-ai/dist/types.d.ts:303-337`).
  - For Google, `input` excludes cached tokens: `input = promptTokenCount − cachedContentTokenCount`, and `cacheRead = cachedContentTokenCount` (`pi-ai/dist/api/google-generative-ai.js:174-176`).
  - Harbor's `n_input_tokens` adds them back (input + cacheRead + cacheWrite, `harbor/agents/installed/pi.py:832`).
  - Harbor's `cost_usd` is Pi's list-price estimate, not spend.
- TO VERIFY IN A REAL RUN: the estimate against the reported `cacheRead` per call. Flash-Lite's free-tier cached tokens are themselves unproven, and the check against a raw provider response that PREDICTIONS.md row B promises hasn't been done (KNOWN_GAPS.md #14).

## 4. What each switch loses

- **The cache.** The new model starts with its own warmth, usually cold, so the first call after a switch pays the uncached or cache-write price for the whole prefix (`estimator.ts:158-159`). Switching back within the assumed lifetime finds the old model still warm.
- **Latency history.** The latency window is per model, so after a switch the latency rule waits for 5 new calls on that model (`decide.ts:196-199`; `router.ts:220`).
- **Effort.** `setModel` re-applies Pi's thinking level (`plugin/PI-1.8.0-API.md:42`). The engine's effort is recorded but never applied (`trace.ts:105`).
  - A tutor slide says that on Gemini an effort change loses the cache like a switch does. This is **not independently verifiable**: the slide isn't in the repo (KNOWN_GAPS.md #10).
  - If effort is ever applied, it needs a switch-cost line of its own.
- TO VERIFY IN A REAL RUN: whether a mid-session switch between Google and OpenRouter carries the history over intact (tool calls; Gemini's `thoughtSignature` fields). Not checked in Pi's source.

## 5. Compaction

- On `session_compact` the router clears every model's cache state in the session scope and writes a `compaction` line (`plugin/src/router.ts:370-373`; `estimator.ts:71-74`).
  - The next decision therefore prices every model as cold.
  - Tested with the fake Pi: `plugin/test/router.test.ts:288` and `:304`.
- Threshold compaction runs before the next turn's request (`plugin/PI-1.8.0-API.md:48`).
- TO VERIFY IN A REAL RUN: compaction may never trigger. Prompts so far peaked at 21,702 tokens, against 1M-token context windows (`notes/LOG.md`).

## 6. Does a model change take effect at the next call, and how was it tested?

- **By the source, yes, when `setModel` is called before the request is prepared.** Pi reads `agent.state.model` when it prepares each request, and extension handlers are awaited. So `setModel` from `turn_end` (where the router decides) applies to the next request. From `before_provider_request` it would be one request late (`plugin/PI-1.8.0-API.md:80-91`; Pi `dist/core/agent-session.js:521-527`).
- **Tested with the fake Pi:** `plugin/test/router.test.ts:151` checks that after a floor-forced switch the next call's `reported_usage.model` is the new model. The fake sets `ctx.model` inside `setModel` (`plugin/test/fake-pi.ts:50-53`), so this test repeats the source reading; it doesn't prove Pi's behaviour.
- TO VERIFY IN A REAL RUN: in a Best trial, for every decision with `applied.set_model: "ok"`, the next assistant message in Pi's session should carry the new `provider/model`.
- Before the full runs, a smoke run of Best has to make at least one real routing call. This is the PREDICTIONS.md row C commitment; not done yet.
- **Switch-test smoke.** `ROUTER_ENGINE_CONFIG=plugin/engines.switchtest.yaml` (smoke runs only) adds a schedule to the rules engine: advise one tier down after call 2 and one tier up after call 4, at confidence 1 (`plugin/src/engines/rules.ts:34-47`; `plugin/src/router.ts:175`). Every policy rule still applies, so a refused switch shows which rule refused it. Started on Flash-Lite, both scheduled moves are refused or out of range (KNOWN_GAPS.md #25). Started on Lightning, the step up is applied: the decision line with `"call_index": 4` should carry `applied.set_model: "ok"` and a `reported_usage.model` of `google/gemini-3.5-flash-lite` (fake Pi: `plugin/test/switchtest.test.ts:128-135`).
  - **First real run** (11 Dec 21:51, started on Lightning; `evidence/smoke/20261211T185149Z__Best-switchtest-lightning__macbre__sql-metadata-553/`):
    - The plugin loaded, and Lightning answered calls 0–2.
    - The decision for call 3 switched to `google/gemini-3.5-flash-lite` with `applied.set_model: "ok"`. That was at `call_index` 3, not 4 as predicted above.
    - That call failed (HTTP 400 provider error), and Pi stopped.
    - So the plugin side of the switch is observed, but no answer from the new model is yet.
    - The switch came one call early: the rules engine's own no-progress threshold (3 turns, `plugin/engines.config.yaml:13`) fired before the schedule.
    - Cause: Gemini 3+ requires thought signatures on the function calls of the current turn, and Pi 1.8.0 sends Lightning's without one (KNOWN_GAPS.md #27).
- **Since policy version 3 (plugin 0.3.0):**
  - `gemini_signature_lock` (`plugin/src/decide.ts:250-270`) refuses every step up to a model with `requires_thought_signatures: true` once the session holds another model's tool calls. The router records which models made tool calls (`plugin/src/router.ts:372-375`). In this pool that is Lightning to Flash-Lite, so in Best routing only steps down. A step up across providers needs a fresh-context sub-task.
  - The switch test now goes the allowed way: it starts on Flash-Lite, and the engine advises "down" at every decision (`plugin/engines.switchtest.yaml`). The policy's `step_down` rule allows the step down after 3 progress turns in a row with no failures. After the switch the engine advises "up", which the lock refuses. The plugin then ends the session after 2 calls on Lightning (`switch_test_end` line; `plugin/src/router.ts:465-470`).
  - Fake Pi: `plugin/test/switchtest.test.ts`. TO VERIFY IN A REAL RUN.
- **Since policy version 4 (plugin 0.4.0, `dcd61b1`):**
  - A floor the lock forbids ends the session (KNOWN_GAPS.md #29).
  - Pi starts in `/testbed` in every config (KNOWN_GAPS.md #28).
