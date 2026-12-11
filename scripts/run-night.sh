#!/usr/bin/env bash
# Tonight's runs, unattended, in this order:
#   1. switch test: Best on macbre__sql-metadata-553 with --switch-test (scripts/run-config.sh;
#      its job folder goes to runs/smoke-switchtest/, not runs/Best/)
#   2. B on the five held-out tasks, in HELDOUT.md order (scripts/run-all.sh B ...)
#   3. A on the same five tasks (scripts/run-all.sh A ...)
#
# Usage: scripts/run-night.sh [B_MIN_FREE_REQUESTS]   (default 30)
#
# - Keeps the Mac awake for all three stages (caffeinate -i).
# - Sources ~/.config/trp2/keys.env itself, exporting what it sets. The file is only sourced: never
#   printed, read or copied by this script. Missing keys are reported by name only.
# - Never asks: every stage runs with stdin from /dev/null.
# - Stage 2 stops B by itself when OpenRouter has fewer than B_MIN_FREE_REQUESTS free-model requests
#   left (the argument, default 30; passed to run-config.sh as RUN_MIN_FREE_REQUESTS), or when the
#   count can't be read (run-config.sh exit 75; run-all.sh logs why). Stage 3 then starts.
#   Stage 1 checks the same count against 30, whatever the argument, and is skipped the same way. It
#   spends Lightning requests only after its step down, so starting with 30 or more keeps quota_guard
#   (policy: 25) from refusing the step down the switch test exists to show.
# - A stage that fails is logged, and the next stage still runs.
# - One log per stage, in runs/night__<UTC stamp>/: 1-switchtest.log, 2-B.log, 3-A.log. night.log has
#   the start, end and exit code of each stage and each stage's summary.
set -uo pipefail

[ $# -le 1 ] || { sed -n '8p' "$0" >&2; exit 2; }
B_MIN_FREE="${1:-30}"
[[ "$B_MIN_FREE" =~ ^[0-9]+$ ]] || { echo "error: B_MIN_FREE_REQUESTS must be a whole number, got '$B_MIN_FREE'" >&2; sed -n '8p' "$0" >&2; exit 2; }

# Re-run this script under caffeinate -i once, so idle sleep is blocked until stage 3 ends.
if [ -z "${RUN_NIGHT_AWAKE:-}" ]; then
  if command -v caffeinate >/dev/null; then
    exec env RUN_NIGHT_AWAKE=1 caffeinate -i "$BASH" "$0" "$B_MIN_FREE"
  fi
  echo "warning: caffeinate not found; the machine may sleep during the runs" >&2
fi
export RUN_ALL_AWAKE=1   # run-all.sh: already kept awake by this caffeinate

SWITCH_TEST_TASK="macbre__sql-metadata-553"
# HELDOUT.md order; checked against HELDOUT.md below before anything starts.
HELDOUT=(
  nesquena__hermes-webui-330_interface
  pyinfra-dev__pyinfra-1679_interface
  copier-org__copier-2646
  olofk__fusesoc-776_interface
  sigma67__ytmusicapi-909_interface
)

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_ROOT" || exit 1

listed="$(sed -n 's/^[0-9][0-9]*\. \([^: ]*\):.*/\1/p' HELDOUT.md | tr '\n' ' ')"
if [ "$listed" != "${HELDOUT[*]} " ]; then
  echo "error: the task list here doesn't match HELDOUT.md; nothing started" >&2
  echo "  here:       ${HELDOUT[*]}" >&2
  echo "  HELDOUT.md: $listed" >&2
  exit 1
fi

KEYS_FILE="$HOME/.config/trp2/keys.env"
if [ ! -f "$KEYS_FILE" ] || [ ! -r "$KEYS_FILE" ]; then
  echo "error: $KEYS_FILE not found or not readable; nothing started" >&2
  exit 1
fi
set -a
# shellcheck disable=SC1090
. "$KEYS_FILE"
set +a
missing=()
for key in DAYTONA_API_KEY GEMINI_API_KEY OPENROUTER_API_KEY; do
  [ -n "${!key:-}" ] || missing+=("$key")
done
if [ ${#missing[@]} -gt 0 ]; then
  echo "error: not set after sourcing $KEYS_FILE: ${missing[*]}; nothing started" >&2
  exit 1
fi

now() { date -u +%Y-%m-%dT%H:%M:%SZ; }
NIGHT_DIR="runs/night__$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$NIGHT_DIR"
exec > >(tee -a "$NIGHT_DIR/night.log") 2>&1

echo "run-night: started $(now), logs in $NIGHT_DIR/"
echo "commit $(git rev-parse --short HEAD 2>/dev/null || echo unknown) | $(grep -m 1 '^version:' policy/policy.yaml)"
if [ -n "$(git status --porcelain --untracked-files=no -- plugin policy harbor_agents scripts 2>/dev/null)" ]; then
  echo "warning: uncommitted changes in plugin/, policy/, harbor_agents/ or scripts/:"
  git status --porcelain --untracked-files=no -- plugin policy harbor_agents scripts | sed 's/^/  /'
fi
echo "held-out tasks (HELDOUT.md order): ${HELDOUT[*]}"
echo "OpenRouter free-request stop threshold: switch test 30, B $B_MIN_FREE"
echo

RESULTS=()
# run_stage <log name> <summary start pattern> <command>...: output only to the stage log; night.log
# gets the start, the end, and the stage's summary (from the first line matching the pattern).
run_stage() {
  local name="$1" summary="$2" log="$NIGHT_DIR/$1.log" rc=0
  shift 2
  echo "=== $name: started $(now)"
  echo "    command: ${*#"$REPO_ROOT"/}"
  echo "    log:     $log"
  "$@" < /dev/null > "$log" 2>&1 || rc=$?
  echo "=== $name: exit $rc, ended $(now)"
  sed -n "/$summary/,\$p" "$log" | sed 's/^/    /'
  echo
  RESULTS+=("$name|$rc|$log")
}

run_stage 1-switchtest '^== Best \/' env RUN_MIN_FREE_REQUESTS=30 "$REPO_ROOT/scripts/run-config.sh" Best "$SWITCH_TEST_TASK" --switch-test
run_stage 2-B '^== run-all summary' env RUN_MIN_FREE_REQUESTS="$B_MIN_FREE" "$REPO_ROOT/scripts/run-all.sh" B "${HELDOUT[@]}"
run_stage 3-A '^== run-all summary' "$REPO_ROOT/scripts/run-all.sh" A "${HELDOUT[@]}"

echo "== run-night summary, finished $(now)"
printf '%-14s %-5s %s\n' stage exit log
for row in "${RESULTS[@]}"; do
  IFS='|' read -r name rc log <<<"$row"
  printf '%-14s %-5s %s\n' "$name" "$rc" "$log"
done
echo "(exit 75 on stage 1: not started, OpenRouter count below 30 or unreadable; see its log)"
exit 0
