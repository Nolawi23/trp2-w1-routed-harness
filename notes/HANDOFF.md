You're taking over a project from a previous Claude Code session. Read all of this before doing anything.

## Project
10 Academy TRP2 Week 1, "The Routed Harness": a routing plugin for the Pi coding agent (`@earendil-works/pi-coding-agent`), evaluated on SWE-rebench (dataset `swe-rebench/swe-rebench-leaderboard`, 860 Python tasks) via Harbor. **The plugin isn't built yet. Don't start it until I say so.** So far the work is setup: the harness, the scripts, and source-verified notes.

## Hard rules (mine, still in force)
1. **This Mac (M1, 8 GB RAM, ~1.8 GB free disk) must NOT run Docker, Pi, or any Harbor trial.** All runs happen in a GitHub Codespace (x86_64 Linux). On the Mac you may run `harbor ... --help`, `harbor run --print-config` (prints config and exits), `harbor agent schema/auth`, read source, and call Harbor's Python functions in-process against fakes. `harbor run --dry-run` is useless here: its preflight needs a Docker daemon.
2. **Never guess.** Every flag in a script must appear in `harbor run --help` or in source you've read, and you show me the excerpt. If something isn't in the source, write "not found".
3. **Never write `GEMINI_API_KEY` to any file.** It lives only in a Codespaces secret. No keys in the repo.
4. Commit/push only when I ask. Use my existing git identity (GitHub user `Nolawi23`).
5. Disk is nearly full. Don't install large things on the Mac.

## Where things are
- Repo: `/Users/nolawi/TRP2/WEEK 1/trp2-w1-routed-harness` (moved there from ~/Projects on 2026-12-08; note the space in "WEEK 1": always quote the path)
- GitHub: https://github.com/Nolawi23/trp2-w1-routed-harness (private), branch `main`, last pushed commit `adf667f`.
- Uncommitted: `notes/HANDOFF.md` (this file) and `notes/registry-metadata/` (registry snapshot of all 860 tasks: `task_ids.json`, `all_task_meta.json` with resources/difficulty/refs, `all_task_files.json` with per-task file sizes; `solution/solve.sh` size ≈ gold-patch size).
- `.venv-harbor-ref/` (gitignored, 482 MB): Harbor 0.28.0 installed **only to read source**. Source is at `.venv-harbor-ref/lib/python3.14/site-packages/harbor/`. It was rebuilt at the new path on 2026-12-08. If it is ever moved again, `bin/harbor` may break (venv launchers embed absolute paths); recreate the venv with `python3 -m venv .venv-harbor-ref && .venv-harbor-ref/bin/pip install --no-cache-dir harbor==0.28.0`.

## Files in the repo (read them first)
- `notes/harbor-findings.md`: Pi adapter, `harbor run` flags, output layout, with file:line references. **Primary reference.**
- `notes/smoke-candidates.md`: 3 small tasks picked from metadata only: `macbre__sql-metadata-553`, `fabfuel__circuitbreaker-67`, `valohai__valohai-cli-321`.
- `scripts/setup.sh`: idempotent. Pins uv 0.13.13 (pip --user) and Harbor 0.28.0 (`uv tool install`), prints versions, waits up to 60 s for `docker info`.
- `scripts/smoke.sh <task_id> [model]`: oracle, then pi@1.8.0, on one task, `-n 1`, output under `runs/smoke/<UTC stamp>__<agent>__<task>/`, then prints `verifier/reward.txt`.
- `.devcontainer/devcontainer.json`: python:1-3.12-bookworm, docker-in-docker:2, node:1 lts, hostRequirements 4 CPU / 16gb, postCreate `bash scripts/setup.sh`, recommended secret `GEMINI_API_KEY`.
- `README.md`, `.gitignore` (ignores `.env`, `*.key`, `runs/`, `jobs/`, `.venv*/`).

