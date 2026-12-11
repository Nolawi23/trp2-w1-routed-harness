# Source excerpts

Short, dated excerpts of the provider pages that this repo's numbers depend on. Only the lines that a number or rule depends on are quoted, never whole pages. Each file gives the URL, the time it was read, and the docs that use it.

All were fetched with `curl -s -L` on **2026-12-11 at 18:46 UTC (21:46 EAT)**, each returning HTTP 200. The whitelist commit was resolved through the GitHub API. Quotes are verbatim; `…` marks a cut, and `[…]` an editor's note.

| File | Source | Used for |
|---|---|---|
| [gemini-pricing-flash-lite.md](gemini-pricing-flash-lite.md) | Gemini API pricing, Gemini 3.5 Flash-Lite | A's prices; free-tier caching "Not available" |
| [gemini-rate-limits.md](gemini-rate-limits.md) | Gemini API rate limits | RPD reset time, per-project limits, "not guaranteed" |
| [openrouter-limits.md](openrouter-limits.md) | OpenRouter API limits | B's 20 RPM and 50 requests/day; extra keys don't help |
| [openrouter-pricing-faq.md](openrouter-pricing-faq.md) | OpenRouter pricing page, FAQ | Failed attempts count toward the daily cap |
| [openrouter-models-lightning.md](openrouter-models-lightning.md) | OpenRouter models API, Lightning entries | B's paid reference price and context length |
| [daytona-network-limits.md](daytona-network-limits.md) | Daytona network limits | Tier 1 network is restricted to essential services |
| [daytona-whitelist.md](daytona-whitelist.md) | daytonaio/sandbox-network-whitelist at `a31a7cdf14` | Which model and package hosts a Tier 1 sandbox reaches |
