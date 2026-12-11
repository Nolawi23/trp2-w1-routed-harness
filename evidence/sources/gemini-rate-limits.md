# Gemini API rate limits

- **URL:** https://ai.google.dev/gemini-api/docs/rate-limits. This redirects to https://aistudio.google.com/docs/rate-limits.
- **Read:** 2026-12-11 18:46 UTC.

> Rate limits are applied per project, not per API key. Requests per day (**RPD**) quotas reset at midnight Pacific time.

> Specified rate limits are not guaranteed and actual capacity may vary.

The per-model free-tier numbers (15 RPM, 500 RPD for Flash-Lite) are not on this page. They come from the project's AI Studio rate-limit screen, which is **not independently verifiable**. The exception is 15 RPM, which the 11 Dec run observed in a 429 body (`limit: 15`).

**Used for:** KNOWN_GAPS.md #8; `notes/LOG.md` (11 Dec, pool research).
