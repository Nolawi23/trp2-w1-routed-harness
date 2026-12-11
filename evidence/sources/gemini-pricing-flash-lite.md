# Gemini API pricing: Gemini 3.5 Flash-Lite

- **URL:** https://ai.google.dev/gemini-api/docs/pricing. This redirects to https://aistudio.google.com/docs/pricing, the URL cited in `notes/LOG.md`.
- **Read:** 2026-12-11 18:46 UTC.
- **Section:** "Gemini 3.5 Flash-Lite", tab "Standard". The table's columns are Feature, Free Tier, and Paid Tier (per 1M tokens in USD).

> * Input price
> * Free of charge
> * $0.30 (text / image / video / audio)
>
> * Output price (including thinking tokens)
> * Free of charge
> * $2.50
>
> * Context caching price
> * Not available
> * $0.03
>   $1.00 / 1,000,000 tokens per hour (storage price)

**Used for:**
- A's reference prices in `policy/policy.yaml` and DESIGN.md §3.
- "Free-tier context caching: Not available": `notes/LOG.md` (11 Dec 15:44) and KNOWN_GAPS.md #14.
