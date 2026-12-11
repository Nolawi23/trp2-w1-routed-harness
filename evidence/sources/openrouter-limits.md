# OpenRouter API limits

- **URL:** https://openrouter.ai/docs/api-reference/limits. This redirects to https://openrouter.ai/docs/api_reference/limits.
- **Read:** 2026-12-11 18:46 UTC.

Limits table for free model variants:

| Credits purchased (all time) | Requests per minute | Requests per day |
|---|---|---|
| Less than 10 | 20 | 50 |
| At least 10 | 20 | 1000 |

> Making additional accounts or API keys will not affect your rate limits, as we govern capacity globally.

**Used for:** B's `rpm: 20` in `policy/policy.yaml`; the 50/day cap in KNOWN_GAPS.md #7; `notes/LOG.md` (11 Dec, pool research).
