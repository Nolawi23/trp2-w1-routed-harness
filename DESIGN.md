# Design

The router is a Pi 1.8.0 extension (`pi -e plugin/src/index.ts`, `plugin/src/index.ts:20-27`) that picks the model before each call, appends JSONL lines (`agent/router/trace.jsonl`), and writes receipts at shutdown. Configs: **A** pins `google/gemini-3.5-flash-lite`, **B** pins `openrouter/nvidia/nemotron-3.5-lightning:free`, **Best** routes between them (`policy/policy.yaml`, v5 frozen at `best-heldout-v5` / `e839c03`). Extended detail, rejected pool options, and smoke narratives: [notes/design-detail.md](notes/design-detail.md).

**How it loads.**
- **Harbor:** `--ak` forbids `-e` (`agents/options.py:53`), so `harbor_agents/routed_pi.py` (`--agent module:Class`) uploads `plugin/` and `policy/`, adds `--extension`, pins Pi (`--ak version=1.8.0`, `pi.py:263-282`), starts Pi in `/testbed` (`harbor_agents/routed_pi.py:76-78`, `:178-190`), and copies `/logs/agent` (`trial/trial.py:818-824`).
- **Pi:** loads TypeScript via jiti (`plugin/PI-1.8.0-API.md:20`); load errors exit 1 (Harbor raises), handler errors are caught.
- **A and B** run with `ROUTER_OFF=1`: model unchanged, pacing and usage records still run (`plugin/src/router.ts:11`, `:233`; KNOWN_GAPS.md #9).

## 0. Pool

Two models from different makers, ≥ 3× apart on input and output at $0 spend; reference cost uses provider-reported usage × published paid prices (KNOWN_GAPS.md #6).
- **A (tier 2):** Gemini 3.5 Flash-Lite (Google), $0.30 input / $0.03 cached / $2.50 output per 1M.
- **B (tier 1):** Nemotron 3.5 Lightning `:free` (NVIDIA via OpenRouter), $0.025 / $0.005 / $0.10 paid (12× / 25×). "Strongest" means dearer, not measured (KNOWN_GAPS.md #5).
- Prices and limits come from provider pages (`evidence/sources/`), never Pi's catalog (`notes/model-facts.md:3`, `:21`).

## 1. Engines and interface

- **Interface & engines:** `suggest(features): {tier, effort, confidence, reasons}` (`plugin/src/engines/types.ts:37-48`); engines never see the policy (`types.ts:4-5`). Two non-LLM engines in `plugin/engines.config.yaml` (`ROUTER_ENGINE`): `rules` (`plugin/src/engines/rules.ts:1-10`) and `score` (`plugin/src/engines/score.ts:1-12`). Signals from Pi tool results: failed commands, failing tests, same-region edits, progress/no-progress turns (`plugin/src/signals.ts:1-23`).
- **Fail-closed loader:** rejects missing, misspelled, or unknown keys, models without a tier, or inverted prices (`plugin/src/policy.ts:158-173`; PREDICTIONS.md row A).
- **Decision flow (`decide()`, policy v5, `plugin/src/decide.ts:4-30`, POLICY.md):**
  1. **Step up / step down** (`policy.yaml:107-118`, `decide.ts:180-202`): step up on 3 failed commands, 2 failing tests, 4 same-region edits, or 4 no-progress turns; step down (1 tier max) after 3 progress turns with no failures.
  2. **Floors (fail closed)** (`policy.yaml:99-105`, `decide.ts:205-212`): `**/payments/**` or `**/auth/**` require tier 2. Absolute; if `gemini_signature_lock` forbids the floor, the router writes `floor_unmet_abort` and ends the session (`plugin/src/router.ts:334-351`, policy v4).
  3. **Latency over target** (`decide.ts:214-225`, `plugin/src/latency.ts:6`): median of last 5 calls > 10 s moves to cheapest allowed tier (skipped on step-up signals).
  4. **Cost ceiling** (`decide.ts:227-257`): $1.00/task at reference prices; overrides everything except floors and `quota_guard`.
  5. **`gemini_signature_lock`** (`decide.ts:259-279`, policy v3): refuses step ups to a `requires_thought_signatures` model once another model made tool calls (`router.ts:301`, `:406-407`). In-session, Best can step down to Lightning but not back up to Flash-Lite.
  6. **`quota_guard`** (`decide.ts:281-306`, `plugin/src/quota.ts:79-114`, policy v5): refuses step downs (including forced ones) into Lightning when < 25 of OpenRouter's 50 daily free requests remain (counts failed attempts and retries; missing count fails closed as 0).
  7. **No-switch vetoes** (`decide.ts:326-351`): cooldown (2 turns), confidence (< 0.55), step-up premium (> $0.05), step-down payback (> 5 calls); skipped when floors or ceiling force a switch.

## 2. Routing levels and context

- **Per call:** call 0 decided at `turn_start`, later calls at `turn_end`; retries keep their decision (`plugin/src/router.ts:346-349`, `:364-369`). Context: next-prompt estimate (`last prompt + last output + new tool-result chars / 4`, `plugin/src/trace.ts:88`; KNOWN_GAPS.md #23), touched paths, spend, last 5 latencies, cache warmth.
- **Pacing (all configs, including `ROUTER_OFF=1`):** `60 / floor(0.8 × rpm)` s in `before_provider_request` (`plugin/src/pacer.ts:8-22`): 5 s Flash-Lite (15 RPM, observed), 3.75 s Lightning (20 RPM, documented). Per-process, so trials run serially (KNOWN_GAPS.md #9, #18). Does not pace Google's 250K input TPM limit (KNOWN_GAPS.md #31).
- **Sub-task level (plugin 0.6.0, built after held-out runs):** `subtask` tool spawns a fresh-context child Pi from a written spec (`plugin/src/subtask.ts`). `decide()` picks the child's model in cold scope `subtask-<n>` with no tool calls, so `gemini_signature_lock` does not block Flash-Lite (`plugin/src/router.ts:672-695`). Child writes to `subtasks/<n>/` and counts toward parent's quota guard, ceiling, `task_end`, and `receipt.json` (`router.ts:502-511`, `:770-779`). TO VERIFY IN A REAL RUN (`--subtask-demo`; **disclosure:** explicitly asks the model once to call `subtask`, showing the mechanism works when called, not autonomous choice).
- **`/route` and `/route off` (plugin 0.6.0, routing on, interactive):** `/route` prints `route.txt` (`router.ts:594-604`); `/route off` stops routing, writes `route_off`, and returns to the starting model—unless `gemini_signature_lock` forbids it (`set_model: "refused_by_lock"`), staying on the current model with an expected-HTTP-400 warning (`router.ts:607-635`; KNOWN_GAPS.md #11, #33).

## 3. Switch-cost model

- **Cost & warmth:** `cached × cached_price + written × write_price + uncached × input_price + expected_output × output_price` (`plugin/src/estimator.ts:98-121`). Cacheable minimums (1,024 / 4,096), 300 s lifetime, and write = input are ASSUMED (KNOWN_GAPS.md #13). `stayVsSwitch` computes `delta_usd` and `payback_calls` (`estimator.ts:156-164`; 60K example `plugin/test/estimator.test.ts:136-139`).
- **Trace & receipts:** `agent/router/trace.jsonl` appends schema-validated records (`plugin_loaded`, `decision`, `usage`, `pace`, `provider_error`, `quota`, `compaction`, `floor_unmet_abort`, `switch_test_end`, `task_end`, plus 0.6.0 `subtask`, `route_off`; `plugin/src/trace.ts`), filling `reported_usage` after each call (Google `input` excludes `cacheRead`, `pi-ai/dist/api/google-generative-ai.js:174-176`; Harbor adds them back, `harbor/agents/installed/pi.py:832`). `session_shutdown` writes `receipt.json`, `receipt.txt`, `route.txt` (`plugin/src/receipt.ts`).

## 4. What each switch loses

Cache (new model cold, `estimator.ts:158-159`), 5-call per-model latency window (`decide.ts:196-199`), and effort (`setModel` re-applies thinking, `plugin/PI-1.8.0-API.md:42`; engine effort unused, `trace.ts:105`; KNOWN_GAPS #10). History across providers: Lightning→Flash-Lite fails (HTTP 400); Flash-Lite→Lightning observed working (Best `pyinfra`: 26 calls after the switch, the session kept working; §6).

## 5. Compaction

`session_compact` resets session caches and writes `compaction` so the next decision prices models cold (`plugin/src/router.ts:370-373`; `estimator.ts:71-74`; fake Pi: `plugin/test/router.test.ts:288`, `:304`). Not triggered in held-out runs (max 64,998 vs 1M context; `notes/LOG.md`).

## 6. Does a model change take effect at the next call, and how was it tested?

- **Documented (source):** `pi.setModel` at `turn_end` updates `agent.state.model` before the next request (`plugin/PI-1.8.0-API.md:80-91`; Pi `dist/core/agent-session.js:521-527`).
- **Observed (Requirement 9, 11 Dec 21:51, Lightning→Flash-Lite smoke):** call 3 applied `set_model: "ok"` (`evidence/smoke/20261211T185149Z__Best-switchtest-lightning__macbre__sql-metadata-553/macbre__sql-metadata-553__KqNeYuw/agent/router/trace.jsonl` line 8); session line 13 reached Google and returned HTTP 400 missing `thought_signature` (trace line 7; `agent/pi.txt` lines 32-35; PREDICTIONS.md row C), proving next-call effect and motivating `gemini_signature_lock` (v3) and fail-closed floors (v4).
- **Observed (held-out Best, `best-heldout-v5` / `e839c03`, 12 Dec):** `pyinfra` call 20 stepped down Flash-Lite→Lightning (`latency_over_target`) and finished calls 21–46 on Lightning (reward 1); `gemini_signature_lock` refused 17 step-ups, and `quota_guard` refused a step-down on `copier` (`notes/LOG.md`).
