# Model facts (checked 9 Dec 2026)

Every price, limit and model name the plugin, POLICY.md or RESULTS.md uses must come from this file, and this file only from the providers' own pages (or from my own runs, marked "observed"). Pi's built-in model list is not a source: it keeps retired models, and its prices are a snapshot.

## Rule before any run

Before a model is used in any run, send it one tiny request (or run the smoke test). If the provider answers 404 / "no longer available", the model is out. This rule exists because `gemini-2.5-flash-lite` (Pi 1.8.0's default for Google) was rejected on 9 Dec 2026 (see Observed below).

## Google Gemini API: Standard (paid) tier prices, USD per 1M tokens

Source: aistudio.google.com/docs/pricing (redirect target of ai.google.dev/gemini-api/docs/pricing), read 9 Dec 2026.

| Model id | Input | Cached input | Output | Free tier | Notes |
|---|---|---|---|---|---|
| gemini-3.5-flash-lite | 0.30 | 0.03 | 2.50 | Free of charge; **context caching not available on the free tier** (Google's wording; but the 11 Dec smoke run reported cached tokens on the free tier, see "Run pool" below) | Cheapest current Flash-Lite. |
| gemini-3.8-flash | 0.75 until 31 Dec 2026, then 1.50 | 0.075, then 0.15 | 3.75, then 7.50 | Free of charge, caching free | Price doubles on 1 Jan 2027. |
| gemini-3.6-flash | 0.75 until 31 Dec 2026, then 1.50 | 0.075, then 0.15 | 3.75, then 7.50 | Free of charge, caching free | |
| gemini-4-hydrogen | 1.50 | 0.075 | 7.50 | Free of charge | 5x Flash-Lite on input, 3x on output. |
| gemini-4-carbon | 4.00 | 0.20 | 20.00 | Not available | Paid only. |
| gemini-3.1-pro (preview) | 2.00 (prompts up to 200k) | 0.20 | 12.00 | Not available | Paid only. |
| gemini-2.5-flash-lite | 0.10 | 0.01 | 0.40 | listed | **Rejected for new users (observed 404).** Do not use. |

Pi 1.8.0's catalog has the same numbers for gemini-3.5-flash-lite (input 0.3, output 2.5, cacheRead 0.03, cacheWrite 0), checked in the published package.

## Google Gemini API: caching

- Implicit caching is on by default for Gemini 2.5 and newer models; a request whose beginning matches a recent request can be billed at the cached price (ai.google.dev/gemini-api/docs/caching).
- Cached input costs 10% of normal input (e.g. 0.03 vs 0.30 for 3.5 Flash-Lite), i.e. a 90% discount.
- **No write premium:** writing to the cache costs the normal input price; implicit caching has no storage cost (Google Cloud context-cache overview). This differs from the brief's worked example (Anthropic: read 0.05x, write 1.25x).
- Minimum prompt size for implicit caching: 4,096 tokens on Gemini 3.5 to 3.8 Flash; Flash-Lite's minimum is not listed on the page I read.
- Gemini 4 models in agent loops: the full previous request is cached only if the new request adds at least 2,050 tokens; otherwise the last 2,050 tokens are re-processed at the normal price (caching docs).
- Cache lifetime for implicit caching is **not published**: prefixes stay in memory until capacity is reclaimed. The plugin must therefore treat "warm" as an estimate and check it against reported cached tokens.
- Usage field: Google reports `cachedContentTokenCount`; Pi passes it on as `usage.cacheRead` (observed, see below).

## Google Gemini API: free-tier limits

- Google does not publish free-tier RPM / TPM / RPD per model. They are shown only in AI Studio (Rate limits), "are not guaranteed", and daily quotas reset at midnight Pacific time (aistudio.google.com/docs/rate-limits).

| Model | RPM | TPM | RPD |
|---|---|---|---|
| gemini-3.5-flash-lite | 15 (peak 9) | 250K (peak 213.07K) | 500 (peak 16) |
| gemini-3.8-flash | 5 (peak 6) | 250K (peak 28) | 20 (peak 22) |
| gemini-3.6-flash | 5 (peak 2) | 250K (peak 5.69K) | 20 (peak 4) |
| gemini-4-hydrogen | 5 (peak 0) | 250K (peak 0) | 20 (peak 0) |

AI Studio → Rate Limit, project gen-lang-client-0003683847, last 28 days, read 9 Dec 2026 16:43 EAT. Values in brackets are my peak use. Google says limits aren't guaranteed; RPD resets at midnight Pacific.

## Second provider (required: at least 2 providers)

- **Mistral: not usable for free.** Since early November 2026 Mistral's free plan covers its Vibe and Studio apps but not the API (per Mistral's usage-limits docs as quoted by third parties). Paid API only.
- **Candidates Pi 1.8.0 supports natively:** NVIDIA build.nvidia.com (`NVIDIA_API_KEY`, endpoints listed at cost 0 in Pi; free use is rate-limited, reported 40 requests per minute), OpenRouter (`OPENROUTER_API_KEY`, free models limited to 20 requests per minute and 50 per day, 1,000 per day after a one-off purchase of 10 credits), Groq (`GROQ_API_KEY`), Cerebras (`CEREBRAS_API_KEY`, free tier limited to an 8K context, too small for Pi).
- Still to decide: which one, which model, and which published list price it is reported at (a free endpoint has no price; the brief requires costs at the prices paid and a 3x spread between the most and least expensive model).

## Observed (my own runs)

| Date | What | Evidence |
|---|---|---|
| 9 Dec 2026 | Google rejects `gemini-2.5-flash-lite` for new users: 404 NOT_FOUND, "no longer available to new users ... use models/gemini-3.5-flash-lite". | `runs/smoke/20261209T090937Z__pi-1.8.0__macbre__sql-metadata-553/.../agent/pi.txt` |
| 9 Dec 2026 | Pi stopped after that one failed call (`stopReason: "error"`, `willRetry: false`). Harbor still reported the trial as a normal result: Exceptions 0, reward 0.0. A provider error is indistinguishable from a failed fix in Harbor's summary. | same run, `result.json`, `verifier/reward.txt` |
| 9 Dec 2026 | Pi's usage record per call: `input`, `output`, `cacheRead`, `cacheWrite`, `totalTokens`, and `cost` with the same keys. | same run, `agent/pi.txt` |
| 9 Dec 2026 | Oracle on the same task: reward 1.0 in 2m04s, so the Codespace, Docker, Harbor 0.28.0 and the task image work. | `runs/smoke/20261209T090937Z__oracle__macbre__sql-metadata-553/` |

## Run pool (decided 11 Dec 2026): sources for policy/policy.yaml

Tier 1 = NVIDIA Nemotron 3.5 Lightning, free variant via OpenRouter; tier 2 = Gemini 3.5 Flash-Lite. Config A = Flash-Lite pinned, B = Lightning pinned, Best = routing between them.

**Pi 1.8.0 catalog ids** (pi-ai `dist/providers/data/*.json` in the npm-packed package; used for the ids only, not as a price source):
- `openrouter/nvidia/nemotron-3.5-lightning:free`: openrouter.json, key `chat:nvidia/nemotron-3.5-lightning:free` (api openai-completions, contextWindow 1,000,000, maxTokens 65,536, cost 0/0/0/0). The paid variant `nvidia/nemotron-3.5-lightning` is also listed (0.05 / 0.16, cacheRead 0.01).
- `google/gemini-3.5-flash-lite`: google.json, key `chat:gemini-3.5-flash-lite` (cost 0.3 / 2.5, cacheRead 0.03).

**NVIDIA Nemotron 3.5 Lightning on OpenRouter.** Source: openrouter.ai/nvidia/nemotron-3.5-lightning:free and openrouter.ai/nvidia/nemotron-3.5-lightning, read 11 Dec 2026.
- Both pages show only the paid ("standard") variant's prices, per provider, input / output per 1M tokens: Darkbloom 0.02 / 0.096, Fireworks Spot 0.025 / 0.10, ModelRun 0.05 / 0.16, Fireworks 0.05 / 0.20, DeepInfra 0.06 / 0.16, CoreWeave 0.07 / 0.20 ("plus 1 more" not shown).
- The `:free` variant's price is not printed on the page; it is OpenRouter's free variant (no charge).
- **Price used in the policy: 0.025 in / 0.10 out**, the paid id `nvidia/nemotron-3.5-lightning` (no `:free`) as published by OpenRouter's API, read 11 Dec 2026 (the author's reading; it matches the Fireworks Spot row above). The runs call `:free`, so this is a nominal price for cost comparison, not what the runs are billed. Provider range on the model page: input 0.02-0.07, output 0.096-0.20. Pi's catalog has 0.05 / 0.16 for the paid id (above); not used.
- Gap to Flash-Lite (0.30 / 2.50): 12x input, 25x output at 0.025 / 0.10; 15x / 26x at the low end (0.02 / 0.096); 4.3x / 12.5x at the high end (0.07 / 0.20).
- Cache read / write prices and context length: not shown on either page. The models API lists `input_cache_read` 0.000000005 per token, $0.005 per 1M (read 11 Dec 18:46 UTC, `evidence/sources/openrouter-models-lightning.md`); policy version 2 on uses it. Cache write = input price (ASSUMED: none published).
- Rate limits for `:free` models (openrouter.ai/docs/api/reference/limits, read 11 Dec 2026): **20 requests per minute**; **50 requests per day** with less than 10 credits purchased (all time), **1,000 per day** with at least 10. "switch to the paid variant of the model, which has no platform-level request cap." Daily usage shows in GET /api/v1/key as `free_model_daily_requests`. A negative credit balance can give 402 errors even on free models.

