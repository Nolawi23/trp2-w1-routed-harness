# Event log

One entry per event, oldest first. Times are EAT (UTC+3). **Observed** means seen in this project's own runs or accounts; **documented** means read on a provider's or tool's page. Every entry names its evidence. **Not independently verifiable** marks something the author stated or saw on a screen that left no file in this repo and no public page to check: chat-only statements, and screenshots that are not in `evidence/screenshots/` (that folder doesn't exist yet).

Entries for 7–10 Dec, and parts of the 11 Dec entries, come from `notes/LOG-backfill.md` (the author's earlier chats). Each item was checked against its evidence on 11 Dec. The per-item result (verified, corrected, not independently verifiable, held) is in `notes/LOG-backfill-check.md`.

Run folders under `runs/` are gitignored. The Daytona smoke runs that count as evidence are copied byte for byte to `evidence/smoke/`: oracle, plain Pi, and the Best switch test (`diff -r` showed no difference, 11 Dec).

---

### 2026-12-07 18:45 and 19:30: Repo created; the first commit pins Pi 1.8.0 and Harbor 0.28.0
- **What:**
  - The GitHub repo was created at 18:45, private at first.
  - First commit `adf667f` at 19:30: devcontainer, setup and smoke scripts, Harbor findings.
  - Versions pinned: Pi (`@earendil-works/pi-coding-agent`) 1.8.0, the latest on npm, published 2026-12-03 per `npm view` that day; Harbor 0.28.0.
  - Harbor installs the pinned Pi only when given `--ak version=1.8.0`. Without it, Harbor installs `@latest`.
- **Kind:** observed (git, GitHub API); documented (Harbor source).
- **Evidence:**
  - `git log adf667f`
  - GitHub API (unauthenticated, read 11 Dec): `"created_at": "2026-12-07T15:45:43Z"`
  - `notes/HANDOFF.md:15` ("(private)"), `:28`
  - `notes/harbor-findings.md:4`
  - `harbor/agents/installed/pi.py:263-282`

### 2026-12-07 19:30: Smoke candidates picked from registry metadata only
- **What:** `macbre__sql-metadata-553`, `fabfuel__circuitbreaker-67` and `valohai__valohai-cli-321` were picked from task metadata, without running any of them.
- **Kind:** decision.
- **Evidence:** `notes/smoke-candidates.md:13-15` (first committed in `adf667f`).

### 2026-12-07 to 12-08: Harbor installed on the Mac only to read its source
- **What:**
  - Harbor 0.28.0 went into `.venv-harbor-ref/` (gitignored) for reading its source. Neither Docker nor Pi is on the Mac.
  - The venv was rebuilt at the new repo path on 8 Dec. The handoff note gives its size as 482 MB; on 11 Dec, after the Daytona SDK install, it is 532 MB.
  - Since 11 Dec, Harbor on the Mac also orchestrates the Daytona runs (see 11 Dec), still without local Docker or Pi.
- **Kind:** observed.
- **Evidence:** `notes/HANDOFF.md:17`; `du -sh .venv-harbor-ref` → `532M` (11 Dec).

### 2026-12-08: Repo moved from ~/Projects to ~/TRP2/WEEK 1/
- **Kind:** observed.
- **Evidence:** `notes/HANDOFF.md:14` ("moved there from ~/Projects on 2026-12-08").

### 2026-12-08 16:07: Registry snapshot of all 860 tasks saved
- **What:**
  - Saved `task_ids.json`, `all_task_meta.json` and `all_task_files.json`.
  - All 860 tasks have 0 MCP servers.
  - Images are about 1.2 GB compressed, amd64 only.
- **Kind:** observed.
- **Evidence:** `notes/registry-metadata/`; commit `38d61b5`; `notes/HANDOFF.md:36`.

### 2026-12-09 11:07: Codespace build fixed
- **What:** Dropped a broken Yarn apt source from `.devcontainer/Dockerfile`.
- **Kind:** observed.
- **Evidence:** commit `a87b5e8`.

### 2026-12-09 12:09: Pi smoke on gemini-2.5-flash-lite gets Google 404; Harbor reports reward 0, no exception
- **What:** In the GitHub Codespace, Pi 1.8.0 on `google/gemini-2.5-flash-lite` (Pi's default Google model) got `404 NOT_FOUND`: the model is "no longer available to new users", use `models/gemini-3.5-flash-lite`. Pi stopped after that one failed call (`stopReason: "error"`, `willRetry: false`). Harbor reported Exceptions 0 and reward 0.0, so a provider error looks the same as a failed fix in Harbor's summary.
- **Runtime:** the author recalls Harbor's runtime as 46 s, from terminal output pasted only in chat. This is **not independently verifiable**. The 11 Dec Pi run's 17 requests also took 46 s (45.8 s), so the two may have been mixed up.
- **Kind:** observed.
- **Evidence:** `notes/model-facts.md`, "Observed" table (rows dated 9 Dec). The run folder (`runs/smoke/20261209T090937Z__pi-1.8.0__macbre__sql-metadata-553/`) was in the Codespace and isn't on this Mac (`runs/smoke` doesn't exist here). The Codespace can no longer be reached (see 11 Dec 14:56), so the raw files are lost. The time is the folder's job timestamp, 09:09:37 UTC.

### 2026-12-09 12:09: Oracle reward 1.0 in the Codespace
- **What:** The oracle agent on `macbre__sql-metadata-553` scored reward 1.0 in 2m04s. The Codespace, Docker, Harbor 0.28.0 and the task image worked.
- **Kind:** observed.
- **Evidence:** `notes/model-facts.md`, "Observed" table. Same caveat: `runs/smoke/20261209T090937Z__oracle__macbre__sql-metadata-553/` stayed in the Codespace and is lost.

### 2026-12-09 22:45: Interim admitted: scenarios A, B and C at v1.1.0
- **What:**
  - In the Sim Hours world `software/copperline-agent-platform`, three scenarios were admitted at v1.1.0:
    - A `payments-reviews-cheap-model`
    - B `cache-hits-dropped-overnight`
    - C `plugin-release-passed-healthcheck`
  - Not built as world scenarios: D (compaction resets the cache) and the 429 scenario.
  - PREDICTIONS.md was committed earlier the same day, before any held-out run (see FAILURES.md).
- **Kind:** observed.
- **Evidence:** commit `5b6c4fe`; `interim/ADMISSION.md`.

### 2026-12-09: Repo made public
- **What:**
  - The author made the repo public on 9 Dec. This is **not independently verifiable**: no record of when the visibility changed was kept.
  - It is public now. An unauthenticated GitHub API request on 11 Dec returned `"private": false` and `"visibility": "public"`. The author also confirmed it with an anonymous clone on 11 Dec.
- **Kind:** observed (11 Dec state); not independently verifiable (9 Dec date).
- **Evidence:** `curl -s https://api.github.com/repos/Nolawi23/trp2-w1-routed-harness` (11 Dec).

### 2026-12-10 or 11: Interim grade, and the lesson taken from it
- **What:**
  - The author reports the interim grade as 88/100: realism 5/5, sealed half 5/5 (after rescaling), interview 3/5. This is **not independently verifiable**: it was seen on the tenx assignment page and shared only in chat.
  - The interview lost points because an inference ("the cache kept working, only the field name changed") was stated as confirmed.
  - Lesson applied here: this log and the drafts label every inference as one, and keep it apart from what was observed.
- **Kind:** not independently verifiable.
- **Evidence:** none in the repo.

### 2026-12-11 14:33: Held-out list posted; committed at 14:56
- **What:**
  - Abdulhamid (Lead Tutor) posted the five held-out tasks in Slack #all-announcement at 14:33:30: "Everyone runs the same five, from the SWE-rebench leaderboard dataset on Harbor".
  - In the thread, a trainee asked whether 20 had been cut on purpose. Yonatan Fasika (Tutor) replied: "due to resources you guys can get 20 would take a lot of time and it would consume lots of resources. But you can experiment by yourself."
  - The list was committed unchanged as `HELDOUT.md` in `532e9b7` ("Add held-out task list, unchanged", 2026-12-11 14:56:29 +0300).
  - All five are in the registry snapshot, with the same spec: difficulty medium, category debugging, 1 CPU, 8192 MB memory, 16384 MB storage, agent timeout 3000 s.
- **Kind:** documented (Slack thread, re-read on 11 Dec; Slack shows MSK, also UTC+3); observed (registry).
- **Evidence:** `HELDOUT.md`; `git log -- HELDOUT.md`; `notes/registry-metadata/all_task_meta.json` (the five entries).

### 2026-12-11 before 14:56: GitHub account locked for billing; Codespaces and Actions blocked; moved to Daytona
- **What:**
  - The Codespace would not start because of a billing error. **Not independently verifiable** (screenshots, chat only).
  - Actions run 48777753556 (workflow `smoke.yml`, committed in `06bb6dd`) failed twice without starting: attempt 1 was created 14:56:49, attempt 2's job completed at 15:03:07. GitHub's annotation reads: "The job was not started because your account is locked due to a billing issue."
  - **GitHub billing page** (screenshots, chat only; **not independently verifiable**):
    - Codespaces compute was 2.2 h on a 4-core machine, on 9 Dec only: 8.8 core-hours, gross $0.79, billed $0.
    - The account is on the Free plan, with no payments ever made and no payment method on file.
  - **Inference (unproven):** the lock is linked to GitHub Education student benefits ending.
  - A GitHub support ticket was opened. **Not independently verifiable.**
  - Runs moved to Daytona cloud sandboxes. Harbor (`--env daytona`) orchestrates from the Mac; Docker, Pi and the verifier run inside the sandbox. The Daytona SDK 0.240.0 was installed into `.venv-harbor-ref` at 15:26.
- **Kind:** observed (Actions run); not independently verifiable (Codespace, billing page, ticket); inference (Education benefits).
- **Evidence:**
  - `gh api repos/Nolawi23/trp2-w1-routed-harness/actions/runs/48777753556/attempts/1`, and `…/check-runs/<job>/annotations` for the message
  - https://github.com/Nolawi23/trp2-w1-routed-harness/actions/runs/48777753556
  - `scripts/smoke-daytona.sh`
  - `.venv-harbor-ref/lib/python3.14/site-packages/daytona-0.240.0.dist-info`

### 2026-12-11: Daytona Tier 1 limits; storage capped below the task spec
- **What:**
  - **Account** (dashboard screenshots, chat only; **not independently verifiable**):
    - Tier 1, with $100 of free credit that expires in one year.
    - Caps per sandbox: 4 vCPU, 8 GiB memory, 10 GiB storage.
    - Caps for the whole organisation: 10 vCPU, 10 GiB memory, 30 GiB storage.
  - **Storage:** All 860 tasks in the dataset, the five held-out ones included, request `storage_mb` 16384. Harbor passes `storage_mb // 1024` GB as the sandbox disk, so runs use `--override-storage-mb 10240`. **This deviates from the task spec** (10 GiB instead of 16 GiB).
  - **Memory:** 850 tasks request 8192 MB and 10 request 16384 MB. None of those 10 is held out.
  - **Network:** Tier 1 sandboxes reach only Daytona's "essential services". On the list are:
    - npm
    - GitHub
    - PyPI
    - `generativelanguage.googleapis.com` (Gemini)
    - Cerebras
    - Groq
    - `openrouter.ai`
    - Hugging Face
    - Docker Hub

    Not on the list: `integrate.api.nvidia.com`, `api.mistral.ai`, `api.together.ai`, `models.github.ai`.
- **Kind:** not independently verifiable (account figures); documented (storage request, Harbor behaviour, network list).
- **Evidence:**
  - Storage requests: `notes/registry-metadata/all_task_meta.json`.
  - Harbor's storage override:
    - the option is at `harbor/cli/jobs.py:971-974` and is applied at `:1869-1870`
    - the disk size comes from `harbor/environments/daytona/environment.py:1324-1336`
  - Override applied in the runs: `evidence/smoke/*/*/config.json` (`"override_storage_mb": 10240`).
  - Network policy: https://www.daytona.io/docs/en/network-limits (read 11 Dec 2026).
  - Whitelist: daytonaio/sandbox-network-whitelist `whitelist.yaml` at commit `a31a7cdf14` (2026-12-01):
    - npm: lines 11-13
    - GitHub: 36-39
    - PyPI: 64-66
    - Gemini: 135
    - Cerebras: 140
    - Groq: 141
    - OpenRouter: 143
    - Hugging Face: 183-185
    - Docker Hub: 193-197
    - No entry matches nvidia, mistral, together or GitHub Models.

### 2026-12-11 15:31 and 15:33: First two Daytona oracle attempts fail on credentials
- **What:** Both attempts ended before any sandbox existed: `DaytonaAuthenticationError: Failed to create sandbox: Invalid credentials`. No reward file. No model was called.
- **Cause:** the author reports that a wrong key value was pasted. This is **not independently verifiable**.
- **Kind:** observed (error); not independently verifiable (cause).
- **Evidence:** `runs/smoke-daytona/20261211T123120Z__oracle__…/…/result.json` and `runs/smoke-daytona/20261211T123325Z__oracle__…/…/result.json`. These are local only (runs/ is gitignored) and were not copied to evidence/.

### 2026-12-11 15:39: Oracle on Daytona, reward 1.0
- **What:** The oracle on `macbre__sql-metadata-553`, in a Daytona sandbox with storage capped at 10 GiB, scored reward 1.0. The trial ran 1m13s (12:39:20.80Z → 12:40:34.28Z, 73.48 s).
- **Kind:** observed.
- **Evidence:** `evidence/smoke/20261211T123915Z__oracle__macbre__sql-metadata-553/` (`…/macbre__sql-metadata-553__NmAyFRG/result.json`, `verifier/reward.txt`).

### 2026-12-11 15:42: Pi on Flash-Lite stops on a per-minute 429; reward 0
- **What:**
  - Pi 1.8.0 on `google/gemini-3.5-flash-lite` (free tier) sent 17 requests in 45.8 s (first at 12:43:54.80Z, last at 12:44:40.65Z). 9 succeeded and 8 failed.
  - 7 × `503 UNAVAILABLE` ("This model is currently experiencing high demand"), retried by Pi after 2, 4 and 8 s.
  - The 17th request got `429 RESOURCE_EXHAUSTED`: `generate_content_free_tier_requests, limit: 15`, quotaId `GenerateRequestsPerMinutePerProjectPerModel-FreeTier`, "Please retry in 19.23802066s".
  - Pi 1.8.0 treats that 429 as non-retryable: the message contains "Quota exceeded" and "billing", which match its non-retryable patterns. It ended the run.
  - Pi made no edits (all 9 tool calls were reads or read-only bash), and the verifier failed `test_alter_table_indices_key`: reward 0.
  - Harbor `exception_info` was null. Pi exits 0 in json mode even when the last message is an error, because only text mode sets exit code 1.
  - 16 requests were sent in 45.8 s before the 429 and only 9 succeeded, so the failed 503 attempts appear to count toward the 15 RPM limit. This is inferred; Google doesn't say (not found on aistudio.google.com/docs/rate-limits).
- **Consequence:** this led to the pacing design: `plugin/src/pacer.ts` spaces requests to each model at 80% of its policy rpm. It is in progress and uncommitted.
- **Kind:** observed (run); documented (Pi source).
- **Evidence:**
  - `evidence/smoke/20261211T124235Z__pi-1.8.0__macbre__sql-metadata-553/macbre__sql-metadata-553__BCtztPK/`: `agent/pi.txt`, `agent/pi/sessions/2026-12-11T12-43-54-699Z_01a26521-a9ca-73cf-a87d-fc08335a855c.jsonl`, `result.json`, `verifier/report.json`.
  - Pi source, from `npm pack @earendil-works/pi-ai@1.8.0` / `pi-coding-agent@1.8.0`:
    - `pi-ai/dist/utils/retry.js:4-28` (non-retryable patterns, with "quota exceeded" at :17 and "billing" at :18) and `:261-267` (`isRetryableAssistantError`)
    - `pi-coding-agent/dist/modes/print-mode.js:18` (`exitCode = 0`), `:117-138` (exit code 1 only when `mode === "text"`) and `:139` (return)
  - Harbor ran `pi --print --mode json` (`trial.log`).

### 2026-12-11 15:44: Pi records cached tokens on the Flash-Lite free tier, where Google says caching is "Not available"
- **What:**
  - From request 5 (the 4th successful call) on, every call recorded `cacheRead` 18,320–18,358, for 110,032 in total.
  - The values in order were 18,358, 18,350, 18,342, 18,334, 18,328 and 18,320. The value fell by 8 tokens at four steps and by 6 at one. The cause was not found.
  - Google's pricing page lists Flash-Lite's free-tier "Context caching price" as "Not available".
  - Pi sets `cacheRead = usageMetadata.cachedContentTokenCount` and `input = promptTokenCount - cachedContentTokenCount`, so by that mapping Google reported cached tokens. The raw Google response wasn't saved (no `cachedContentTokenCount` or `usageMetadata` anywhere in the run). Whether those tokens were cached, or would be discounted, is **unproven**.
  - Harbor's `n_input_tokens` 149,591 includes them: 39,559 input + 110,032 cacheRead.
- **Kind:** observed (Pi's record); documented (Google page); inference unproven.
- **Evidence:**
  - Session `.jsonl` above.
  - `pi-ai/dist/api/google-generative-ai.js:174-176`.
  - `harbor/agents/installed/pi.py:832`.
  - https://aistudio.google.com/docs/pricing (read 11 Dec 2026).

### 2026-12-11 15:44: First prompt 1,435 tokens, largest 21,702 (the tutors observed ~33K)
- **What:**
  - Prompt size is input + cacheRead + cacheWrite. The first call's prompt was 1,435 tokens and the largest was 21,702.
  - The jump came from one tool result: `git status || find / -name "package.json"` returned 42,695 characters to the model, and the next prompt grew from 1,929 to 19,590 tokens.
  - Correction to an earlier note: the "86K chars" figure was the size of that result in `agent/pi.txt`, which stores the output twice (`content` and `structuredContent`). The text the model saw is the session's `toolResult`, 42,695 characters.
  - **Tokens per character.** Of the prompt's 17,661-token growth, 122 tokens were the previous call's output, which leaves about 17,539 tokens for 42,695 characters: roughly 2.4 characters per token.
    - The plugin's prompt estimate assumes 4 characters per token, so it would have put this result at 10,674 tokens (KNOWN_GAPS.md).
    - This is one tool result in one run; the ratio for other output is not measured.
- **Kind:** observed.
- **Evidence:** the session `.jsonl` above (assistant `usage` per call; `toolResult` at 12:44:05.898Z).

### 2026-12-11 ~16:54: Free model pools checked for Daytona Tier 1 and Pi 1.8.0
- **What:** Reachable from Tier 1 and natively supported by Pi:
  - **Gemini:** free tier.
  - **OpenRouter `:free`:** 20 RPM, and 50 requests/day with fewer than 10 credits bought.
    - The pricing page adds "rising to 1,000 per day once your account has bought at least $10 of credits. Failed attempts count toward that daily cap".
    - The limits page adds "Making additional accounts or API keys will not affect your rate limits, as we govern capacity globally." Both pages were re-read on 11 Dec.
  - **Groq:** free plan, 8K TPM for gpt-oss-120b and qwen3.8-27b, below our 19.6K prompts.
  - **Cerebras:** free trial; gpt-oss-120b has 30K uncached TPM, 5 RPM and a 65K free context. The trial's credit amount ($5 in an earlier note) was not found in the pages saved on 11 Dec.
  - **Hugging Face:** free users get no inference credits.
  - **Not reachable:** NVIDIA, Mistral, Together and GitHub Models. GitHub Models also isn't a Pi provider.
- **Kind:** documented.
- **Evidence:**
  - Gemini: https://aistudio.google.com/docs/rate-limits ("quotas reset at midnight Pacific time"; "applied per project, not per API key").
  - OpenRouter: https://openrouter.ai/docs/api-reference/limits; https://openrouter.ai/pricing.
  - Groq: https://console.groq.com/docs/rate-limits (`freeRows` in the page data).
  - Cerebras: https://inference-docs.cerebras.ai/support/rate-limits; https://inference-docs.cerebras.ai/models/overview.
  - Hugging Face: https://huggingface.co/docs/inference-providers/pricing.
  - Pi providers: pi-ai `dist/env-api-keys.js:84-117`, `dist/providers/*.js`.
  - OpenRouter model list: https://openrouter.ai/api/v1/models, fetched 13:54 UTC. All pages read 11 Dec 2026.

### 2026-12-11: Pool decided: A = gemini-3.5-flash-lite (Google), B = nemotron-3.5-lightning `:free` via OpenRouter (NVIDIA)
- **What:** Config A pins Flash-Lite and config B pins Lightning; Best routes between them. In the policy, Lightning is tier 1 and Flash-Lite tier 2.
- **Reasons:**
  - **Different makers, both reachable at $0, both Pi-native.** They come from two makers (Google, NVIDIA), and both endpoints are reachable from a Daytona Tier 1 sandbox (`generativelanguage.googleapis.com`, `openrouter.ai`) at $0. Both are in Pi 1.8.0's catalog (`google/gemini-3.5-flash-lite`; `openrouter/nvidia/nemotron-3.5-lightning:free`, context 1,000,000).
  - **Price gap passes the 3x rule at any listed provider price.** Flash-Lite is $0.30 / $2.50 per 1M; Lightning's paid variant is $0.025 / $0.10 in OpenRouter's model list. That is 12× on input and 25× on output, and still 4.3× and 12.5× at the dearest listed provider (CoreWeave $0.07 / $0.20).
  - **Usable limits.** Flash-Lite has the most usable free limits of the Gemini models: 15 RPM and 500 RPD, against 5 RPM and 20 RPD for 3.8 Flash and 4-Hydrogen.
  - **"Strongest" is by price only.** Flash-Lite counts as A because it is the dearer model, not because anything was measured.
- **Rejected:**
  - **A Gemini-only pool:** one maker. Flash-Lite with 4-Hydrogen passes the price rule at 5× / 3×, but both are Google's.
  - **3.8 Flash or 4-Hydrogen as A:** 20 requests a day is about one smoke run.
  - **Groq:** 8K TPM free.
  - **Cerebras gpt-oss-120b:** its 30K uncached TPM leaves no room above a 33K prompt, plus 5 RPM and a 65K free context.
  - **Cerebras qwen-3.8-27b:** usable limits (300 RPM, 150K uncached TPM, 64K context), but it runs on trial credits.
  - **liquid/lfm-3-1.7b:** a 1.7B model.
  - **nemotron-3-ultra:** fails the 3x rule against Hydrogen at the dearest listed provider price ($0.75 / $3.30).
  - **Hugging Face:** no free credits.
  - **NVIDIA, Mistral, Together, GitHub Models:** not reachable from Tier 1.
- **Open:**
  - B's tool use under Pi is untested.
  - B is capped at 50 requests/day; OpenRouter doesn't state whether that is per account or per model.
  - `policy/policy.yaml` prices Lightning at 0.0 (the free variant), not at the paid price used for the 3x rule (see KNOWN_GAPS.md).
- **Kind:** decision; prices and limits documented.
- **Evidence:** `notes/model-facts.md` ("Run pool"); `policy/policy.yaml`; the pages listed in the entry above.

### 2026-12-11 18:03: Tutor rule: commit only the plugin and the files around it, and no Pi source
- **What:**
  - Abdulhamid (Lead Tutor) posted in Slack #all-announcement at 18:03:58, in the post that opened the Week 1 Final codebase submission (deadline Saturday 11 PM EAT): "Commit only your plugin and the files around it. Don't copy Pi's source code into your repository."
  - **Check of the repo against Pi's package (21:50).** The method:
    - Pi 1.8.0's two npm tarballs (`@earendil-works/pi-coding-agent`, `@earendil-works/pi-ai`) were downloaded with curl from the npm registry. Both matched the registry's sha512 integrity, and both are MIT-licensed. Nothing was installed or run.
    - Every file under `plugin/` (except `node_modules/` and `package-lock.json`) and the rest of the repo (except `runs/` and `.venv-harbor-ref/`) was compared with them for word runs shared verbatim.
  - **Results** (no files were changed):
    - `plugin/src/pi-coding-agent.d.ts` (8 lines), `plugin/src/pi-types.ts` (58 lines) and `plugin/test/stubs/pi-coding-agent.ts` (13 lines) are hand-written declarations of the few Pi types and exports the plugin uses, with file:line pointers into Pi's `.d.ts` files.
      - No line of them appears in Pi's package, except `errorMessage?: string;`.
      - The longest word run they share with Pi is 8 words. Field names such as `input output cacheRead cacheWrite totalTokens` match because they describe the same objects.
    - `plugin/PI-1.8.0-API.md` (102 lines) is notes with file:line references. It quotes one sentence of Pi's docs verbatim, in quotation marks and with its source, at line 23: `docs/extensions.md:168`, 23 words. The only other shared run longer than 12 words is a list of event reasons (13 words).
    - Across all other plugin files, the longest shared runs are Node import lines, a generic `Record<string, unknown>` type guard and the field list of Pi's usage object, at most 19 words.
    - **`evidence/smoke/…pi-1.8.0…/agent/pi.txt` and the session `.jsonl` contain Pi's built-in system prompt.** It is generated by Pi's `dist/core/system-prompt.js` and was recorded by the run as the `role: system` message: `pi.txt` lines 4, 5 and 19; session line 4; about 5,400 characters each. This is run output, not source code, but it is Pi's text. Decided at 21:55: kept (entry below).
- **Kind:** documented (Slack, re-read 11 Dec); observed (comparison).
- **Evidence:** Slack #all-announcement, 11 Dec 18:03:58; npm registry metadata for both packages at 1.8.0 (`dist.integrity`, `license`).

### 2026-12-11 21:40: Review before the Best switch-test smoke: prices, retries, task ids, latency target
- **What:**
  - **Lightning priced at the paid id's published price.** `policy/policy.yaml` now prices `nvidia/nemotron-3.5-lightning:free` at $0.025 in / $0.10 out, the paid id's price in OpenRouter's API (read 11 Dec 2026). Cached and cache-write tokens are priced at the input price (ASSUMED). This closes the "Open" item in the pool entry above (KNOWN_GAPS.md #6).
  - **Failed attempts count toward OpenRouter's daily cap.** Re-read 11 Dec ~21:35 EAT: https://openrouter.ai/pricing, FAQ "Do you enforce rate limits?": "Failed attempts count toward that daily cap, and a negative balance blocks free models until you add credits." The page does not say whether a 429-rejected request counts.
  - **Daily quota check before every B or Best run.** `scripts/run-config.sh` reads GET https://openrouter.ai/api/v1/key, field `data.free_model_daily_requests` {used, limit, remaining}, and asks before starting when fewer than 30 remain. The key goes in a header and is never printed. Field names: https://openrouter.ai/docs/api/api-reference/api-keys/get-current-key.
  - **Same Pi retry settings for A, B and Best.** Session `retry.maxRetries` 5 (the default is 3) and provider `retry.provider.maxRetries` 2 (the default is 0). The provider retry covers 429s by HTTP status; provider-level retries are not paced (KNOWN_GAPS.md #8).
  - **Task ids longer than Harbor's 32-character trial-name cut.** `nesquena__hermes-webui-330_interface` (36), `pyinfra-dev__pyinfra-1679_interface` (35), `sigma67__ytmusicapi-909_interface` (33). The run script now passes the full id (KNOWN_GAPS.md #24).
  - **Latency target 10 s instead of 60 s.** In the smoke run the median gap from a successful call's start to the next message was at most 0.85 s (n=9, range 0.67–3.19 s). These gaps include tool time, so they are upper bounds. 60 s would never fire; 10 s is about 10x the median and 3x the slowest.
  - **Free-tier caching restated:** cacheRead was 110,032 of 149,591 prompt tokens (73.6%); whether they were discounted is unknown (entry 15:44 above). Wording that predicted a cache hit rate of 0 was dropped. It was in a chat reply only, not in any file.
  - **Switch-test prediction** (KNOWN_GAPS.md #25): from a Flash-Lite start, the scheduled step down after call 2 is refused by `step_down_blocked` (progress_turns_in_a_row 2 < 3), and the step up after call 4 is out of range. From a Lightning start, the step up is applied.
- **Kind:** documented (OpenRouter pages, Pi and Harbor source); observed (smoke-run latency, cache, 429); decision (prices, retries, latency target).
- **Evidence:**
  - `policy/policy.yaml` (comments cite each source)
  - `notes/model-facts.md` ("Run pool")
  - `harbor_agents/routed_pi.py:64-145`
  - `scripts/run-config.sh:117-160`, `:170-177`
  - `plugin/test/switchtest.test.ts`
  - smoke run `runs/smoke-daytona/20261211T124235Z__pi-1.8.0__macbre__sql-metadata-553/macbre__sql-metadata-553__BCtztPK/agent/pi.txt` (line 141: the 429)

### 2026-12-11 21:46: Source excerpts saved; OpenRouter now lists a cached-input price for Lightning
- **What:**
  - Short, dated excerpts of the pages this repo's numbers depend on are in `evidence/sources/`: Gemini pricing (the Flash-Lite row), Gemini rate limits, OpenRouter limits, the OpenRouter pricing FAQ line, Lightning's models-API entries, Daytona network limits, and the whitelist lines at `a31a7cdf14`. Each quotes only the lines used, with its URL and the time it was read.
  - **New:** the models API lists the paid `nvidia/nemotron-3.5-lightning` with `input_cache_read` `0.000000005`, which is $0.005 per 1M.
    - `policy/policy.yaml` prices Lightning's cached input at the input price, $0.025, as an ASSUMED value "no cache prices are published" (KNOWN_GAPS.md #6).
    - Whether the field was in the API at the earlier read (13:54 UTC) is not known.
    - The policy was not changed: it belongs to the other session.
- **Kind:** documented.
- **Evidence:** `evidence/sources/` (all read 11 Dec 18:46 UTC); `evidence/sources/openrouter-models-lightning.md`.

### 2026-12-11 21:51: First Harbor run with the plugin: the Best switch test switches model, then the call on the new model fails
- **What:**
  - **The run.** Config Best on `macbre__sql-metadata-553` in a Daytona sandbox, with the switch-test schedule (`engines.switchtest.yaml`), starting on Lightning. Trial 18:51:54Z → 18:53:30Z (95.6 s).
  - **The plugin loaded** (`plugin_loaded`: plugin 0.2.0, policy version 1, engine `rules`, `switch_test: true`, routing on), with no `load_error` line. This is the first evidence that the plugin loads in a Harbor run (Requirement 9).
  - **Pi's retry settings were applied:** `pi_retry` found the settings file, with `max_retries` 5 and `provider_max_retries` 2.
  - **Calls 0–2:** `openrouter/nvidia/nemotron-3.5-lightning:free` answered all three from the sandbox (stop reason `toolUse`). The pacer waited 2.5 s before call 1 and 2.9 s before call 2 (target 16 RPM).
  - **Call 3:** the decision chose `google/gemini-3.5-flash-lite`, with `applied.set_model: "ok"`.
    - That call failed: `provider_error`, `http_status` 400, message beginning "Function call is missing a thought_signature in functionCall parts".
    - Pi stopped (`task_end`: `pi_status` error, 3 calls).
    - Harbor `exception_info` null; reward 0.
  - **Prediction:** DESIGN.md §6 predicted the switch on the `call_index` 4 line. The trace has it at `call_index` 3.
  - **Cause of the failed call:** under diagnosis by the other session. It is not stated here.
  - **OpenRouter quota:** 50 free requests were left before the run, as the run script's quota check showed the author. This is **not independently verifiable**: no file in the run folder records it.
  - **Copy:** the run was copied to `evidence/smoke/` after a key scan. The key patterns had no matches; the config's two key fields are `${…}` templates; `diff -r` shows the copy identical.
- **Kind:** observed; not independently verifiable (quota count).
- **Evidence:**
  - `evidence/smoke/20261211T185149Z__Best-switchtest-lightning__macbre__sql-metadata-553/macbre__sql-metadata-553__KqNeYuw/agent/router/trace.jsonl`: line 1 (`plugin_loaded`), 2, 4 and 6 (calls 0–2), 7 (`provider_error`), 8 (decision for call 3), 9 (`task_end`)
  - `evidence/smoke/20261211T185149Z__Best-switchtest-lightning__macbre__sql-metadata-553/macbre__sql-metadata-553__KqNeYuw/agent/pi/sessions/2026-12-11T18-53-00-992Z_01a26673-96c0-71b5-bc15-42ae60ccb28b.jsonl`
  - `evidence/smoke/20261211T185149Z__Best-switchtest-lightning__macbre__sql-metadata-553/macbre__sql-metadata-553__KqNeYuw/result.json`; `evidence/smoke/20261211T185149Z__Best-switchtest-lightning__macbre__sql-metadata-553/macbre__sql-metadata-553__KqNeYuw/verifier/reward.txt`

### 2026-12-11 21:55: Decision: run logs keep Pi's system prompt; no Pi source in the repo
- **What:**
  - The smoke logs in `evidence/smoke/` stay byte for byte, Pi's system prompt included.
  - The final requires committing Harbor's run output for A, B and Best (`runs/`), which will contain the prompt too.
  - README.md says so: the run logs contain Pi's built-in system prompt as Pi printed it at runtime. No Pi source code is copied: `plugin/` holds only our code and hand-written type declarations that cite Pi file:line (check: entry 18:03 above).
- **Kind:** decision.
- **Evidence:** README.md ("Documents"); entry 18:03 above.

### 2026-12-11 22:15: Call 3 diagnosed; gemini_signature_lock; policy version 3 frozen; switch test reversed
- **What:**
  - **Diagnosis of the 21:51 switch-test smoke, call 3:**
    - One attempt to `google/gemini-3.5-flash-lite`, HTTP 400 INVALID_ARGUMENT: "Function call is missing a thought_signature in functionCall parts … function call `default_api:bash`, position 2".
    - Pi made no retry. The provider retry covers 408, 409, 429 and 5xx; the session retry patterns don't match this message. Pi then ended (`agent_end`).
    - Not transient. Not a missing key: the request reached Google and failed content validation (a missing key fails in Pi before any request, `google-generative-ai.js:37-38`).
    - Cause: Gemini 3+ requires thought signatures on the current turn's function calls. Lightning's three tool calls (`call-<uuid>` ids, which pass Pi's id normalisation) carried none. Pi 1.8.0 adds none for another model's calls: no placeholder value or setting in any Pi package (KNOWN_GAPS.md #27).
    - The switch came at call 3, not 4: the rules engine's own `turns_without_progress` 3 fired first.
  - **Decision (user):** no request rewriting. Policy version 3 adds `requires_thought_signatures` per model and the `gemini_signature_lock` rule: no step up to such a model once the session holds another model's tool calls. The trace names the rule when it blocks. Version 3 is frozen for every held-out run. Plugin 0.3.0.
  - **Policy version 2** (same evening, before this): Lightning cached input $0.005, published (entry 21:46).
  - **Switch test reversed:** start on Flash-Lite; the engine advises "down" at every decision. The only rule that can apply it with the policy unchanged is `step_down` (3 progress turns in a row, no failures). `latency_over_target` and `cost_ceiling` depend on the run. After the switch, "up" (refused by the lock), then the session ends after 2 Lightning calls.
  - **Also found:** Pi starts in `/root`, while the task's repository is `/testbed` (KNOWN_GAPS.md #28).
  - **New script:** `scripts/run-all.sh <config> <task>...` (caffeinate, sources `~/.config/trp2/keys.env`, stops the loop on run-config exit 75 = OpenRouter quota below 30 or unreadable, one log per invocation under `runs/<config>/`).
- **Kind:** observed (run files); documented (Google page, Pi source); decision.
- **Evidence:**
  - `evidence/smoke/20261211T185149Z__Best-switchtest-lightning__macbre__sql-metadata-553/macbre__sql-metadata-553__KqNeYuw/agent/router/trace.jsonl` lines 6-9
  - `evidence/smoke/20261211T185149Z__Best-switchtest-lightning__macbre__sql-metadata-553/macbre__sql-metadata-553__KqNeYuw/agent/pi.txt` (no `auto_retry_start`)
  - `evidence/smoke/20261211T185149Z__Best-switchtest-lightning__macbre__sql-metadata-553/macbre__sql-metadata-553__KqNeYuw/agent/pi/sessions/*.jsonl` (tool calls without signature, cwd)
  - `pi-ai/dist/api/google-shared.js:159-162`, `:231-233`, `:271-281`
  - `pi-ai/dist/utils/provider-retry.js:10-23`
  - `pi-ai/dist/utils/retry.js:29-50`, `:261-267`
  - https://aistudio.google.com/docs/thought-signatures.md?generate-content=true (read 11 Dec 2026)
  - `policy/policy.yaml` (version 3)
  - `plugin/src/decide.ts:250-269`
  - `plugin/test/switchtest.test.ts`

### 2026-12-11 22:13: Policy version 3 committed and frozen; POLICY.md drafted
- **What:**
  - The other session committed `d9eb2ed` ("Run wiring, pacing, policy v3 with gemini_signature_lock (159 tests)").
  - `policy/policy.yaml` is now **version 3**, frozen: it is used unchanged for every held-out run of A, B and Best.
  - The policy's version history:
    - 1: used only in the 21:51 switch-test smoke
    - 2: Lightning's cached input went from $0.025 (assumed) to $0.005 (published)
    - 3: `requires_thought_signatures` per model, enforced by the `gemini_signature_lock` rule in `decide.ts`
  - The policy's own comment cites the 21:51 smoke's HTTP 400 as the observation behind version 3 (`policy/policy.yaml:67-73`).
  - POLICY.md was written from version 3: each rule in plain words, with the code that implements it (file:line at `d9eb2ed`) and its tests.
- **Kind:** observed (git); documented (policy file, source).
- **Evidence:** `git show d9eb2ed`; `policy/policy.yaml:15-19`, `:24`; POLICY.md.


### 2026-12-11 22:25: Cause of the 21:51 failure confirmed; PREDICTIONS row C counted as happened; version 4 gap
- **What:**
  - The other session confirmed the cause from Pi's source. Pi 1.8.0 sends another model's tool calls to Gemini as plain `functionCall` parts with no thought signature (`pi-ai/dist/api/google-shared.js:159-162`, `:271-281`). `pi-ai/dist/api/transform-messages.js:85-119` drops other models' signatures. Pi has no placeholder or setting for this. Gemini 3+ answers HTTP 400.
  - The 400 text is in the smoke trace, and Google's "Thought signatures" page documents the requirement.
  - The Pi lines were rechecked against the Pi 1.8.0 npm tarball. A search of Pi's `.js` files for a signature-skip setting found none.
  - Decision (author): PREDICTIONS.md row C happened (outcome 1). The plugin loaded cleanly and failed on a real routing call in a Best tuning run. This was found from the run, not from a load check, and caught by the design commitment for row C (a real routing call before full runs), before any held-out run.
  - New gap for policy version 4 (coming from the other session): after another model's tool call, no step back up to Flash-Lite. A payments/auth floor touched after that ends the session with `floor_unmet_abort` (fail closed). Version 4 also starts Pi in `/testbed` for all configs.
- **Kind:** observed (trace); documented (Pi source, Google page); decision (author).
- **Evidence:** `evidence/smoke/20261211T185149Z__Best-switchtest-lightning__macbre__sql-metadata-553/macbre__sql-metadata-553__KqNeYuw/agent/router/trace.jsonl` line 7; `…/agent/pi.txt` lines 32-35; https://aistudio.google.com/docs/thought-signatures.md?generate-content=true; FAILURES.md "Plugin runs"; KNOWN_GAPS.md #26, #29.

### 2026-12-11 22:35: Policy version 4 committed and frozen; failing closed below a floor; Pi starts in /testbed; one command for tonight
- **What:**
  - Commit `dcd61b1` (pushed), plugin 0.4.0, 161 tests, tsc clean. `policy/policy.yaml` is now **version 4**: the same values as 3, frozen for every held-out run of A, B and Best.
  - Failing closed: if `gemini_signature_lock` leaves a decision below its floor, the router writes the decision and a `floor_unmet_abort` line, then ends the session before the call. The line names the floor tier, globs, matching paths and the lock. The session ends with `ctx.abort()`, the same way the switch test ends (KNOWN_GAPS.md #29).
  - Working directory (decision: author): the agent class starts Pi in `/testbed` when it exists, for all three configs; `plugin_loaded` records the cwd (KNOWN_GAPS.md #28). Harbor check: the Pi adapter passes no cwd. Daytona uses the task's `workdir`, else the sandbox default, and doesn't read the image's `WORKDIR`. `macbre__sql-metadata-553` sets no `workdir`, so the adapter ignores none.
  - Found while making the change: with Pi in `/root`, the payments/auth floors could never match, because the task's paths stayed absolute (KNOWN_GAPS.md #28).
  - `scripts/run-night.sh`: the switch test, then `run-all.sh B`, then `run-all.sh A` on the five held-out tasks (HELDOUT.md order), unattended, under `caffeinate -i`. It writes one log per stage to `runs/night__<stamp>/`. It was tested offline with a stub `run-config.sh`: order, B stopping on exit 75 then A starting, a failed A task not stopping the loop, and no key value in any log.
- **Kind:** decision (author); documented (Harbor and Pi source); observed (tests, offline script test).
- **Evidence:** `git show dcd61b1`; `plugin/src/router.ts:301-319`; `harbor_agents/routed_pi.py:166-194`; `plugin/src/glob.ts:53-64`; `harbor/agents/installed/pi.py:557-583`; `harbor/environments/daytona/environment.py:2337`; `harbor/models/task/config.py:479-483`; `plugin/test/switchtest.test.ts:219`, `:247`.

### 2026-12-11 22:34: Policy version 4 committed and frozen; POLICY.md moved to version 4
- **What:**
  - The other session committed `dcd61b1` (22:32 EAT, "Policy v4 (frozen): fail closed below a floor, Pi starts in /testbed, run-night (161 tests)"). Plugin 0.4.0.
  - `policy/policy.yaml` version 4 has the same values as version 3. The number was raised because the plugin now fails closed: when `gemini_signature_lock` leaves a decision below a floor, it writes `floor_unmet_abort` and ends the session before the call. Version 4 is frozen for every held-out run of A, B and Best.
  - `harbor_agents/routed_pi.py` now starts Pi in `/testbed` for all three configs.
  - POLICY.md now describes version 4. Every file:line was rechecked at `dcd61b1`. `policy.yaml` lines after 19 moved by 2, and the `router.ts` and `switchtest.test.ts` lines moved too. Rule 3 and rule 6 now say a task ends instead of running below a floor. The `/testbed` start and the version 4 history entry were added. The README row now says version 4.
  - KNOWN_GAPS #28 and #29 had already been updated by the other session for `dcd61b1`.
- **Kind:** observed (git); documented (policy file, source).
- **Evidence:** `git show dcd61b1`; `policy/policy.yaml:15-21`, `:26`; `plugin/src/router.ts:301-318`; `harbor_agents/routed_pi.py:76-78`, `:178-190`; POLICY.md.

### 2026-12-11 22:43: Floors could never fire with Pi in /root (found by the other session); fixed by /testbed
- **What:**
  - The other session found that with Pi started in `/root`, the payments/auth floors could never match. The plugin keeps paths outside Pi's working folder absolute, so relative globs never match them (`plugin/src/glob.ts:53-64`). The task code is in `/testbed`, outside `/root`.
  - Fixed by starting Pi in `/testbed` for all configs (`dcd61b1`), before any held-out run.
  - Decision (author): recorded in FAILURES.md as a plugin bug found before the held-out runs, with no PREDICTIONS row.
  - Second backup committed and pushed: `fe6eae4` (POLICY.md, README.md, notes/LOG.md, KNOWN_GAPS.md, DESIGN.md), after a clean key scan.
  - Coming next: policy version 5, a quota guard. Tonight's night run drops B's threshold to 10. POLICY.md needs one more update once it is committed. The stale `router.ts` line references in DESIGN.md and KNOWN_GAPS will be fixed in the final verification pass.
- **Kind:** documented (source); decision (author).
- **Evidence:** `plugin/src/glob.ts:53-64`; `harbor_agents/routed_pi.py:76-78`, `:178-190`; KNOWN_GAPS.md #28; FAILURES.md "Plugin bugs found before the held-out runs".

### 2026-12-11 22:57: Policy version 5 (frozen): quota guard; run-night takes B's stop threshold as an argument
- **What:**
  - Plugin 0.5.0, `policy/policy.yaml` **version 5**, frozen for every held-out run of A, B and Best. The other values are unchanged from version 4. Commit "Policy v5: quota guard; run-night B threshold argument"; 183 tests, tsc clean.
  - New per-model key `daily_quota: {group, limit}`: Lightning `{openrouter_free, 50}` (`evidence/sources/openrouter-limits.md`), Flash-Lite `null`. New top-level key `quota_guard_min_remaining: 25`. The reason in the policy comment is inference from Pi source: one call can spend 18 requests when every try fails (6 attempts x 3 HTTP requests). 25 covers one such call plus 7 more.
  - New rule `quota_guard` (decide.ts step 5c): no step down into a model whose group has fewer than 25 requests left today. It also refuses forced step downs (latency, cost ceiling) and never blocks a step up. When it blocks, the decision line's `rule` and `rules_fired` name it, with the group, the count and the minimum.
  - Count: `scripts/run-config.sh` passes the OpenRouter count it already reads as `--ae ROUTER_QUOTA_REMAINING={"openrouter_free":<n>}` (numbers only). The plugin counts one request per attempt plus one per provider-level retry, failed attempts included (`plugin/src/quota.ts`). Missing or unreadable with routing on: treated as 0 (fail closed), logged on stderr and in the new `quota` trace line. That line is written at load and at session end.
  - `scripts/run-night.sh [B_MIN_FREE_REQUESTS]`: B's stop threshold is now an argument (default 30). It reaches `run-config.sh` as `RUN_MIN_FREE_REQUESTS` through `run-all.sh`. The switch test (stage 1) keeps 30, as before. It only spends Lightning requests after its step down, so starting with 30 or more keeps the guard (25) from refusing the step down the test exists to show. Tonight: 10, because tonight's OpenRouter quota resets at 03:00 EAT anyway.
  - Line references at `dcd61b1` that this commit moves (for the final verification pass): `plugin/src/router.ts` floor check 301-319 is now 334-351; `plugin/src/decide.ts` lock 250-270 is now 259-279; `plugin/src/trace.ts:177`, `:429` are now `:178`, `:461`; `plugin/test/switchtest.test.ts:219`, `:247` are now `:222`, `:250`.
- **Kind:** decision (author: the guard, its keys, threshold argument); documented (Pi and Harbor source); inference (the 25 reason); observed (tests, offline argument checks; no run yet).
- **Evidence:** `policy/policy.yaml:60-62`, `:90`, `:127-135`; `plugin/src/decide.ts:281-306`; `plugin/src/quota.ts`; `plugin/src/router.ts:249-270`, `:480-491`; `plugin/src/trace.ts:225`, `:452`; `scripts/run-config.sh:44-47`, `:158`, `:197-201`; `scripts/run-night.sh:26`, `:108-109`; Pi 1.8.0 pi-ai `dist/utils/provider-retry.js:77-99`, `dist/api/openai-completions.js:127-142`, pi-coding-agent `dist/core/agent-session.js:3233-3242`; Harbor `cli/utils.py:210-232`, `environments/daytona/environment.py:2102`; `plugin/test/quota.test.ts`; KNOWN_GAPS.md #7, #30.

### 2026-12-11 23:00: Policy version 5 committed and frozen (quota guard); POLICY.md moved to version 5
- **What:**
  - The other session committed `e839c03` (22:58 EAT, "Policy v5: quota guard; run-night B threshold argument"). Plugin 0.5.0.
  - Version 5 adds `daily_quota` per model (Lightning: group `openrouter_free`, limit 50; Flash-Lite: none) and `quota_guard_min_remaining: 25`. The new rule `quota_guard` refuses a step down into a model whose group has fewer than 25 requests left today. A missing count counts as 0 (fail closed). The other values are as in version 4. Version 5 is frozen for every held-out run of A, B and Best.
  - `scripts/run-config.sh` passes OpenRouter's count to the plugin as `ROUTER_QUOTA_REMAINING`. `scripts/run-night.sh` takes B's stop threshold as an argument (default 30, `run-night.sh:26`). The author says tonight's run uses 10 for B (chat; not in a file).
  - POLICY.md now describes version 5. Every file:line was remapped from `dcd61b1` to `e839c03` by matching unchanged lines, and the four that changed were rewritten by hand. The new rule is 7 (quota guard), and "Don't switch without a good reason" is now 8. "Daily caps" and the version history were updated. The README row now says version 5.
- **Kind:** observed (git); documented (policy file, source); author statement (threshold 10).
- **Evidence:** `git show e839c03`; `policy/policy.yaml:18-26`, `:31`, `:60-62`, `:127-135`; `plugin/src/decide.ts:281-306`; `plugin/src/quota.ts`; POLICY.md.
