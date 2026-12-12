> **FINAL** (12 Dec 2026). Kept current as findings come in; the event behind each gap is in [notes/LOG.md](notes/LOG.md).

# Known gaps

Each gap names its evidence. Line numbers refer to the working tree on 11 Dec 2026; `plugin/` is still changing. `plugin/src/router.ts` changed on the evening of 11 Dec, so its line numbers in #9, #11, #12 and #16 predate that change and must be re-checked (#23's are current).

## Runs and evidence

1. **Sandbox storage is below the task spec.** Every task requests `storage_mb` 16384, but the Daytona Tier 1 per-sandbox cap is 10 GiB, so every run uses `--override-storage-mb 10240`.
   - Results come from a smaller disk than the task asks for.
   - Whether 10 GiB holds every held-out image plus Pi is not verified; the smoke task fit.
   - The per-sandbox cap comes from the author's Daytona dashboard and is **not independently verifiable** (screenshot, chat only).
   - Evidence:
     - `notes/registry-metadata/all_task_meta.json`
     - Harbor `cli/jobs.py:971-974` (option), `:1869-1870` (applied)
     - `evidence/smoke/*/*/config.json` (`"override_storage_mb": 10240`)
     - `scripts/smoke-daytona.sh`
2. **The 9 Dec Codespace evidence is lost, and GitHub's compute is unavailable.**
   - The first Pi smoke (Google 404 on gemini-2.5-flash-lite) and the first oracle run (reward 1.0) were in the Codespace. Only the notes remain.
   - On 11 Dec the account was locked "due to a billing issue". Actions runs no longer start; this is observed in run 48777753556's annotation.
   - The Codespace won't start, and the account's billing state comes from screenshots. Both are **not independently verifiable**. The author's guess that student benefits ended is an inference.
   - Evidence: `notes/model-facts.md` ("Observed"); `runs/smoke/` doesn't exist on the Mac; `notes/LOG.md` (11 Dec).
3. **Held-out run folders can't be committed yet.** `.gitignore` excludes `runs/`, but RESULTS.md must be built from committed files (`eval/results.py` reads `runs/A`, `runs/B`, `runs/Best`). Either the ignore rule changes, or the held-out runs are copied out the way the smoke runs were copied to `evidence/smoke/`. Not decided.
   - Evidence: `.gitignore` ("runs/").
4. **A provider error looks like a failed fix in Harbor.**
   - Pi exits 0 in json mode even when the last call failed: `pi-coding-agent/dist/modes/print-mode.js:18`, `:117-139` (exit code 1 only in text mode). So Harbor reports `exception_info: null` and reward 0.
   - It happened twice before the plugin existed:
     - 9 Dec: Google 404, one call, reward 0. The run files are lost. The 46 s runtime is **not independently verifiable**.
     - 11 Dec: 503s, then a 429, reward 0.
   - `eval/results.py` therefore reads provider errors from Pi's session and flags them.
   - A plugin that fails to load is different: Pi exits 1, and Harbor raises an exception for the trial, so it is visible.
     - Pi: `pi-coding-agent/dist/core/extensions/loader.js:541-569`, `dist/main.js:834-842`.
     - Harbor's Pi command exits with Pi's status (`harbor/agents/installed/pi.py:577-580`). A non-zero status raises (`agents/installed/base.py:1084-1093`), falling back to `NonZeroAgentExitCodeError` (`:1006-1011`).
   - Evidence: `evidence/smoke/20261211T124235Z__pi-1.8.0__macbre__sql-metadata-553/macbre__sql-metadata-553__BCtztPK/result.json`.

## Model pool

5. **Flash-Lite counts as "strongest" (config A) by price, not by measurement.** Flash-Lite is $0.30 / $2.50 per 1M tokens and Lightning $0.025 / $0.10, so A is the dearer model. No capability comparison was run.
   - B's tool use under Pi 1.8.0 is untested.
   - Evidence: `notes/model-facts.md` ("Run pool"); https://openrouter.ai/api/v1/models (read 11 Dec 2026).
