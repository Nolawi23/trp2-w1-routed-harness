# Daytona sandbox network whitelist

- **Repository:** https://github.com/daytonaio/sandbox-network-whitelist, file `whitelist.yaml`.
- **Commit:** `a31a7cdf14c3374d44e5cbb168cb363edff86d62` (committed 2026-12-01T17:22:02Z, "feat: Add Datadog LLM Observability intake to whitelist (#159)").
- **Read:** 2026-12-11 18:46 UTC, from `raw.githubusercontent.com` at that commit.
- **Excerpt:** only the lines this repo relies on, with their line numbers in the file.

```text
11: npm_registry:
12:   - registry.npmjs.org
36: github:
37:   - github.com
64: pypi:
65:   - pypi.org
126: ai_services:
135:   - generativelanguage.googleapis.com
140:   - api.cerebras.ai
141:   - api.groq.com
143:   - openrouter.ai
183: huggingface:
184:   - huggingface.co
194: docker_registries:
195:   - docker.io
```

No line in the file matches `nvidia`, `mistral`, `together` or `models.github` (`grep -c -i -E 'nvidia|mistral|together|models\.github'` → `0`).

**Used for:** the pool choice (DESIGN.md §0); KNOWN_GAPS.md #19; `notes/LOG.md` (11 Dec, Daytona and pool research).
