# Smoke-test candidate tasks: swe-rebench/swe-rebench-leaderboard

Chosen from **metadata only** on 2026-12-07. No Docker image was pulled. Sources:
1. Dataset manifest via Harbor's registry client (`PackageDatasetClient.get_dataset_metadata`): 860 tasks, latest = `sha256:ebe7444e313a0d8db94fa541139826eaebe2b0abcd4900c6f73e750494910dca`.
2. Per-task package metadata (`packages.get_version`, `packages.list_version_files`) for all 860 tasks.
3. Each candidate's task archive (~7-8 KB of text: Dockerfile, tests, solve.sh), read in memory for the `FROM` line.
4. The Docker Hub tag API (`hub.docker.com/v2/repositories/<repo>/tags/latest`) for compressed image size. This reads metadata only.

Registry metadata doesn't separate tasks much: all 860 are `difficulty: medium`, 850 need 1 CPU / 8 GB (10 need 2 CPU / 16 GB, excluded), all have `storage_mb: 16384`, none have MCP servers, and none are multi-step. I ranked by **gold-patch size** (`solution/solve.sh` bytes), then test-harness size, instruction clarity, and image size. I picked three different repos and skipped heavy ones (sympy, Pillow, OpenHands).

| # | task id (pass to `scripts/smoke.sh`) | solve.sh (gold patch) | tests/config.json | instruction chars | image (compressed) | ref |
|---|---|---|---|---|---|---|
| 1 | `macbre__sql-metadata-553` | 654 B (smallest of 850) | 2.8 KB | 346 | 1.19 GB | `sha256:865181de0b21…` |
| 2 | `fabfuel__circuitbreaker-67` | 727 B | 7.0 KB | 816 | 1.23 GB | `sha256:c51187f72564…` |
| 3 | `valohai__valohai-cli-321` | 854 B | 10.3 KB | 275 | 1.21 GB | `sha256:94f1ba6f53b2…` |

All three tasks have: `cpus=1`, `memory_mb=8192`, `storage_mb=16384`, agent timeout 3000 s, and image `swerebench/sweb.eval.x86_64.<repo>:latest`. The images are **amd64 only**, so they won't run natively on the M1 Mac. That's fine for the Codespace.

What each task asks:
1. **sql-metadata-553**: `Parser(sql).tables` wrongly treats columns as tables for `ALTER TABLE … ADD KEY …` (`ADD INDEX` works).
2. **circuitbreaker-67**: `str(CircuitBreaker())` raises `TypeError` when no name is given; generate a default name on init.
3. **valohai-cli-321**: `vh exec run … --priority` should also work as a bare flag (sets priority 1).

Expect roughly 1.2 GB of image pull per task on the first run, plus the Node/nvm + Pi install inside the container for the pi agent.
