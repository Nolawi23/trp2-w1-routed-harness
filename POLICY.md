> **DRAFT** (11 Dec 2026). This explains `policy/policy.yaml` **version 3** (commit `d9eb2ed`, 11 Dec 22:13 EAT) in plain words. Version 3 is frozen: every held-out run of A, B and Best uses it unchanged (`policy/policy.yaml:15-19`, `:24`). Each rule names the code that carries it out, as file:line at `d9eb2ed`.

# The routing policy, version 3

**What it is.** Before every call to an AI model, the plugin decides which of two models answers. This file is its rulebook. The plugin reads it once at the start of a task. If any entry is missing, misspelled, unknown or of the wrong kind, the plugin refuses to start rather than guess. Nothing has a default.
- Code: `plugin/src/policy.ts:5-7`, `:224-239` (reading the file), `:95` (the refusal), `:260-262` (a model the policy doesn't list is refused).

## The two models

| Tier | Model | Maker, served by | Price per 1M tokens: input / cached input / output | Requests per minute |
|---|---|---|---|---|
| 1, cheaper | Nemotron 3.5 Lightning | NVIDIA, through OpenRouter's free variant | $0.025 / $0.005 / $0.10 | 20 |
| 2, dearer (counted as the stronger) | Gemini 3.5 Flash-Lite | Google, free tier | $0.30 / $0.03 / $2.50 | 15 |

- The prices are the published paid prices. The runs use free tiers and pay nothing. The prices exist so that cost comparisons and the rules below see the real price gap (`policy/policy.yaml:29-35`; sources in `evidence/sources/`).
- A higher tier may never be cheaper than a lower one. The plugin checks this at start (`policy.ts:167-182`).
- Policy lines: Lightning `:36-48`, Flash-Lite `:52-73`.

## Who follows the rules

- **A** always uses Flash-Lite, and **B** always uses Lightning. Both load the plugin with routing switched off (`ROUTER_OFF=1`): it never changes the model, but still spaces out requests and records usage.
  - Code: `scripts/run-config.sh:62-63`; `plugin/src/router.ts:11`, `:164-165`, `:237`.
- **Best** starts on Flash-Lite (`scripts/run-config.sh:64`). Before every call, the rules below decide whether to stay or switch.

## The rules, in the order they are applied

The order is in `plugin/src/decide.ts:4-24`. First, an engine with no AI in it reads how the task is going and suggests a tier. The policy then has the final say.

1. **Step up when the task is struggling** (`policy.yaml:90-95`).
   - Any one of these moves the task up one tier:
     - 3 failed commands in a row
     - 2 failing test runs in a row
     - 4 edits to the same few lines
     - 4 turns without progress
   - Code: `decide.ts:171-175`; how each signal is counted: `signals.ts:12-23`. Test: `plugin/test/decide.test.ts:66`.
2. **Step down only when things go well** (`policy.yaml:97-101`).
   - The engine must suggest a lower tier, and the task must have:
     - made progress in 3 turns in a row
     - no failed command in a row
     - no failing test run in a row
   - It moves down one tier at most.
   - Code: `decide.ts:176-193`. Tests: `decide.test.ts:73`, `:79`.
3. **Sensitive code needs the stronger model** (`policy.yaml:82-88`).
   - Once the task edits a file under `payments/` or `auth/`, it uses at least tier 2 (Flash-Lite).
   - Exception: rule 6.
   - Code: `decide.ts:117-131`, `:196-203`; `glob.ts:49`. Tests: `decide.test.ts:28`, `:44`, `:49`, `:55`.
4. **A slow model loses its turn** (`policy.yaml:77-80`).
   - If the median time of the current model's last 5 calls is over 10 s, the task moves to the cheapest tier allowed (never below a floor). This doesn't apply if a step-up signal fired.
   - 10 s is about 10 times the median seen in the 11 Dec smoke run.
   - Code: `decide.ts:205-216`; `latency.ts:6`. Tests: `decide.test.ts:186`, `:194`, `:204`, `:212`.
5. **Spend no more than $1.00 per task** (`policy.yaml:75-76`).
   - Money spent so far, plus the estimated cost of the next call, must stay under $1.00 at the reference prices. If it wouldn't, the task uses the highest tier that fits, but never one below a floor.
   - Code: `decide.ts:218-248`. Tests: `decide.test.ts:87`, `:166`, `:175`, `:55`.
6. **No step up into a model that would reject the conversation** (`requires_thought_signatures`, `policy.yaml:48`, `:67-73`).
   - Google's newer models refuse a conversation that contains another model's tool use without a "thought signature", and Pi 1.8.0 doesn't add one. The first switch test on 11 Dec 21:51 got exactly that refusal, an HTTP 400 (FAILURES.md).
   - So once Lightning has used a tool in a task, the plugin doesn't move that task up to Flash-Lite, not even for rule 3.
   - In practice, Best can move from Flash-Lite down to Lightning, but not back up in the same task.
   - Code: `decide.ts:20-22`, `:250-270`; the models that used tools are recorded at `router.ts:260`, `:346-347`. Tests: `plugin/test/switchtest.test.ts:153`, `:173`.
7. **Don't switch without a good reason** (`policy.yaml:103-108`).
   - These apply only to a switch that no floor and no budget requires. A switch is refused when:
     - fewer than 2 turns have passed since the last switch (`decide.ts:290-295`; test `decide.test.ts:97`)
     - the engine is less than 55% sure (`decide.ts:296-297`; test `:104`)
     - a step up would make the next call cost more than $0.05 above staying (`decide.ts:298-303`; test `:112`)
     - a step down costs more now and would take more than 5 calls to pay back (`decide.ts:304-315`; test `:122`)
   - Every proposed switch is priced before these checks (`decide.ts:272-285`; `estimator.ts:102-108`; test `decide.test.ts:143`).

## Request spacing (all three configs)

- The plugin spaces requests to each model to stay at 80% of its per-minute limit:
  - Flash-Lite: 12 a minute, one every 5 s.
  - Lightning: 16 a minute, one every 3.75 s.
- It applies with routing off too, so A, B and Best are paced alike.
- Code: `plugin/src/pacer.ts:18-22`. Tests: `plugin/test/pacer.test.ts:7`, `:65`.
- Seen in the 21:51 run: Lightning's requests were spaced 3,750 ms apart (`pace` lines in the trace, `evidence/smoke/20261211T185149Z__…/…/agent/router/trace.jsonl` lines 3 and 5).

## Values that are assumed, not published

These feed only the plugin's estimate of what a switch costs (`estimator.ts:49`, `:67`, `:102-108`); see KNOWN_GAPS.md #13.
- Both models: a cache lasts 300 s (`policy.yaml:46`, `:61`).
- Lightning: a prompt is cached from 1,024 tokens, and writing to the cache costs the same as input (`:43`, `:45`).
- Flash-Lite: the caching minimum is taken as 4,096 tokens, the figure Google gives for Gemini 3.5–3.8 Flash (`:60`).

## What the policy does not do

- **Daily caps are not enforced:** 50 requests a day on OpenRouter's free models, 500 on Gemini's free tier. Instead, the run script checks OpenRouter's count before each B or Best run (`policy.yaml:9-13`).
- **Effort:** the engine's suggested effort level is recorded but not applied (KNOWN_GAPS.md #10).
- **Parallel runs:** trials running at the same time aren't paced together, so runs go one at a time (KNOWN_GAPS.md #9, #18).

## Versions

- **1:** used only in the first switch-test smoke.
- **2:** Lightning's cached-input price changed from an assumed $0.025 to the published $0.005.
- **3:** the rule-6 lock was added, then the version was frozen.

All three are from 11 Dec, before any held-out run (`policy.yaml:15-19`). Every run records the version it used (`router.ts:228`, in its `plugin_loaded` line), and `eval/results.py` flags a run whose version differs from the prices it reports.
