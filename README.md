# trp2-w1-routed-harness

10 Academy TRP2 Week 1, **"The Routed Harness"**: a routing plugin for the Pi coding agent, evaluated on SWE-rebench through Harbor. *The plugin isn't built yet. This repo is the harness and the smoke test.*

All Docker, Harbor, and Pi runs happen in a **GitHub Codespace** (x86_64 Linux). Nothing here runs on the local Mac.

## Pinned versions

| Component | Version | Where pinned |
|---|---|---|
| Harbor | `0.28.0` | `scripts/setup.sh` (`uv tool install harbor==0.28.0`) |
| Pi (`@earendil-works/pi-coding-agent`) | `1.8.0` | `scripts/smoke.sh` (`--ak version=1.8.0` → `npm install -g …@1.8.0` in the task container) |
| uv | `0.13.13` | `scripts/setup.sh` |
| Python | 3.12 | `.devcontainer/devcontainer.json` base image |
| Default model | `google/gemini-3.5-flash-lite` | `scripts/smoke.sh` |

## Setup (Codespace)

1. Add a Codespaces secret `GEMINI_API_KEY` (GitHub → Settings → Codespaces → Secrets) and give this repo access to it.
2. Create a codespace on this repo (4 cores / 16 GB). `postCreateCommand` runs `scripts/setup.sh`, which installs uv and Harbor, prints versions, and checks `docker info`. It's safe to re-run:
   ```bash
   bash scripts/setup.sh
   ```

## Smoke test

```bash
scripts/smoke.sh <task_id> [model]
scripts/smoke.sh macbre__sql-metadata-553
```
This runs the **oracle** agent, then the **pi** agent (Pi 1.8.0), on one task of `swe-rebench/swe-rebench-leaderboard` with concurrency 1. Output goes to `runs/smoke/<timestamp>__<agent>__<task>/`. Candidate tasks are listed in [notes/smoke-candidates.md](notes/smoke-candidates.md).

The default is `google/gemini-3.5-flash-lite`: in the first Codespace smoke run (2026-12-09) the oracle scored 1.0, but Google answered 404 for `gemini-2.5-flash-lite` ("no longer available to new users"), and Harbor still reported 0 exceptions and reward 0. A reward of 0 can therefore hide a provider error: read the trial's `agent/pi.txt` too.

The model must be a Pi-native `provider/model-id`. The script passes Harbor's `--sm` so the string reaches Pi unchanged. Without it, Harbor rewrites `google/…` to provider `gemini`, which Pi rejects. See [notes/harbor-findings.md](notes/harbor-findings.md).

## Notes

- [notes/harbor-findings.md](notes/harbor-findings.md): Pi adapter, `harbor run` flags, and output layout, with source file and line references.
- [notes/smoke-candidates.md](notes/smoke-candidates.md): three small tasks, chosen from metadata only.
