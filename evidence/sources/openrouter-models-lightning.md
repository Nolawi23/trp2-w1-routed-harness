# OpenRouter models API: Nemotron 3.5 Lightning entries

- **URL:** https://openrouter.ai/api/v1/models (JSON).
- **Read:** 2026-12-11 18:46 UTC.
- **Excerpt:** the two entries whose `id` starts with `nvidia/nemotron-3.5-lightning`. Only these fields are kept: `id`, `name`, `context_length`, `pricing`. Prices are USD per token.

```json
{"id": "nvidia/nemotron-3.5-lightning", "name": "NVIDIA: Nemotron 3.5 Lightning", "context_length": 1048576, "pricing": {"prompt": "0.000000025", "completion": "0.0000001", "input_cache_read": "0.000000005"}}
{"id": "nvidia/nemotron-3.5-lightning:free", "name": "NVIDIA: Nemotron 3.5 Lightning (free)", "context_length": 1000000, "pricing": {"prompt": "0", "completion": "0"}}
```

Per 1M tokens, the paid id costs $0.025 input, $0.10 output and $0.005 cached input.

**Used for:**
- B's reference price and the 3× rule (12× input, 25× output against Flash-Lite's $0.30 / $2.50): DESIGN.md §0; `notes/LOG.md` (11 Dec, pool decision and 21:40).