## Pinned versions
Harbor **0.28.0** · Pi **1.8.0** (latest on npm 2026-12-03) · uv 0.13.13 · Python 3.12 · default model **`google/gemini-2.5-flash-lite`** (cheapest Flash-Lite in Pi's catalog, $0.10 / $0.40 per Mtok).

## Key findings (all source-verified; details in harbor-findings.md)
- **Pi version pinning works:** `--ak version=1.8.0`, so the adapter runs `npm install -g --ignore-scripts @earendil-works/pi-coding-agent@1.8.0` (`agents/installed/pi.py:263-282`). Without it, Harbor installs `@latest`.
- **Provider mismatch (important):** Harbor aliases `google` → `gemini` (`agents/agent_auth_resolution.py:312`), so `-m gemini/...` becomes `pi --provider gemini`. Pi 1.8.0 has no `gemini` provider (its providers are `google` / `google-vertex`; `google` reads `GEMINI_API_KEY`), so that would fail with `Unknown provider` (`pi-coding-agent dist/core/model-resolver.js:322-330`).
- **Fix used:** the hidden flag `--sm` / `--skip-model-parsing-and-provider-mapping` (`cli/jobs.py:669-678`) passes `-m google/gemini-2.5-flash-lite` to Pi unchanged as `pi --model google/gemini-2.5-flash-lite`. With `--sm` Harbor forwards no key, so smoke.sh passes `--ae 'GEMINI_API_KEY=${GEMINI_API_KEY}'` **in single quotes**. Harbor resolves the `${VAR}` template from the environment at runtime (`utils/env.py:162`), and saved configs keep only the template (checked: the secret appears 0 times).
- `-i` matches with fnmatch on the full `swe-rebench/<id>` (`models/job/config.py:126-145`); smoke.sh adds the prefix. Concurrency flag: `-n/--n-concurrent`.
- Output: `<jobs_dir>/<job_name>/{config.json,lock.json,job.log,result.json,<trial>/}`; trial = `{agent/(pi.txt, pi/sessions, trajectory.json), verifier/(reward.txt, reward.json, test-stdout.txt), result.json, trial.log, exception.txt}`.
- All 860 tasks: 0 MCP servers (so Pi's MCP version constraint doesn't apply), single-step, 850 need 1 CPU / 8 GB. Images are `swerebench/sweb.eval.x86_64.<repo>:latest`, about 1.2 GB compressed, amd64 only.

## Not verified yet (be honest about these)
- No end-to-end trial has run. The Pi + Gemini route is verified only at the command-construction level, via in-process simulation with a fake environment.
- Whether `harbor run` prompts interactively (`-y/--yes` exists; not used).
- Dataset digest pinning syntax `-d name@sha256:...`.
- That `~/.local/bin` (uv, harbor) is on PATH in later Codespace shells. setup.sh exports it only for its own run.
- The Codespaces machine name for `gh codespace create -m`, and whether the devcontainer `secrets` block prompts as expected.
- Fallback if `--sm` misbehaves: `-m google/gemini-2.5-flash-lite` **without** `--sm` also yields `pi --model google/gemini-2.5-flash-lite`, because litellm can't parse it and the provider becomes None. It relies on `--ae` for the key the same way. It's less explicit, so it's not the default.

## Mac shell quirks
bash 3.2 (keep commands simple; no arrays; put complex logic in a script file), no `timeout`, grep is ugrep (long-repetition regexes fail), no shellcheck, no uv locally. Write temp files to the session scratchpad, not the repo.

## What's next
1. I'll run in the Codespace: `bash scripts/setup.sh`, then `scripts/smoke.sh macbre__sql-metadata-553`. Help me read the results (`runs/smoke/...`: `job.log`, trial `result.json`, `verifier/reward.txt`, `agent/pi.txt`) and fix any failures, quoting source for every change.
2. Oracle reward should be 1. If it isn't, the problem is the environment/harness, not Pi.
3. Only after the smoke test passes, and only when I ask, start designing the routing plugin.

Start by reading `notes/HANDOFF.md`, `notes/harbor-findings.md` and `scripts/smoke.sh`, run `git status`, then tell me in a few lines what you understand and wait for my next instruction. Don't run anything heavy.