**Gemini 3.5 Flash-Lite.** Source: aistudio.google.com/docs/pricing (redirect target of ai.google.dev/gemini-api/docs/pricing), read 11 Dec 2026 (re-read; same as 9 Dec above).
- Paid tier (Standard): input 0.30, output 2.50, context caching 0.03 per 1M tokens; storage 1.00 per 1M tokens per hour (read from a summary of the page, not checked word for word; may be the 2027 rate). Free tier: free of charge, context caching not available.
- **Observed on the free tier (11 Dec 2026 smoke run, Flash-Lite pinned):** Pi reported cacheRead 110,032 of 149,591 prompt tokens (73.6%; 39,559 uncached; cacheWrite 0; 17 assistant messages), in `runs/smoke-daytona/20261211T124235Z__pi-1.8.0__macbre__sql-metadata-553/macbre__sql-metadata-553__BCtztPK/agent/pi.txt`. So caching happened on the free tier. Whether the free tier discounted those tokens is unknown (it is free of charge either way). Paid-tier runs would bill them at 0.03.
- Write premium: none on Gemini; writing costs the input price (documented, "Google Gemini API: caching" above). The policy's cache_write 0.30 follows from that.
- RPM: not published on aistudio.google.com/docs/rate-limits ("can be viewed in Google AI Studio"). The policy uses 15, from this project's AI Studio rate-limit page (free tier, read 9 Dec 2026, table above); RPD 500.
- RPM evidence from a run: the same smoke run got a 429 at `pi.txt` line 141: `RESOURCE_EXHAUSTED`, "limit: 15, model: gemini-3.5-flash-lite", quotaId `GenerateRequestsPerMinutePerProjectPerModel-FreeTier`. It also got 7 x 503 "high demand" (lines 17, 58, 66, 74, 91, 99, 124), retried by Pi's default session retry (3 attempts, 2 s / 4 s).

