#!/usr/bin/env bash
# Smoke test: run the oracle agent, then the Pi agent (pinned), on ONE SWE-rebench task.
#
# Usage: scripts/smoke.sh <task_id> [model]
#   task_id : e.g. spulec__freezegun-582  or  swe-rebench/spulec__freezegun-582
#   model   : Pi-native "provider/model-id" (default: google/gemini-3.5-flash-lite)
#
# Requires GEMINI_API_KEY in the environment (Codespaces secret). The key is never
# written to disk: Harbor receives the literal template '${GEMINI_API_KEY}' and resolves
# it from the process environment at runtime (harbor/utils/env.py:162).
# Every flag below is justified in notes/harbor-findings.md.
set -euo pipefail

PI_VERSION="1.8.0"
DATASET="swe-rebench/swe-rebench-leaderboard"
JOBS_DIR="runs/smoke"
DEFAULT_MODEL="google/gemini-3.5-flash-lite"

if [ $# -lt 1 ] || [ $# -gt 2 ]; then
  sed -n '2,8p' "$0"; exit 2
fi
TASK_ID="$1"
MODEL="${2:-$DEFAULT_MODEL}"

# -i matches with fnmatch against the full "org/name" (harbor/models/job/config.py:126-145)
case "$TASK_ID" in
  swe-rebench/*) ;;
  */*) echo "error: task id must be in org 'swe-rebench'" >&2; exit 2 ;;
  *) TASK_ID="swe-rebench/${TASK_ID}" ;;
esac
SHORT="${TASK_ID#swe-rebench/}"

if [ -z "${GEMINI_API_KEY:-}" ]; then
  echo "error: GEMINI_API_KEY is not set. Add it as a Codespaces secret and restart the codespace." >&2
  exit 1
fi
command -v harbor >/dev/null || { echo "error: harbor not found; run scripts/setup.sh" >&2; exit 1; }
docker info >/dev/null 2>&1 || { echo "error: Docker daemon not reachable ('docker info' failed)" >&2; exit 1; }

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
ORACLE_JOB="${STAMP}__oracle__${SHORT}"
PI_JOB="${STAMP}__pi-${PI_VERSION}__${SHORT}"
mkdir -p "$JOBS_DIR"

echo "harbor $(harbor --version | tail -n1) | task $TASK_ID | model $MODEL | pi $PI_VERSION"

echo
echo "== [1/2] oracle =="
harbor run \
  -d "$DATASET" \
  -i "$TASK_ID" \
  -a oracle \
  -n 1 \
  -o "$JOBS_DIR" \
  --job-name "$ORACLE_JOB"

echo
echo "== [2/2] pi @ ${PI_VERSION} =="
# --sm (= --skip-model-parsing-and-provider-mapping, hidden flag, harbor/cli/jobs.py:669-678):
#   without it Harbor maps google/* -> provider "gemini" and calls `pi --provider gemini`,
#   which Pi 1.8.0 rejects (no such provider). With it, Pi gets `--model google/<id>` unchanged.
# The single quotes are deliberate: Harbor, not the shell, expands ${GEMINI_API_KEY}.
# shellcheck disable=SC2016
harbor run \
  -d "$DATASET" \
  -i "$TASK_ID" \
  -a pi \
  -m "$MODEL" \
  --sm \
  --ak "version=${PI_VERSION}" \
  --ae 'GEMINI_API_KEY=${GEMINI_API_KEY}' \
  -n 1 \
  -o "$JOBS_DIR" \
  --job-name "$PI_JOB"

echo
echo "== rewards (verifier/reward.txt per trial) =="
for job in "$ORACLE_JOB" "$PI_JOB"; do
  found=0
  while IFS= read -r f; do
    found=1
    echo "$job : $(cat "$f")  ($f)"
  done < <(find "$JOBS_DIR/$job" -path '*/verifier/reward.txt' 2>/dev/null)
  [ "$found" = 1 ] || echo "$job : no reward.txt found (see $JOBS_DIR/$job/job.log)"
done
echo
echo "Job dirs: $JOBS_DIR/$ORACLE_JOB  $JOBS_DIR/$PI_JOB"