6. **B's reference price is the paid variant's, not what B is billed.** Since the evening of 11 Dec, `policy/policy.yaml` prices `openrouter/nvidia/nemotron-3.5-lightning:free` at the paid id's published price, $0.025 in / $0.10 out (OpenRouter API, read 11 Dec 2026). The runs call `:free`, which charges nothing. Until then the policy priced it at 0.0 on every line.
   - Cached input is $0.005, published in the models API as `input_cache_read` (policy version 2 on; `evidence/sources/openrouter-models-lightning.md`). The cache-write price is set to the input price: ASSUMED, since none is published.
   - Providers list $0.02–$0.07 in and $0.096–$0.20 out. Against Flash-Lite that is 12x / 25x at the price used, 15x / 26x at the low end, and 4.3x / 12.5x at the high end (policy comment, `notes/model-facts.md` "Run pool").
   - RESULTS.md's reference cost for B and Best therefore uses a price nobody paid. Actual spend stays $0.00 (#15).
   - On 11 Dec, a tutor (Maedot, Slack #all-week-1) answered "Yes ofcourse" to a trainee asking whether provider-reported token usage at published commercial prices may be used for routing economics and the 3x rule. That supports pricing B at its paid rate.
   - Evidence: `policy/policy.yaml` (Lightning `price_per_mtok_usd`); `notes/model-facts.md` ("Run pool"); `evidence/sources/openrouter-models-lightning.md`.
7. **B is quota-limited (50 requests/day on OpenRouter `:free`).** OpenRouter `:free` models allow 20 requests/minute and 50/day with fewer than 10 credits bought, and "Failed attempts count toward that daily cap" (**documented**).
   - **Observed** in the held-out B runs: `copier`, `fusesoc`, and `ytmusicapi` made 0 successful calls (HTTP 429 `free-models-per-day` on all 6 attempts each), and `pyinfra` stopped after 28 successful calls on the same OpenRouter daily limit (`hermes-webui` completed 44 calls in the prior UTC day's night run).
   - **Inferred:** B's 0/5 score says nothing about Lightning's ability on those four quota-limited tasks.
   - The plugin doesn't stop a run at the cap. From policy version 5, `quota_guard` refuses Best's step down to Lightning when fewer than 25 of these requests are left (#30).
   - Evidence: `RESULTS.md:52-56`, `:67`, `:96`, `:108-114`; `notes/LOG.md:516-522`, `:527`; `evidence/sources/openrouter-limits.md`, `evidence/sources/openrouter-pricing-faq.md` (read 11 Dec 2026).
8. **Flash-Lite's free tier is fragile.**
   - 503 "high demand" errors are retried at most 3 times, with 2, 4 and 8 s delays. A longer spike ends the run.
   - Pi's session retry does not retry a quota 429 at all (`pi-ai/dist/utils/retry.js:4-28`, `:261-267`).
   - Since the evening of 11 Dec every config (A, B, Best) runs with `retry.maxRetries` 5 (session retry, for 503 bursts) and `retry.provider.maxRetries` 2 (per-request HTTP retry, 429 included), written to the agent user's `~/.pi/agent/settings.json` by `harbor_agents/routed_pi.py:68`, `:139-145`. The plugin records what Pi will read in `plugin_loaded.pi_retry` (`plugin/src/router.ts:108`, `:231`). Observed: every held-out trace line 1 shows `pi_retry.found` true and `max_retries` 5.
   - Provider-level retries happen inside one `before_provider_request`, so the pacer does not space them (backoff 0.5–8 s or the server's retry-after: `pi-ai/dist/utils/provider-retry.js:30-46`, `:77-99`; `api/openai-completions.js:136-141`). Two quick retries after a 429 can land inside the same minute.
   - On OpenRouter every retry is a request against the `:free` daily cap (#7).
   - The 15 RPM limit is observed: the 429 body says `limit: 15`.
   - The 500 requests/day cap comes from AI Studio (9 Dec 16:43). It is **not independently verifiable** (screenshot, chat only), and the plugin doesn't enforce it.
   - Google says these limits "are not guaranteed" and that daily quotas reset at midnight Pacific.
   - Evidence: the smoke run's `agent/pi.txt` (`auto_retry_start` events, the 429 body); `notes/model-facts.md:37`, `:46`; `evidence/sources/gemini-rate-limits.md`.

## Plugin

9. **Pacing changes Pi's request timing in all three configs.** The pacer waits before requests even when routing is off. A and B are therefore not plain Pi: they are Pi plus pacing.
   - The pacer lives in one Pi process, so trials running in parallel on the same key aren't paced together.
     - PREDICTIONS.md commits to "a shared counter or one trial at a time". No shared counter exists, so runs must use one trial at a time.
     - The Daytona organisation limits point the same way (#18).
   - Latency is measured after the wait, so it excludes pacing.
   - Evidence:
     - `plugin/src/router.ts:11`, `:161-162`, `:233` (`ROUTER_OFF`)
     - `plugin/src/router.ts:23-26`, `:250-272`, `:350-353`
     - `plugin/src/pacer.ts:8-14`
     - `plugin/test/pacer.test.ts:65` ("pacing applies with ROUTER_OFF=1")
     - `PREDICTIONS.md` row "parallel runs exceed the rate limit"
10. **Effort changes are recorded but not applied.** The engine's effort goes into the trace (`chosen.effort`); Pi's default thinking level stays.
    - A tutor slide ("Effort Rules by Provider", prompt-caching tutorial 1) says that on Gemini the thinking level is part of the cached prefix, so changing effort loses the cache: "price it like a switch".
      - The slide isn't in the repo, and the claim wasn't checked against Google's docs: **not independently verifiable**.
      - If the plugin ever applies effort, the switch-cost model would have to price it. Today it doesn't.
    - Evidence: `plugin/src/trace.ts:105`, `:309`; `plugin/src/router.ts:226`.
11. **The sub-task level and `/route` exist only from plugin 0.6.0, built after the held-out runs. Best's held-out runs ran on 0.5.0 (`best-heldout-v5`, `e839c03`) without them.**
    - **Documented:** in every held-out Best run, a step down to Lightning was one-way (#29): there was no sub-task to get back to Flash-Lite. Plugin 0.6.0 (`f0289d7`) adds a `subtask` tool whose fresh-context child gets a model chosen by `decide()` in a cold cache scope with no tool calls, so `gemini_signature_lock` does not apply there (`plugin/src/router.ts:665-805`; `plugin/src/subtask.ts`), plus `/route` and `/route off` (`router.ts:594-635`; interactive only—Harbor's `pi --print` sends only the task text, though `route.txt` is written at shutdown).
    - **Observed:** the sub-task demo (`scripts/run-config.sh Best macbre__sql-metadata-553 --subtask-demo`) was prompted via `--subtask-demo` (`ROUTER_SUBTASK_DEMO=1`, `router.ts:647-655`; `subtask.ts:70-72`), `n=1`, on the practice task (`macbre__sql-metadata-553`), scored reward `0`, and `eval/results.py` does not count the child's cost (while `receipt.json` and `task_end` include it; #32). Because `--subtask-demo` explicitly asks the model once to call `subtask`, the demo shows the mechanism works when called, not that the model chooses `subtask` autonomously.
    - Evidence: `evidence/smoke-subtask/20261212T090731Z__Best-subtask-demo__macbre__sql-metadata-553/macbre__sql-metadata-553__FrsJKj4/agent/router/trace.jsonl:4`, `:43`, `verifier/reward.txt`; `RESULTS.md:3`; `notes/LOG.md:538-551`; `plugin/test/subtask.test.ts`.
12. **SIGKILL loses the receipt; SIGTERM doesn't.**
    - `receipt.json`, `receipt.txt` and `route.txt` are written only in `session_shutdown`.
    - On SIGTERM or SIGHUP, Pi's print mode disposes the runtime before it exits (143 or 129). That emits `session_shutdown`, so the receipt is written.
    - A second signal before that finishes exits at once, and SIGKILL can't be caught. Either way the receipt is lost.
    - Trace lines are appended as each call finishes, so they survive in every case.
    - How Harbor stops Pi at the agent timeout is not verified.
    - Evidence:
      - `plugin/src/router.ts:317-325`, `:374-376`
      - `plugin/src/trace.ts` header (lines 4-10)
      - `pi-coding-agent/dist/modes/print-mode.js:35-49`, `:145-148`
      - `dist/core/agent-session-runtime.js:329-336`
13. **Cache warmth is an estimate built on assumed numbers.**
    - The minimum cacheable prompt and the cache lifetime are ASSUMED in the policy, for both models.
    - Implicit-cache lifetime is not published.
    - Google lists a 4,096-token minimum for Gemini 3.5 to 3.8 Flash; Flash-Lite's minimum isn't on the page that was read.
    - Google publishes no cache-write premium, so the policy prices written tokens at the input price (ASSUMED).
    - Evidence: `policy/policy.yaml` (`min_cacheable_prompt_tokens`, `assumed_cache_lifetime_s`, `cache_write`); `plugin/src/estimator.ts:63-69`; `notes/model-facts.md:30`.

## Measurement

14. **Cached-token pricing on Flash-Lite's free tier is unproven, and the reference cost uses the cached price.**
    - **Observed:** Pi recorded `cacheRead` 18,320–18,358 per call from request 5 on in the smoke run (and 69.5%–89.5% cache hit rates across held-out A and Best runs), while Google's pricing page says free-tier context caching is "Not available".
    - **Documented:** Pi maps `cacheRead` from `cachedContentTokenCount` (`pi-ai/dist/api/google-generative-ai.js:174-176`), and `RESULTS.md` prices `cacheRead` at Flash-Lite's cached input price ($0.03/1M vs $0.30/1M uncached). No raw Google response was saved (PREDICTIONS.md row B check not done).
    - **Inferred / unproven:** whether Google actually cached or discounted those tokens on the free tier is unproven, so A and Best reference costs may understate true uncached input cost.
    - `cacheRead` fell by 8 tokens per call four times and by 6 once in the smoke run; cause not found.
    - Evidence: `RESULTS.md:12-13`, `:24`, `:95`, `:97`; `notes/LOG.md:459`; `evidence/sources/gemini-pricing-flash-lite.md` (read 11 Dec 2026).
15. **Actual spend ($0.00) is stated, not computed.** RESULTS.md says $0.00 because only free tiers were used and no credits were bought. No billing export backs it.
    - Evidence: `eval/results.py` (`ACTUAL_SPEND`).
16. **Latency comes from different sources.**
    - With a trace, latency is the plugin's `latency_ms`, measured after any pacing wait.
    - Without one (the smoke runs), it is the session entry time minus `message.timestamp`.
    - The two methods are not calibrated against each other.
    - Evidence: `eval/results.py` docstring; `plugin/src/router.ts:279-280`, `:350-353`.

## Sandbox and harness (Daytona, Harbor)

17. **Gemini models reach Pi only through a hidden Harbor flag.**
    - Harbor maps the provider `google` to `gemini`, and Pi 1.8.0 has no `gemini` provider.
    - Runs pass `--sm` (`--skip-model-parsing-and-provider-mapping`, marked `hidden=True`) so that `google/<model>` reaches Pi unchanged.
    - The key goes in as `--ae 'GEMINI_API_KEY=${GEMINI_API_KEY}'`, in single quotes so that Harbor expands it.
    - The flag is undocumented, so a Harbor upgrade may change it. Runs stay on 0.28.0.
    - Evidence:
      - Harbor `agents/agent_auth_resolution.py:312` (alias)
      - `cli/jobs.py:669-678` (option), `:1728-1730` (applied)
      - `utils/env.py:162`
      - Pi `pi-coding-agent/dist/core/model-resolver.js:322-330`
      - `notes/harbor-findings.md`
18. **The Daytona account fits one held-out task at a time.**
    - The organisation's caps are 10 vCPU, 10 GiB memory and 30 GiB storage. Every held-out task requests 8192 MB of memory, so two sandboxes at once would need 16 GiB.
    - Trials therefore run one after another. That also meets the PREDICTIONS.md commitment for the 429 risk (#9).
    - Worst case: 5 tasks × 3 configs × the 3,000 s agent timeout = 12.5 h of agent time.
    - How far the $100 credit goes was not computed.
    - The caps and the credit are from dashboard screenshots: **not independently verifiable**.
    - Evidence: `notes/registry-metadata/all_task_meta.json` (`memory_mb`, `agent_timeout`); `notes/LOG.md` (11 Dec, Daytona).
19. **The sandbox network is a whitelist.**
    - Tier 1 reaches only Daytona's "essential services": npm, PyPI, GitHub, Docker Hub, Gemini, OpenRouter, Groq, Cerebras and Hugging Face are listed.
    - A task whose setup or tests need another host would fail here but might pass elsewhere, and reward 0 would look like a model failure.
    - Whether any held-out task needs an unlisted host is not checked.
    - Evidence: `evidence/sources/daytona-network-limits.md`, `evidence/sources/daytona-whitelist.md`.
20. **API keys pass through Daytona's API.**
    - Harbor sends the environment variables with each command it runs in the sandbox, so `GEMINI_API_KEY` and `OPENROUTER_API_KEY` travel through Daytona's API into the sandbox.
    - Nothing in this repo limits that.
    - Evidence: Harbor `environments/daytona/environment.py:2102`.
21. **Sandbox lifetime defaults are not checked against long trials.**
    - Harbor creates Daytona sandboxes with a 15-minute auto-stop and a 24-hour TTL. It deletes them after the trial (`delete` defaults to true, and the Daytona path deletes even when it is false).
    - Whether a long agent step (the timeout is 3,000 s) counts as activity for the 15-minute auto-stop is not verified.
    - Evidence: Harbor `environments/daytona/environment.py:157-158`, `:829-835`; `models/trial/config.py:223`.
22. **The grader can't open links inside documents.**
    - On 10 Dec, Abdulhamid (Lead Tutor, Slack #all-announcement) wrote: "the grader cannot open links embedded within documents". He said it about the Delivery challenge's calculation sheets.
    - These documents cite provider pages by URL (prices, limits, network whitelist).
    - Since 11 Dec, the lines the numbers depend on are excerpted, with URL and time read, in `evidence/sources/`.
    - What still can't be checked inside the repo: the Slack quotes, and the AI Studio and Daytona dashboard figures (**not independently verifiable**).

## Estimates

23. **The prompt estimate assumes 4 characters per token; one measured tool result ran at about 2.4.**
    - The router estimates the next prompt from new tool-result characters ÷ 4.
    - In the 11 Dec smoke run, one `find` output of 42,695 characters added about 17,539 tokens: 17,661 of prompt growth, less 122 tokens of the previous call's output.
      - ÷ 4 would give 10,674 tokens.
      - File-path listings may tokenise worse than prose; only this one result was measured.
    - An underestimate makes the cost ceiling and the stay-vs-switch numbers low for that call. The next call corrects itself, because the estimate restarts from the reported prompt.
    - Evidence: the smoke session `.jsonl` (calls 3 and 4); `plugin/src/router.ts:248`, `:256`, `:364` (working tree, 11 Dec evening); `plugin/src/trace.ts:88`; `notes/LOG.md` (11 Dec, prompt sizes).

## Run wiring

24. **The task id comes from the run script, not from Harbor.** Harbor's trial name keeps only the first 32 characters of the task name (`harbor/models/trial/config.py:603-606`), and 3 of the 5 held-out ids are longer: `nesquena__hermes-webui-330_interface` (36), `pyinfra-dev__pyinfra-1679_interface` (35), `sigma67__ytmusicapi-909_interface` (33).
    - `scripts/run-config.sh:170` passes the full id as `--ae ROUTER_TASK_ID`. `harbor_agents/routed_pi.py:94-111` only cross-checks it against the trial-name prefix and logs a warning on a mismatch; it does not stop the run.
    - A run started without the script gets the cut prefix as its task id, with a warning.
25. **The switch-test smoke cannot switch on schedule when it starts on Flash-Lite.** `plugin/engines.switchtest.yaml` makes the rules engine advise a step down after call 2 and a step up after call 4; the policy is unchanged.
    - From Flash-Lite (tier 2), the step down after call 2 is refused by `step_down_blocked`: it needs 3 progress turns in a row and only 2 turns exist (`plugin/src/decide.ts:166-183`, `:180`; policy `step_down.progress_turns_in_a_row: 3`). The step up after call 4 is already at the top tier.
    - If the normal rules step down after call 3, the scheduled step up is refused by `no_switch_cooldown` (1 turn < `min_turns_between_switches` 2; `decide.ts:261`).
    - Starting on Lightning (`scripts/run-config.sh … --switch-test --start lightning`), the step up after call 4 is applied. Shown with the fake Pi against the real policy: `plugin/test/switchtest.test.ts:117-135`. Observed in the 21:51 smoke run: the step up was applied at call 3 (`set_model` ok), and the next call failed with Google's HTTP 400 (missing thought signature); see #26.

## Observed in real runs

26. **History carry-over across providers: Lightning→Flash-Lite fails (HTTP 400); Flash-Lite→Lightning observed working (Best `pyinfra`: 26 calls after the switch, the session kept working).**
    - In the first Harbor run with the plugin (11 Dec 21:51, Best switch test starting on Lightning), the switch to Flash-Lite was applied (`set_model: "ok"`, `call_index` 3). The call on Flash-Lite then failed (HTTP 400 provider error), and Pi stopped.
    - So that run shows no answer from the switched-to model; Best `pyinfra` on 12 Dec later does (26 Lightning calls, `trace.filled.jsonl:39,81,83`).
    - Cause (confirmed by the other session from Pi's source, 11 Dec): Gemini refused the history Lightning had written (#27). No transient error or missing key was involved.
      - Pi 1.8.0 sends another model's tool calls as plain `functionCall` parts with no thought signature (`pi-ai/dist/api/google-shared.js:159-162`, `:271-281`).
      - `pi-ai/dist/api/transform-messages.js:85-119` drops other models' signatures. Pi has no placeholder or setting for this.
      - The 400 text is in the trace: "Function call is missing a thought_signature in functionCall parts" (`…/agent/router/trace.jsonl` line 7; also `…/agent/pi.txt` lines 32-35).
      - Google documents the requirement in "Thought signatures" (https://aistudio.google.com/docs/thought-signatures.md?generate-content=true, read 11 Dec 2026).
      - Counted in FAILURES.md as PREDICTIONS.md row C, outcome 1.
    - The second switch test (night of 11 Dec, started on Flash-Lite, policy version 5) made no switch: all 24 decisions were `step_down_blocked`, because `progress_turns_in_a_row` never passed 1 (it needs 3). It then ended on Google's token-per-minute 429 (#31). Evidence: `evidence/smoke/20261211T200324Z__Best-switchtest-flash-lite__macbre__sql-metadata-553/macbre__sql-metadata-553__eFVarzZ/agent/router/trace.jsonl`.
    - What the 21:51 run does show (Requirement 9): after `set_model` returned "ok", the very next request went to Google, and Google answered it. So a model change takes effect at the next call (DESIGN.md §6). What is still missing is a successful answer from the new model.
    - Lightning→Flash-Lite fails (HTTP 400); Flash-Lite→Lightning observed working (Best `pyinfra`: 26 calls after the switch, the session kept working; `runs/Best/20261212T075600Z__Best__pyinfra-dev__pyinfra-1679_interface/pyinfra-dev__pyinfra-1679_interf__cntY7de/agent/router/trace.filled.jsonl:39,81,83`).
    - Evidence: `evidence/smoke/20261211T185149Z__Best-switchtest-lightning__macbre__sql-metadata-553/macbre__sql-metadata-553__KqNeYuw/agent/router/trace.jsonl` lines 7-9; `evidence/smoke/20261211T185149Z__Best-switchtest-lightning__macbre__sql-metadata-553/macbre__sql-metadata-553__KqNeYuw/agent/pi/sessions/*.jsonl`.

## Routing across providers

27. **Best can't step up from Lightning to Flash-Lite once Lightning has made a tool call.** Gemini 3 and later require the thought signature of the first function call in each step of the current turn, and answer HTTP 400 without it. A coding task is one turn (one user message, then tool calls). Source: Google, "Thought signatures", generateContent variant (https://aistudio.google.com/docs/thought-signatures.md?generate-content=true, read 11 Dec 2026), "Signatures in function calling parts".
    - Pi 1.8.0 keeps a tool call's signature only for the provider and model that made it, and adds nothing for other models' calls: no placeholder, no setting (`pi-ai/dist/api/google-shared.js:159-162`, `:231-233`, `:271-281`; `api/transform-messages.js:85-119`; no placeholder string in any of the three Pi packages).
    - Observed in the first switch-test smoke: HTTP 400 INVALID_ARGUMENT, "Function call is missing a thought_signature in functionCall parts" (`evidence/smoke/20261211T185149Z__Best-switchtest-lightning__macbre__sql-metadata-553/macbre__sql-metadata-553__KqNeYuw/agent/router/trace.jsonl` line 7). One attempt; Pi retries neither a 400 (provider retry: 408, 409, 429, 5xx, `utils/provider-retry.js:10-23`) nor this message (`utils/retry.js:29-50`, `:261-267`).
    - Google documents two placeholder signatures for "transferring a trace from a different model" (same page, FAQ 1). They are **not** used: the decision (11 Dec) was no request rewriting.
    - Instead, policy version 3 adds `requires_thought_signatures` per model (true for Flash-Lite). The `gemini_signature_lock` rule refuses any step up to such a model once the session holds another model's tool calls (`plugin/src/decide.ts:250-270`). It holds against floors and forced step ups too, because the call could only fail.
    - Consequences:
      - After Best's first step down, it stays on Lightning for the rest of the task.
      - A floor (`**/auth/**`, `**/payments/**`) touched after that is not met under version 3. Version 4 ends the session instead (#29).
      - The trace names `gemini_signature_lock` each time.
    - A step up across providers is only possible through a fresh-context sub-task, which the plugin doesn't have.
    - The lock counts tool calls from any other model, not only another provider's, because Pi drops signatures per model.
    - Untested in a real run: whether Lightning accepts Flash-Lite's history after a step down (the redesigned switch test checks this).
28. **Pi started in `/root`, not in the task's repository at `/testbed`. Fixed before any held-out run: from `dcd61b1` the agent class starts Pi in `/testbed`, the same for A, B and Best.** The task's own scripts use `/testbed` (`solution/solve.sh:5-6` and `tests/test.sh:10-22` — Harbor local task cache, not in repo, for `macbre__sql-metadata-553`), and the task text names no path. In the switch-test smoke, Pi's session cwd was `/root`, and all three Lightning calls looked for the code there (`find /root …`, `ls -la /root/`, `ls -la /root/.pi/`). The 11 Dec Flash-Lite smoke also searched with `find / -name "package.json"`.
    - Why `/root` (Harbor 0.28.0 source): Harbor's Pi adapter runs Pi with no working directory (`harbor/agents/installed/pi.py:557-583`). Daytona then uses the task's `workdir`, else the sandbox's default (`harbor/environments/daytona/environment.py:2337`; the field: `harbor/models/task/config.py:479-483`). Daytona doesn't read the image's `WORKDIR`; the ACA environment does, from the task's own Dockerfile (`harbor/environments/definition.py:138-172`; `harbor/environments/aca_sandbox.py:424`, `:645`).
    - So the adapter ignores no task `workdir`: `macbre__sql-metadata-553` sets none (no `workdir` in its `task.toml`; its Dockerfile is only `FROM swerebench/…`). The five held-out tasks' `task.toml` files aren't in the local cache, so whether they set one is not checked. The agent class logs a warning if one does.
    - Decision (author, 11 Dec): start Pi in `/testbed` for all three configs, applied before any held-out run. `RoutedPi.run()` checks that `/testbed` exists and that the agent user can enter it. It then runs every agent command of the run there, Pi included; otherwise it leaves Harbor's default (`harbor_agents/routed_pi.py:166-194`). An explicit cwd overrides a task `workdir`. The plugin records the folder in `plugin_loaded.cwd` (`plugin/src/router.ts:239`), and the run summaries print it.
    - Found while making the change: **from `/root`, the payments/auth floors could never fire.** The plugin makes a tool's path relative to Pi's cwd and keeps paths outside it absolute, so relative globs don't match them (`plugin/src/glob.ts:53-64`). From `/root`, `/testbed/src/auth/session.py` stays absolute and `**/auth/**` doesn't match. From `/testbed` it is `src/auth/session.py` and matches (checked with the plugin's `repoRelative` and `globMatches`, 11 Dec). No held-out run was affected, because none had run.
    - Side effect, the same for all configs: Pi now reads `/testbed/.pi/settings.json` (`pi/dist/core/settings-manager.js:124`). It also puts any `AGENTS.md` or `CLAUDE.md` in `/testbed` and the folders above it into its prompt (`pi/dist/core/resource-loader.js:130`, `:179-209`). Not checked whether the five held-out repositories contain such files.
    - Not yet seen in a real run; the next switch test is the first.
    - Evidence: `evidence/smoke/20261211T185149Z__Best-switchtest-lightning__macbre__sql-metadata-553/macbre__sql-metadata-553__KqNeYuw/agent/pi/sessions/*.jsonl` (header `cwd`; the three bash commands).
29. **Once another model has made a tool call, Best can't step back up to Flash-Lite in that task, and a floor touched after that ends the session (policy version 4).**
    - The no-step-up part is `gemini_signature_lock` (#27).
    - From version 4, if a payments/auth floor is touched after that point, the plugin ends the session and writes a `floor_unmet_abort` trace line. It doesn't run below the floor (fail closed).
    - The cost of failing closed: the task stops wherever it got to, and the verifier scores that state. Version 3 would have kept working on Lightning.
    - The only way to step up across providers is a sub-task with a fresh context, and the plugin doesn't have one.
    - Code, commit `dcd61b1`: the check and the trace line are in `plugin/src/router.ts:301-319`, the lock in `plugin/src/decide.ts:250-270`, and the line's schema in `plugin/src/trace.ts:177`, `:429`.
    - Tests: `plugin/test/switchtest.test.ts:219` covers a floor touched after the step down (`floor_unmet_abort`, session ended, call not sent). `:247` covers a floor touched on Flash-Lite (the floor holds, nothing ends).
    - Not yet seen in a real run.
30. **Best won't step down to Lightning when fewer than 25 of OpenRouter's free requests are left today (policy version 5, rule `quota_guard`).**
    - Why: after the step down, Best can't come back up (#27, #29), so the rest of the task runs on Lightning's 50-a-day cap (#7). Running out mid-task would leave only failing calls.
    - Policy: `daily_quota: {group: openrouter_free, limit: 50}` on Lightning, `null` on Flash-Lite (the top tier, never a step-down target), and `quota_guard_min_remaining: 25` (`policy/policy.yaml:60-62`, `:90`, `:135`). Reason for 25, inference from source: one call can spend 18 requests when every try fails. That is 6 session attempts (`retry.maxRetries` 5, `harbor_agents/routed_pi.py:85`; Pi `dist/core/agent-session.js:3233-3242`) x 3 HTTP requests (`retry.provider.maxRetries` 2; pi-ai `dist/utils/provider-retry.js:77-99`). 25 covers one such call plus 7 more.
    - Where the count comes from: `scripts/run-config.sh` reads `data.free_model_daily_requests.remaining` just before Harbor starts. It passes the number as `ROUTER_QUOTA_REMAINING={"openrouter_free":<n>}` (`scripts/run-config.sh:158`, `:197-201`), and the plugin counts down from it (`plugin/src/quota.ts`).
    - Counting (documented, Pi 1.8.0): one request per attempt at `before_provider_request`, which fires once per attempt (pi-ai `dist/api/openai-completions.js:127`), plus one per further HTTP response in the same attempt. Pi's provider-level retries fire `after_provider_response` for each error (`dist/utils/provider-retry.js:88-91`) but not `before_provider_request` again (`plugin/src/router.ts:480-491`). Failed attempts count, as OpenRouter counts them.
    - The rule: `plugin/src/decide.ts:281-306` (step 5c, after the signature lock). It also refuses forced step downs (`latency_over_target`, `cost_ceiling`). In that case the ceiling is recorded as exceeded, so the guard overrides the cost ceiling. It never blocks a step up.
    - Fails closed: with routing on, a missing or unreadable value counts as 0 left, so there is no step down. The `quota` trace line records it (`source`, `problems`) and stderr says so (`plugin/src/router.ts:249-270`). A `quota` line is written at load and at session end, with the start count, the requests counted and what is left (`plugin/src/trace.ts:225`, `:452`).
    - Limits:
      - The count is a snapshot. Other use of the same key during the run isn't seen (none planned; one task at a time).
      - A provider-level retry after an error with no HTTP status isn't counted (`provider-retry.js:88` reports only errors that carry a status). In the other direction, an attempt that never reaches OpenRouter still counts as 1.
      - OpenRouter doesn't say whether a request rejected with 429 counts. The plugin counts it.
      - The daily reset at 00:00 UTC (03:00 EAT) isn't seen during a run, so the guard can only be too strict then.
      - 25 left doesn't mean the task finishes on Lightning: a long task can need more.
      - Flash-Lite's own daily cap (500, AI Studio, not in the repo) isn't guarded.
    - Tests: `plugin/test/quota.test.ts` (22 tests: policy keys, parsing, counting, the rule, and the router run, including the guard seeing the session's own requests).
    - **Observed in held-out runs:** `quota_guard` refused a step-down on Best `copier` call 17 when 24 OpenRouter requests remained (`notes/LOG.md:499`). In B's held-out runs, the plugin's quota count included Pi's retries (`max_retries=5`) and the SDK's provider retries (`provider_max_retries=2`), counting 18 requests per failing task and 46 for `pyinfra` (28 ok + 18) while OpenRouter's "used" stopped at 54 (only the 28 ok calls), so the plugin over-counts on errors (the safe direction; **documented** at `plugin/src/router.ts:479-491` at `e839c03`; **observed** in `notes/LOG.md:520-521`, `:525`, `:529`, `:531-535`).

## Limits met in the held-out runs

31. **9 of the 10 A and Best held-out runs ended on Google's 250,000 input-tokens-per-minute 429, which Pi doesn't retry. Pacing only used the requests-per-minute limit.**
    - **Observed:** all 5 A runs (`hermes-webui` 19 calls, `pyinfra` 21, `copier` 23, `fusesoc` 14, `ytmusicapi` 14), 4 of 5 Best runs (`hermes-webui` 17, `copier` 22, `fusesoc` 16, `ytmusicapi` 18), and the night switch test (23 calls) ended on HTTP 429, quotaId `GenerateContentInputTokensPerModelPerMinute-FreeTier`, `limit: 250000`. Only Best `pyinfra` completed (after stepping down to Lightning at call 20). Pi does not retry Google's quota 429 (one `provider_error` per trace, no `auto_retry_start`), so the run ends there and the verifier scores whatever state the code is in. Harbor shows `exception_info` null, as for a wrong fix (#4).
    - **Documented:** the pacer only spaces requests (12 a minute on Flash-Lite, `plugin/src/pacer.ts:18-22`). The 250K TPM limit was recorded in `notes/model-facts.md:41` (AI Studio screenshot, **not independently verifiable**) but was not used.
    - **Inferred:** the held-out prompts grew to 43,084–64,998 tokens; calls started in the 60 s before each 429 sent 217,633–426,144 prompt tokens (28,312–80,018 without `cacheRead`), suggesting cached tokens count toward Google's TPM limit (or Pi's cached figures are wrong, #14). A's and Best's rewards are capped by this limit.
    - Decision (author, 12 Dec): Best ran under the same conditions as A and B (policy version 5, unchanged at `best-heldout-v5`), and the cutoff is disclosed here and in `RESULTS.md`.
    - Evidence: `RESULTS.md:30-34`, `:73-77`, `:103-107`, `:115-121`; `notes/LOG.md:453-463`, `:500`, `:506`, `:513`; `evidence/smoke/20261211T200324Z__Best-switchtest-flash-lite__macbre__sql-metadata-553/macbre__sql-metadata-553__eFVarzZ/agent/router/trace.jsonl:46`; `FAILURES.md`.

32. **What a sub-task doesn't share with its parent (plugin 0.6.0, merged at `f0289d7`).**
    - **Documented:** the parent's signals and floors count only the parent's own tool results (`plugin/src/signals.ts:112-115`); a turn whose only tool was `subtask` counts as no progress. Google's 250K input TPM is shared between parent and child (#31); RPM is paced per process (parent reserves before and after the child, `plugin/src/router.ts:752-757`, `:774-779`).
    - **Documented (accounting):** Harbor reads tokens only from the parent's Pi session (`harbor/agents/installed/pi.py:670-691`; child runs `--no-session`). `eval/results.py` computes cost from Pi's parent session file only, so for a run that uses the `subtask` tool (the demo) the child's cost is missing from `RESULTS.md`, while `receipt.json` (`subtasks`, `cost_usd.subtasks`, `cost_usd.total_with_subtasks`, `plugin/src/receipt.ts:95-106`, `:176-193`) and `task_end` (`outcome.total_cost_usd`, `router.ts:502`) include it. Parent-only breakdowns (`receipt.json` `calls`, `model_mix`, `cache`, `pinned_a`, and `task_end.outcome.calls`) cover only parent calls; `subtask` trace lines hold child per-model usage. Child failed attempts are counted, not their tokens; without a child quota end line, requests fall back to 1 per message (`plugin/src/subtask.ts:386-416`). No per-sub-task timeout; tool result caps the child's answer at 16,000 characters (`subtask.ts:39`).
    - Evidence: `notes/LOG.md:538-551`; `plugin/src/router.ts:502`, `:752-779`; `plugin/src/receipt.ts:95-106`, `:176-193`; `plugin/src/subtask.ts:39`, `:386-416`.

33. **`/route off` cannot return to the starting model once `gemini_signature_lock` applies (plugin 0.6.0).**
    - **Documented / observed (unit test):** if Best stepped down from Flash-Lite and Lightning then made tool calls, `/route off` still turns routing off for the rest of the session, but refuses the switch back to Flash-Lite (`set_model: "refused_by_lock"`): Pi stays on its current model instead of provoking an expected HTTP 400 (#27). Both the UI/stderr notice and the `route_off` trace line say why (signature lock, expected HTTP 400).
    - Evidence: `plugin/src/router.ts:616-634`; `plugin/test/subtask.test.ts:338`; `notes/LOG.md:543`.

34. **`eval/results.py` excludes token usage on failed 503 messages, while Harbor includes it.**
    - **Observed:** on the two held-out runs that had Google HTTP 503 errors before completing/hitting 429, Harbor's `result.json` token totals exceed Pi's successful-call session totals in `RESULTS.md`: Best `fusesoc` +10,424 input tokens (359,877 vs 349,453; output 14,451 vs 13,872) and Best `pyinfra` +77,375 input tokens (1,368,793 vs 1,291,418; output 47,740 vs 43,972).
    - **Documented:** `RESULTS.md` counts tokens on successful assistant calls only (`RESULTS.md:11`).
    - **Inferred / unproven:** which figure the provider bills on failed 503 attempts is unproven.
    - Evidence: `RESULTS.md:11`, `:118`, `:120`; `notes/LOG.md:497`, `:500`.
