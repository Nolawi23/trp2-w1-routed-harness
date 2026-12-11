# trp2-w1-routed-harness

10 Academy TRP2 Week 1, **"The Routed Harness"**: a routing plugin for the Pi coding agent (1.8.0) that picks the model for each LLM call, evaluated on five held-out SWE-rebench tasks through Harbor 0.28.0.

**Versions:** Pi 1.8.0 and Harbor 0.28.0, both pinned. Harbor installs the pinned Pi only with `--ak version=1.8.0`; without it Harbor installs `@latest` (`harbor/agents/installed/pi.py:263-282`).

**Where runs happen:** Daytona cloud sandboxes.
- Harbor runs on a Mac and only orchestrates (`--env daytona`). Docker, Pi and the verifier run in the sandbox.
- The Daytona account is Tier 1, on $100 of free credit. That comes from the dashboard and is **not independently verifiable**.
- Sandbox storage is capped at 10 GiB (`--override-storage-mb 10240`), below the tasks' 16 GiB request (KNOWN_GAPS.md #1).
- Trials run one at a time (KNOWN_GAPS.md #18).
- The earlier GitHub Codespace setup is no longer used: the account was locked for billing on 11 Dec 2026 (notes/LOG.md).

**Pool:** Gemini 3.5 Flash-Lite (Google) and Nemotron 3.5 Lightning `:free` via OpenRouter (NVIDIA), both on free tiers. Configs: **A** = Flash-Lite pinned, **B** = Lightning pinned, **Best** = routing between them. Prices and limits are in notes/model-facts.md.

**Working directory:** Pi starts in the task's repository, `/testbed`, in all three configs (A, B, Best). The agent class sets this, and it was applied before any held-out run (`harbor_agents/routed_pi.py:166-194`, commit `dcd61b1`; KNOWN_GAPS.md #28).

## Install

TODO: written once the Harbor agent class (`harbor_agents/`) and the run script exist and are tested.

How the plugin gets into Pi: Harbor's `--ak` can't add Pi's `-e` flag. A custom agent class (`--agent module:Class`) therefore uploads `plugin/` and `policy/` and adds `--extension` (DESIGN.md, "How it loads").

**Plugin status:**
- Core committed in `d215e3d` (105 tests) and Pi wiring in `0cf289f` (134 tests). Both counts are from the commit messages.
- Pacing, the agent class and the run scripts are in `d9eb2ed`. Policy version 4, failing closed below a floor, and `/testbed` are in `dcd61b1` (161 tests).

## Run

TODO: as above. Smoke test (plain Pi, no plugin): `scripts/smoke-daytona.sh oracle <task_id>` / `scripts/smoke-daytona.sh pi <task_id>`.

Two flags every Gemini run needs (KNOWN_GAPS.md #17):
- `--sm`: Harbor otherwise renames the provider `google` to `gemini`, which Pi 1.8.0 doesn't have.
- `--ae 'GEMINI_API_KEY=${GEMINI_API_KEY}'`, in single quotes, so that Harbor expands the variable itself.

## Results

`python3 eval/results.py -o RESULTS.md` builds RESULTS.md from the run folders and HELDOUT.md (standard library only).

## Documents

Every fact in these documents names its evidence: a file in this repo where one exists, otherwise a web page or a Slack post. The tutors note that the grader can't open links inside documents (Slack #all-announcement, 10 Dec), so the page lines our numbers depend on are excerpted, dated, in [evidence/sources/](evidence/sources/) (KNOWN_GAPS.md #22).

Run logs under runs/ and evidence/ contain Pi's built-in system prompt as Pi printed it at runtime; no Pi source code is copied into this repository (plugin/ holds only our code and hand-written type declarations citing Pi file:line).

| File | What |
|---|---|
| [HELDOUT.md](HELDOUT.md) | The five held-out tasks, as posted |
| [PREDICTIONS.md](PREDICTIONS.md) | Failure predictions with probabilities |
| [DESIGN.md](DESIGN.md) | DRAFT: how the plugin loads, pool, engines, routing levels, switch-cost model, compaction, model-change timing |
| [FAILURES.md](FAILURES.md) | DRAFT: every failure seen, matched to PREDICTIONS.md |
| [KNOWN_GAPS.md](KNOWN_GAPS.md) | DRAFT: what is missing, assumed or unproven |
| [POLICY.md](POLICY.md) | DRAFT: the routing policy (version 4, frozen) in plain words, each rule with its code |
| [CLAIMS.md](CLAIMS.md) | DRAFT: every claim with its evidence and confidence, plus findings nobody asked about |
| [MEMO.md](MEMO.md) | DRAFT skeleton: the recommendation, after the results |
| [notes/LOG.md](notes/LOG.md) | Dated event log with evidence paths |
| [notes/LOG-backfill.md](notes/LOG-backfill.md) | Where each 7–11 Dec log item came from (the author's earlier chats) |
| [notes/LOG-backfill-check.md](notes/LOG-backfill-check.md) | How each backfill item was checked, and where it was merged |
| [notes/model-facts.md](notes/model-facts.md) | Prices, limits and model ids, with sources |
| [notes/harbor-findings.md](notes/harbor-findings.md) | Harbor's Pi adapter and flags, with source references |
| [evidence/smoke/](evidence/smoke/) | The Daytona smoke runs (oracle, plain Pi, Best switch test), copied byte for byte from runs/ |
| [evidence/sources/](evidence/sources/) | Dated excerpts of the provider pages our prices and limits come from |
