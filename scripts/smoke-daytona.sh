#!/usr/bin/env bash
# Smoke test on Daytona cloud sandboxes: Harbor runs on this Mac and only orchestrates;
# the task image, Pi and the verifier run inside a Daytona sandbox.
#
# Usage:
#   scripts/smoke-daytona.sh oracle <task_id>
#   scripts/smoke-daytona.sh pi <task_id> [model]
#     task_id : e.g. macbre__sql-metadata-553  or  swe-rebench/macbre__sql-metadata-553
#     model   : Pi-native "provider/model-id" (default: google/gemini-3.5-flash-lite)
#
# Needs DAYTONA_API_KEY (both modes) and GEMINI_API_KEY (pi mode) in the environment.
# Neither is printed or written: Harbor receives the literal template '${GEMINI_API_KEY}'
# and resolves it at runtime (harbor/utils/env.py:162).
# Harbor is the pinned 0.28.0 in .venv-harbor-ref, which needs the daytona extra installed.
set -euo pipefail

PI_VERSION="1.8.0"
DATASET="swe-rebench/swe-rebench-leaderboard"
JOBS_DIR="runs/smoke-daytona"
DEFAULT_MODEL="google/gemini-3.5-flash-lite"
# Daytona per-sandbox caps on this account: 4 vCPU, 8 GiB memory, 10 GiB storage.
# Every task in the dataset requests storage_mb = 16384; Harbor passes storage_mb // 1024 GB
# as the sandbox disk (environments/daytona/environment.py:1330-1331), so cap it here.
STORAGE_CAP_MB=10240

usage() { sed -n '5,9p' "$0" >&2; exit 2; }

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VENV="$REPO_ROOT/.venv-harbor-ref"
HARBOR="$VENV/bin/harbor"

[ $# -ge 2 ] || usage
MODE="$1"
TASK_ID="$2"
MODEL=""
case "$MODE" in
  oracle) [ $# -eq 2 ] || usage ;;
  pi)     [ $# -le 3 ] || usage; MODEL="${3:-$DEFAULT_MODEL}" ;;
  *)      usage ;;
esac

# -i matches with fnmatch against the full "org/name" (harbor/models/job/config.py:126-145)
case "$TASK_ID" in
  swe-rebench/*) ;;
  */*) echo "error: task id must be in org 'swe-rebench'" >&2; exit 2 ;;
  *) TASK_ID="swe-rebench/${TASK_ID}" ;;
esac
SHORT="${TASK_ID#swe-rebench/}"

# Keys: checked for presence only, never printed.
if [ -z "${DAYTONA_API_KEY:-}" ]; then
  echo "error: DAYTONA_API_KEY is not set. Export it in this shell first." >&2
  exit 1
fi
if [ "$MODE" = "pi" ] && [ -z "${GEMINI_API_KEY:-}" ]; then
  echo "error: GEMINI_API_KEY is not set. Export it in this shell first (pi mode)." >&2
  exit 1
fi

[ -x "$HARBOR" ] || { echo "error: $HARBOR not found" >&2; exit 1; }
"$VENV/bin/python" -I -c 'import daytona' 2>/dev/null || {
  echo "error: the daytona package is missing from .venv-harbor-ref (harbor[daytona] extra, daytona>=0.210.0,<1)" >&2
  exit 1
}

# Harbor writes runs/ relative to the current directory (gitignored).
cd "$REPO_ROOT"
mkdir -p "$JOBS_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
if [ "$MODE" = "oracle" ]; then
  JOB="${STAMP}__oracle__${SHORT}"
else
  JOB="${STAMP}__pi-${PI_VERSION}__${SHORT}"
fi

echo "harbor $("$HARBOR" --version | tail -n1) | env daytona | mode $MODE | task $TASK_ID${MODEL:+ | model $MODEL | pi $PI_VERSION}"
echo "storage: capped at ${STORAGE_CAP_MB} MB (10 GiB) with --override-storage-mb; the task's own request (16384 MB for every task in this dataset) exceeds the Daytona per-sandbox limit."
echo "cpus and memory: the task's own values (1 CPU and 8192 MB for this dataset's tasks, except 10 of 860 that ask for 16384 MB)."
echo "job: $JOBS_DIR/$JOB"
echo

if [ "$MODE" = "oracle" ]; then
  "$HARBOR" run \
    -d "$DATASET" \
    -i "$TASK_ID" \
    -a oracle \
    -e daytona \
    --override-storage-mb "$STORAGE_CAP_MB" \
    -n 1 \
    -o "$JOBS_DIR" \
    --job-name "$JOB"
else
  # --sm: Pi gets --model google/<id> unchanged (harbor/cli/jobs.py:669-678; see notes/harbor-findings.md).
  # The single quotes are deliberate: Harbor, not the shell, expands ${GEMINI_API_KEY}.
  # shellcheck disable=SC2016
  "$HARBOR" run \
    -d "$DATASET" \
    -i "$TASK_ID" \
    -a pi \
    -m "$MODEL" \
    --sm \
    --ak "version=${PI_VERSION}" \
    --ae 'GEMINI_API_KEY=${GEMINI_API_KEY}' \
    -e daytona \
    --override-storage-mb "$STORAGE_CAP_MB" \
    -n 1 \
    -o "$JOBS_DIR" \
    --job-name "$JOB"
fi

echo
echo "== reward (verifier/reward.txt) =="
found=0
while IFS= read -r f; do
  found=1
  echo "$JOB : $(cat "$f")  ($f)"
done < <(find "$JOBS_DIR/$JOB" -path '*/verifier/reward.txt' 2>/dev/null)
[ "$found" = 1 ] || echo "$JOB : no reward.txt found (see $JOBS_DIR/$JOB/job.log)"
echo "Job dir: $JOBS_DIR/$JOB"
