# Sources for each scenario mechanism

Week 1 Interim, world `software/copperline-agent-platform`. Aliases are the ones defined in the Week 1 brief's References section. "Observed" means I saw it myself in this repository's setup or runs; the file and line are given so it can be checked.

| Scenario | Mechanism it rests on | Where it is documented or observed |
|---|---|---|
| A: payments reviews ran on the cheap model | A renamed configuration key is read under its old name; the reader finds nothing, falls back to a default and raises no error. Here the default removes the tier floor. | **Observed:** Harbor 0.28.0 maps the provider name `google` to `gemini` in its auth resolution (`agent_auth_resolution.py:305-317`), and a `gemini/<model>` spec becomes `--provider gemini`, which Pi 1.8.0 does not have (`notes/harbor-findings.md`). **Observed:** `notes/harbor-findings.md` shows that with default model parsing, `google/<model>` gets no provider and no API key forwarded, with no error: a silent drop of a setting. Harbor `cli/jobs.py:669-678` defines the `--sm` flag that skips the mapping, and `cli/jobs.py:1728-1730` applies it. Floors that task text must never lower: Week 1 brief, Requirement 1. |
| B: cache hit rate dropped to zero overnight | Providers report cached input tokens under different field names, so a meter that reads one name sees zero when the provider uses another. The cache still works; only the reading is wrong. | **Prompt caching prices A** (Anthropic reports `cache_read_input_tokens`); **Prompt caching prices B** (OpenAI reports `usage.input_tokens_details.cached_tokens` in the Responses API). In the world, the meter reads the field the vendor API returns, and a vendor API version change renames it. **Observed:** my smoke run (9 Dec) shows Pi passing cached tokens on as `cacheRead` (`agent/pi.txt`); Google's own field is `cachedContentTokenCount` ([Gemini API: context caching](https://ai.google.dev/gemini-api/docs/generate-content/caching); [Vertex AI: context cache overview](https://cloud.google.com/vertex-ai/generative-ai/docs/context-cache/context-cache-overview)). |
| C: plugin release passed its health check | A health check that only tests that the process is up passes a release whose API fails, so the rollout promotes it; the fix is redeploying the last good release. | Kubernetes docs, [Configure Liveness, Readiness and Startup Probes](https://kubernetes.io/docs/tasks/configure-pod-container/configure-liveness-readiness-startup-probes/); Kubernetes docs, [Deployments: Rolling Back a Deployment](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/#rolling-back-a-deployment). |

## Risks in my runs that are not world scenarios

| Risk | Mechanism it rests on | Where it is documented or observed |
|---|---|---|
| Extra (not a world scenario): 429s as soon as runs go parallel | A request budget kept separately in each process: N processes each believe they own the whole per-key limit, so together they send N times the limit and the provider answers 429. | **Observed:** `harbor run --help` lists `--n-concurrent -n <int>` with "default: 4" (`notes/harbor-findings.md`), so a plugin that lives inside each Pi process runs as several independent copies by default. Per-key request limits: **Gateway free-tier limits** (20 requests per minute on free models). **Observed:** AI Studio shows my gemini-3.8-flash peak at 6/5 RPM and 22/20 RPD over the last 28 days. |
| Extra (not built: the world has no action that repairs it): cost per task doubled but nobody switched | A provider discounts only a prompt whose beginning matches a recent request. Compaction rewrites the beginning of the conversation, so every compaction is a cache reset, and frequent compaction keeps the cache cold. | Week 1 brief, Requirement 5 ("treat a compaction as the cache reset it is") and "Questions to think through" (a cold cache after compaction). **Pi extensions** (`before_provider_request`: changing bytes near the front of the request is a cache miss). **Prompt caching prices A** (cache reads and writes, and their lifetimes). |

## Behaviour observed in my own runs

From the first smoke run in the Codespace (9 Dec 2026, Harbor 0.28.0, Pi 1.8.0, task `swe-rebench/macbre__sql-metadata-553`). Full details in `notes/model-facts.md`.

| What I saw | Evidence | Which scenario it supports |
|---|---|---|
| The provider retired the model Pi's own catalog still lists: Google answered `404 NOT_FOUND ... no longer available to new users` for `gemini-2.5-flash-lite`. | `runs/smoke/20261209T090937Z__pi-1.8.0__macbre__sql-metadata-553/.../agent/pi.txt` | General realism: provider behaviour changes without notice; the world's llm-provider can retire a model. |
| After that error Pi stopped (`stopReason: "error"`, `willRetry: false`) and Harbor reported Exceptions 0 and reward 0.0, the same as a wrong fix. | same run, `result.json`, `verifier/reward.txt` | All scenarios: a responder looking only at pass rates cannot tell a provider failure from a model failure; the evidence is in the agent log. |
| Pi reports usage per call as `input`, `output`, `cacheRead`, `cacheWrite` (Google's own field is `cachedContentTokenCount`). | same run, `agent/pi.txt` | B: cached tokens travel under different names at each layer. |
| Google lists context caching as "not available" on the free tier for `gemini-3.5-flash-lite`, and implicit caching has no write premium (normal input price) and no published lifetime. | Gemini API pricing and caching docs, read 9 Dec 2026 (`notes/model-facts.md`) | B, and the compaction extra row: a 0% cache rate can be correct (free tier) or a misreading; staying vs switching must be priced per provider. |

## Where the world simplifies

- **One provider component.** The model router has a single output for requests, so the pool's two providers sit behind one `llm-provider` component; its card says so.
- **The kill switch is not wired to routing.** Rolling back or redeploying a plugin release changes the plugin deploy's own release and error rate (C), but not the router's decisions.
- **No 429s from parallel runs.** Pi's request rate is capped at 40/min against a 120/min plan, so 429s from parallel runs can't be reproduced in the world.
- **Fixed prices.** Prices, the cached-input discount and rate limits are fixed numbers chosen for the world, not live provider price sheets.
- **No per-call traces and no /route command.** The world has neither; the routing plugin's decision records live in `audit-log`.
- **C: rollback semantics.** In the world, rolling back the current rollout does nothing once r2 is promoted, so the fix is redeploying r1. In Kubernetes, `rollout undo` returns to the previous revision.
- **B: what the rename is.** The world models the field rename as a vendor API version change; my sources show the names differ across providers and layers, not across versions of one API.

## What these scenarios mean for my router

- **A:** the policy loader refuses to start if a floor or other required key is missing or misspelled; there is no default tier.
- **B:** the receipt reads the cached-token field per provider, checked against one raw response each; 0% on the Flash-Lite free tier is expected, not a bug.
- **C:** before full runs, the smoke run makes a real routing call, not just a load check.
- **429 risk:** one shared request counter across Pi processes, or `-n 1` on free tiers.
