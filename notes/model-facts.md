# Model facts (checked 9 Dec 2026)

Every price, limit and model name the plugin, POLICY.md or RESULTS.md uses must come from this file, and this file only from the providers' own pages (or from my own runs, marked "observed"). Pi's built-in model list is not a source: it keeps retired models, and its prices are a snapshot.

## Rule before any run

Before a model is used in any run, send it one tiny request (or run the smoke test). If the provider answers 404 / "no longer available", the model is out. This rule exists because `gemini-2.5-flash-lite` (Pi 1.8.0's default for Google) was rejected on 9 Dec 2026 (see Observed below).

## Google Gemini API: Standard (paid) tier prices, USD per 1M tokens

Source: aistudio.google.com/docs/pricing (redirect target of ai.google.dev/gemini-api/docs/pricing), read 9 Dec 2026.

| Model id | Input | Cached input | Output | Free tier | Notes |
|---|---|---|---|---|---|
| gemini-3.5-flash-lite | 0.30 | 0.03 | 2.50 | Free of charge; **context caching not available on the free tier** | Cheapest current Flash-Lite. |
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
