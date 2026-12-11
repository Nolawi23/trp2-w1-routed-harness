> **Working note** (11 Dec 2026). How each item in `notes/LOG-backfill.md` was checked, and where it was merged. `LOG-backfill.md` itself is unchanged and stays the record of where each item came from.

# Backfill check

**Results:**
- **verified:** the evidence path says what the item says.
- **corrected:** the evidence differs; the docs carry the corrected version.
- **not independently verifiable:** chat-only or screenshot evidence. `evidence/screenshots/` doesn't exist, so every doc that uses the fact says so.
- **held:** the target document didn't exist at first.
  - Placed on 11 Dec, as the author decided:
    - OWN → CLAIMS.md, "Findings nobody asked about"
    - CLAIMS → CLAIMS.md
    - MEMO → MEMO.md (skeleton)
    - RESULTS / RESULTS method → the header `eval/results.py` prints (`ATTEMPT_RULE`, `METHOD`)
    - interview prep → not in the repo
  - Still held: policy → POLICY.md, which waits until the other session commits `policy/policy.yaml`.
  - Where the Targets columns below still say "held", read it this way.
- Web pages cited here are excerpted, dated, in `evidence/sources/`.

Slack items were re-read on 11 Dec with Slack search; Slack shows times in MSK, which is UTC+3 like EAT.