**Retries for all runs (A, B, Best alike).** `harbor_agents/routed_pi.py` writes the agent user's `~/.pi/agent/settings.json` with `retry.maxRetries` 5 (Pi session retry, for 503 "high demand" bursts) and `retry.provider.maxRetries` 2 (provider-level retry by HTTP status, which covers 429; Pi's session retry skips quota errors). Pi 1.8.0 sources: settings-defaults.js:17-25, settings-manager.js:707-725 and 747-752, provider-retry.js:10-22 and 77-99, retry.js:4-28. The plugin records what it found in the `plugin_loaded` trace line (`pi_retry`).
- **Daily caps and failed attempts.** OpenRouter counts failed attempts toward the `:free` daily cap: "Failed attempts count toward that daily cap, and a negative balance blocks free models until you add credits." (https://openrouter.ai/pricing, FAQ "Do you enforce rate limits?", read 11 Dec 2026). So every Pi retry, session or provider level, spends one of the 50 (or 1,000) requests. The page does not say whether a request rejected with 429 counts. The limits and get-current-key pages don't mention failed attempts. `scripts/run-config.sh` reads the real count before each B or Best run: GET https://openrouter.ai/api/v1/key, fields `data.free_model_daily_requests.used`, `.limit`, `.remaining` (resets at UTC midnight; https://openrouter.ai/docs/api/api-reference/api-keys/get-current-key).
