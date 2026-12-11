#!/usr/bin/env bash
# One configuration on several tasks, in order, one trial at a time, with scripts/run-config.sh.
#
# Usage: scripts/run-all.sh <A|B|Best> <task_id>...
#
# - Keeps the Mac awake for the whole loop (caffeinate -i).
# - Sources ~/.config/trp2/keys.env itself, exporting what it sets. The file is only sourced: never
#   printed, read or copied by this script. Missing keys are reported by name only.
# - Never asks. For B and Best, run-config.sh reads OpenRouter's free-model count before each task; with
#   fewer than RUN_MIN_FREE_REQUESTS left (default 30; scripts/run-night.sh sets it for B), or when it
#   can't read the count, it starts nothing and exits 75. The loop then stops and logs why. Any other
#   failure is logged, and the loop goes on to the next task.
# - One log per invocation: runs/<config>/run-all__<UTC stamp>.log (this script's and run-config.sh's output).
# - Ends with a summary: task, run-config exit code, reward, provider errors, plugin_loaded (with Pi's
#   cwd), job folder.
set -euo pipefail

usage() { sed -n '4p' "$0" >&2; exit 2; }
[ $# -ge 2 ] || usage
CONFIG="$1"
shift
case "$CONFIG" in A|B|Best) ;; *) usage ;; esac

# Re-run this script under caffeinate -i once, so idle sleep is blocked until the loop ends.
if [ -z "${RUN_ALL_AWAKE:-}" ]; then
  if command -v caffeinate >/dev/null; then
    exec env RUN_ALL_AWAKE=1 caffeinate -i "$BASH" "$0" "$CONFIG" "$@"
  fi
  echo "warning: caffeinate not found; the machine may sleep during the runs" >&2
fi

EXIT_NOT_STARTED=75   # scripts/run-config.sh: OpenRouter quota too low or unreadable, nothing started
MIN_FREE="${RUN_MIN_FREE_REQUESTS:-30}"   # read by scripts/run-config.sh (inherited); here only for messages
KEYS_FILE="$HOME/.config/trp2/keys.env"
if [ ! -f "$KEYS_FILE" ] || [ ! -r "$KEYS_FILE" ]; then
  echo "error: $KEYS_FILE not found or not readable" >&2
  exit 1
fi
set -a
# shellcheck disable=SC1090
. "$KEYS_FILE"
set +a

case "$CONFIG" in
  A)    NEEDED=(DAYTONA_API_KEY GEMINI_API_KEY) ;;
  B)    NEEDED=(DAYTONA_API_KEY OPENROUTER_API_KEY) ;;
  Best) NEEDED=(DAYTONA_API_KEY GEMINI_API_KEY OPENROUTER_API_KEY) ;;
esac
missing=()
for key in "${NEEDED[@]}"; do
  [ -n "${!key:-}" ] || missing+=("$key")
done
if [ ${#missing[@]} -gt 0 ]; then
  echo "error: not set after sourcing $KEYS_FILE: ${missing[*]}" >&2
  exit 1
fi

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_ROOT"
mkdir -p "runs/$CONFIG"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
LOG="runs/$CONFIG/run-all__${STAMP}.log"
exec > >(tee -a "$LOG") 2>&1

JOB_FILE="$(mktemp "${TMPDIR:-/tmp}/run-all-job.XXXXXX")"
trap 'rm -f "$JOB_FILE"' EXIT

echo "run-all $CONFIG: $# task(s), started $(date -u +%Y-%m-%dT%H:%M:%SZ), log $LOG"
echo "tasks: $*"
case "$CONFIG" in B|Best) echo "stop when OpenRouter has fewer than $MIN_FREE free-model requests left (RUN_MIN_FREE_REQUESTS)" ;; esac
echo

# Rows: task, exit, reward, provider errors, plugin_loaded, job folder ("|" separated).
ROWS=()
row_for_job() {
  local task="$1" rc="$2" job="$3" trial reward errors loaded trace found=0
  if [ -n "$job" ] && [ -d "$job" ]; then
    while IFS= read -r trial; do
      found=1
      trace="$trial/agent/router/trace.jsonl"
      reward="$( [ -f "$trial/verifier/reward.txt" ] && tr -d '[:space:]' < "$trial/verifier/reward.txt" || echo none)"
      if [ -f "$trace" ]; then
        errors="$(grep -c '^{"type":"provider_error"' "$trace" || true)"
        loaded="$(grep -m 1 '^{"type":"plugin_loaded"' "$trace" | sed -n 's/.*"cwd":"\([^"]*\)".*/yes, cwd \1/p')"
        [ -n "$loaded" ] || loaded="$(grep -q '^{"type":"plugin_loaded"' "$trace" && echo yes || echo NO)"
      else
        errors="n/a"; loaded="NO (no trace)"
      fi
      ROWS+=("$task|$rc|$reward|$errors|$loaded|${trial#"$REPO_ROOT"/}")
    done < <(find "$job" -mindepth 2 -maxdepth 2 -type d -name agent -exec dirname {} \; 2>/dev/null)
  fi
  [ "$found" = 1 ] || ROWS+=("$task|$rc|none|n/a|n/a|${job:+${job#"$REPO_ROOT"/} (no trial folder)}")
}

stop_reason=""
n=$#
i=0
for task in "$@"; do
  i=$((i + 1))
  if [ -n "$stop_reason" ]; then
    ROWS+=("$task|-|not run|-|-|loop stopped")
    continue
  fi
  echo "=== [$i/$n] $CONFIG $task, $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  : > "$JOB_FILE"
  rc=0
  RUN_CONFIG_JOB_FILE="$JOB_FILE" "$REPO_ROOT/scripts/run-config.sh" "$CONFIG" "$task" < /dev/null || rc=$?
  job="$(head -n 1 "$JOB_FILE" 2>/dev/null || true)"
  if [ "$rc" = "$EXIT_NOT_STARTED" ]; then
    stop_reason="$task not started: OpenRouter free-model requests below $MIN_FREE, or the count could not be read (run-config.sh exit $rc; reason above). Tasks after it were not run."
    echo "STOP: $stop_reason"
    ROWS+=("$task|$rc|not started|-|-|quota")
    continue
  fi
  [ "$rc" = 0 ] || echo "run-config.sh exited $rc for $task; going on to the next task"
  row_for_job "$task" "$rc" "$job"
  echo
done

echo
echo "== run-all summary: $CONFIG, $n task(s), finished $(date -u +%Y-%m-%dT%H:%M:%SZ)"
printf '%-38s %-5s %-12s %-16s %-24s %s\n' task exit reward provider_errors plugin_loaded trial
for row in "${ROWS[@]}"; do
  IFS='|' read -r t rc reward errors loaded where <<<"$row"
  printf '%-38s %-5s %-12s %-16s %-24s %s\n' "$t" "$rc" "$reward" "$errors" "$loaded" "$where"
done
[ -z "$stop_reason" ] || echo "stopped: $stop_reason"
echo "log: $LOG"