| # | Result | Merged into | What was checked / changed |
|---|---|---|---|
| 1 | verified | LOG, README | `git log adf667f`: 2026-12-07 19:30 EAT. GitHub API `created_at` 2026-12-07T15:45:43Z (18:45 EAT). "(private)": `notes/HANDOFF.md:15`. Pi published 2026-12-03: `notes/harbor-findings.md:4`. |
| 2 | corrected | LOG | 482 MB is the size given in `notes/HANDOFF.md:17`. `du -sh .venv-harbor-ref` on 11 Dec: `532M`, after the Daytona SDK install. Since 11 Dec, Harbor on the Mac also orchestrates the Daytona runs. |
| 3 | verified | README, DESIGN | `harbor/agents/installed/pi.py:263-282`; `notes/HANDOFF.md:31`. |
| 4 | verified | README, KNOWN_GAPS #17; OWN held | `cli/jobs.py:669-678`: the option, `hidden=True`. `:1728-1730`: where it is applied; the earlier note's line numbers are right. `agent_auth_resolution.py:312`; Pi `model-resolver.js:322-330`; `utils/env.py:162`. |
| 5 | verified | held (OWN) | `agent_auth_resolution.py:324-341`. |
| 6 | verified | LOG | Commit `38d61b5` (8 Dec 16:07); the three files in `notes/registry-metadata/`; `notes/HANDOFF.md:36`. |
| 7 | verified | LOG | `notes/smoke-candidates.md:13-15`, first committed in `adf667f`. |
| 8 | verified; date split | LOG | Move on 8 Dec: `notes/HANDOFF.md:14`. The build fix `a87b5e8` is 9 Dec 11:07, not 8 Dec. |
| 9 | verified (note only) | LOG, KNOWN_GAPS #2 (already there) | `notes/model-facts.md:61`. The run files are lost with the Codespace. |
| 10 | partly not independently verifiable | LOG, FAILURES, KNOWN_GAPS #4; OWN held | The 404 text is in `notes/model-facts.md:58`. "Runtime 46 s" is in no file. The 11 Dec run took 45.8 s, which `policy/policy.yaml:41` calls "46 s", so the two may have been mixed up. |
| 11 | verified | DESIGN (Pool); OWN held | `notes/harbor-findings.md:53`; `notes/HANDOFF.md:28`; `notes/model-facts.md:3`, `:21`. |
| 12 | verified | DESIGN §3 | `pi-ai/dist/types.d.ts:303-337`, which also has an optional `reasoning`. |
| 13 | partly not independently verifiable | KNOWN_GAPS #8, DESIGN §2 | The limit values are in `notes/model-facts.md:44-46`, from an AI Studio screenshot, so they are not independently verifiable. The 15 RPM is observed in the 11 Dec 429 body (`limit: 15`). "Not guaranteed", midnight Pacific and per project are documented (`model-facts.md:37`; Google rate-limits page). The project id is not copied into the drafts. |
| 14 | verified | DESIGN §3, KNOWN_GAPS #13; policy held | `notes/model-facts.md:16-18`, `:30-31`. `policy/policy.yaml:35-38` already carries the Flash-Lite prices; the parallel session owns it, and it was not edited. |
| 15 | partly verified | DESIGN (Pool) | Mistral: `notes/model-facts.md:50`, quoting third parties. OpenCode: Slack #all-resources, Abdulhamid, 8 Dec 13:15, "Free-tier chat models require OpenCode and return HTTP 403 from Pi". "Funded Console workspace" is in the tutors' guide only, which isn't in the repo: not independently verifiable. Cerebras 8K: `model-facts.md:51`, superseded. |
| 16 | verified | LOG | `5b6c4fe` (9 Dec 22:45); `interim/ADMISSION.md`. |
| 17 | verified | FAILURES (header), DESIGN §1, §2, §3, §6, KNOWN_GAPS #9, #14; CLAIMS held | `a440b49` (9 Dec 17:33), `19c0394` (18:25); probabilities at `PREDICTIONS.md:7-11`. The receipt check against a raw response (row B) and the routing smoke run (row C) are not done yet, and the drafts say so. |
| 18 | partly not independently verifiable | LOG | Public now: an unauthenticated GitHub API call on 11 Dec returned `"private": false`, `"visibility": "public"`. The 9 Dec date of the change is not independently verifiable. |
| 19 | not independently verifiable | LOG; interview prep: not in the repo | 88/100 is the author's grade (tenx page, seen in chat). The 37/100 in an earlier note was another trainee's grade from Slack (author, 11 Dec). |
| 20 | verified (Slack) | DESIGN (Pool), README, KNOWN_GAPS #6, #22 | (a) Maedot, #all-general, 9 Dec 20:41, in reply to a trainee's question. (b) Maedot, #all-week-1, 11 Dec: "Yes ofcourse", replying to Bahailu's 08:12 question. (c) Abdulhamid, #all-announcement, 10 Dec 19:26; said about the Delivery challenge's calculation sheets. |
| 21 | verified (Slack, registry) | LOG | Post at 14:33:30 MSK. The "5, not 20" reply is from Yonatan Fasika (Tutor), quoted in full. `HELDOUT.md`; `all_task_meta.json`: all five medium, category debugging, 1 CPU, 8192 MB, 16384 MB storage, 3000 s. |
| 22 | not independently verifiable | LOG | Billing screenshots, chat only. |
| 23 | partly verified | LOG, KNOWN_GAPS #2 | Actions run 48777753556 and its annotation verified with `gh api`. Codespace and ticket: not independently verifiable. Education benefits: labelled as an inference. |
| 24 | not independently verifiable (account figures) | LOG, README, KNOWN_GAPS #1, #18 | Dashboard screenshots. `scripts/smoke-daytona.sh` exists but is untracked. |
| 25 | verified; lines narrowed | KNOWN_GAPS #1, README | `cli/jobs.py:971-974` is the option and `:1869-1870` applies it; the item said 962-980. |
| 26 | verified | LOG, DESIGN (Pool), KNOWN_GAPS #19 | `whitelist.yaml` at `a31a7cdf14`: npm 11-13, GitHub 36-39, PyPI 64-66, Gemini 135, Cerebras 140, Groq 141, OpenRouter 143, Hugging Face 183-185, Docker Hub 193-197. No entry for nvidia, mistral, together or GitHub Models. |
| 27 | verified | KNOWN_GAPS #20 | `environments/daytona/environment.py:2102`. |
| 28 | verified | KNOWN_GAPS #21 | `environment.py:157-158`; deleted even with `delete=False` (`:829-835`); `delete` defaults to true (`models/trial/config.py:223`). |
| 29 | partly not independently verifiable | LOG, FAILURES | Both failures are in `runs/smoke-daytona/…123120Z…` and `…123325Z…` `result.json`, which are local only. The oracle took 73.48 s. The cause ("wrong key value pasted") is not independently verifiable. |
| 30 | corrected | LOG, FAILURES, DESIGN §2 (already there); OWN held | `retry.js:4-28`, not `:4-18`. Duration 45.8 s. |
| 31 | corrected | LOG, DESIGN §2, KNOWN_GAPS #23; CLAIMS held | 86,001 characters was the size in `pi.txt`, which stores the output twice; the model saw 42,695. New: about 2.4 characters per token for that result, against the estimator's 4. |
| 32 | corrected | LOG, KNOWN_GAPS #14; OWN, CLAIMS held | "Call 5" is request 5, the 4th successful call. The drop is 8 tokens at four steps and 6 at one, not exactly 8 per call. |
| 33 | verified | DESIGN §3; RESULTS method held | `google-generative-ai.js:174-176` (the usage block runs to `:179`); `harbor/agents/installed/pi.py:832`. |
| 34 | verified, one figure not found | LOG | OpenRouter limits page: "Making additional accounts or API keys will not affect your rate limits". "Failed attempts count toward that daily cap" is on openrouter.ai/pricing, not on the limits page. Cerebras "$5 credits" was not found in the pages saved on 11 Dec. |
| 35 | corrected | DESIGN (Pool), KNOWN_GAPS #5 and #6 (already there); MEMO held | "The only pair where A has a daily budget for all 5 tasks" is overstated: Cerebras qwen-3.8-27b had usable limits but runs on trial credits. |
| 36 | verified (uncommitted code) | DESIGN (intro, §2), KNOWN_GAPS #9 | `plugin/src/router.ts:11`, `:161-162`, `:233`; `pacer.ts`; `pacer.test.ts:65`. |
| 37 | verified | held (RESULTS, CLAIMS) | `eval/results.py` (`ATTEMPT_RULE`, untracked) prints the rule at the top of RESULTS.md. |
| 38 | corrected | DESIGN §1, §3, README; CLAIMS held | Pi wiring is committed in `0cf289f` (11 Dec 18:01); the item says not yet. Price-inversion check: `policy.ts:158-173`, already in `d215e3d`. 60K example: `estimator.test.ts:136-139`. Test counts come from the commit messages; the tests were not run here. |
| 39 | corrected (refined) | DESIGN (intro, §6), KNOWN_GAPS #4, #11, #12 | Harbor raises on a Pi exit 1: `pi.py:577-580`, `installed/base.py:1084-1093`, `:1006-1011`. SIGTERM: `print-mode.js:35-49` disposes the runtime, so `session_shutdown` runs and the receipt is written. Only SIGKILL or a second signal loses it. |
| 40 | verified | DESIGN (intro), README | `pi.py:558-582`; `agents/options.py:53`; `factory.py:25-28`, `:141-155`; `installed/base.py:1173-1180`, `:901-903`; `trial/trial.py:818-824`. |
| 41 | not independently verifiable | DESIGN §4, KNOWN_GAPS #10 | The slide isn't in the repo. |
