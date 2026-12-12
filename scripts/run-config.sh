#!/usr/bin/env bash
# One configuration on one task, on a Daytona sandbox, with Pi 1.8.0 and the routing plugin.
#
# Usage: scripts/run-config.sh <A|B|Best> <task_id> [--switch-test [--start flash-lite|lightning] | --subtask-demo]
#   A    : Gemini 3.5 Flash-Lite pinned        (plugin loaded, ROUTER_OFF=1: pacing and usage records only)
#   B    : Nemotron 3.5 Lightning :free pinned  (plugin loaded, ROUTER_OFF=1)
#   Best : starts on Flash-Lite, routing on, engine $ROUTER_ENGINE (default rules)
#   task_id: e.g. macbre__sql-metadata-553 or swe-rebench/macbre__sql-metadata-553
#   --switch-test (Best only, smoke runs): the rules engine also follows plugin/engines.switchtest.yaml
#     (advises a step down, which the policy's step_down rule applies after 3 progress turns; the plugin
#     ends the session after 2 calls on Lightning); the policy is unchanged. Output goes to
#     runs/smoke-switchtest/, not runs/Best/ (eval/results.py reads runs/Best).
#   --start lightning (with --switch-test only): start on Lightning instead of Flash-Lite.
#   --subtask-demo (Best only, smoke runs): ROUTER_SUBTASK_DEMO=1, so the plugin adds one message at the
#     start asking the model to call the subtask tool once; the policy and engine are unchanged. Output goes
#     to runs/smoke-subtask/ (not read by eval/results.py).
#
# Needs in the environment (checked for presence only, never printed or written):
#   DAYTONA_API_KEY; GEMINI_API_KEY for A and Best; OPENROUTER_API_KEY for B and Best.
# Harbor gets the literal templates '${GEMINI_API_KEY}' / '${OPENROUTER_API_KEY}' and resolves them
# itself (harbor/utils/env.py:162).
# B and Best: first reads today's OpenRouter free-model request count; asks before starting when fewer
# than MIN_FREE_REQUESTS remain (30, or RUN_MIN_FREE_REQUESTS if set: scripts/run-night.sh sets it for
# B). Without a terminal (scripts/run-all.sh) it does not ask: it exits with EXIT_NOT_STARTED (75), as it
# does when the count can't be read, so a loop can stop there. The count read is passed to the plugin as
# ROUTER_QUOTA_REMAINING={"openrouter_free":<n>} (numbers only), which quota_guard counts down from; if
# it can't be read, nothing is passed and the plugin treats it as 0 (no step down into Lightning).
# RUN_CONFIG_JOB_FILE (optional): file to write the job folder path to, before Harbor starts.
# Output: runs/<config>/<job>/ (gitignored). Afterwards: reward, provider errors, plugin_loaded, decisions.
set -euo pipefail

PI_VERSION="1.8.0"
DATASET="swe-rebench/swe-rebench-leaderboard"
# Daytona per-sandbox cap is 10 GiB; every task in the dataset asks for 16384 MB
# (harbor environments/daytona/environment.py:1330-1331 passes storage_mb // 1024 GB).
STORAGE_CAP_MB=10240
AGENT="harbor_agents.routed_pi:RoutedPi"
REMOTE_POLICY="/opt/trp2-router/policy/policy.yaml"                  # routed_pi.py REMOTE_POLICY
REMOTE_SWITCHTEST="/opt/trp2-router/plugin/engines.switchtest.yaml"  # uploaded with the plugin (PLUGIN_FILES)
TRACE_DIR="/logs/agent/router"                                       # downloaded into <trial>/agent/router
FLASH_LITE="google/gemini-3.5-flash-lite"
LIGHTNING="openrouter/nvidia/nemotron-3.5-lightning:free"
# OpenRouter: GET /api/v1/key returns data.free_model_daily_requests {used, limit, remaining}, reset at
# 00:00 UTC (https://openrouter.ai/docs/api/api-reference/api-keys/get-current-key, read 11 Dec 2026).
KEY_URL="https://openrouter.ai/api/v1/key"
KEY_DOC="https://openrouter.ai/docs/api/api-reference/api-keys/get-current-key"
MIN_FREE_REQUESTS="${RUN_MIN_FREE_REQUESTS:-30}"
[[ "$MIN_FREE_REQUESTS" =~ ^[0-9]+$ ]] || { echo "error: RUN_MIN_FREE_REQUESTS must be a whole number, got '$MIN_FREE_REQUESTS'" >&2; exit 2; }
QUOTA_GROUP="openrouter_free"   # policy/policy.yaml: daily_quota.group of the OpenRouter :free model
QUOTA_REMAINING=""              # set by check_openrouter_quota when OpenRouter reports a count
EXIT_NOT_STARTED=75   # quota too low or unreadable; nothing was started

usage() { sed -n '4,16p' "$0" >&2; exit 2; }
[ $# -ge 2 ] || usage
CONFIG="$1"
TASK_ID="$2"
shift 2
SWITCH_TEST=0
SUBTASK_DEMO=0
START="flash-lite"
START_GIVEN=0
while [ $# -gt 0 ]; do
  case "$1" in
    --switch-test) SWITCH_TEST=1 ;;
    --subtask-demo) SUBTASK_DEMO=1 ;;
    --start) [ $# -ge 2 ] || usage; START="$2"; START_GIVEN=1; shift ;;
    *) usage ;;
  esac
  shift
done
ENGINE="${ROUTER_ENGINE:-rules}"

case "$CONFIG" in
  A)    MODEL="$FLASH_LITE"; OFF=1; KEYS=(GEMINI_API_KEY) ;;
  B)    MODEL="$LIGHTNING";  OFF=1; KEYS=(OPENROUTER_API_KEY) ;;
  Best) MODEL="$FLASH_LITE"; OFF=0; KEYS=(GEMINI_API_KEY OPENROUTER_API_KEY) ;;
  *)    usage ;;
esac
case "$ENGINE" in rules|score) ;; *) echo "error: ROUTER_ENGINE must be rules or score" >&2; exit 2 ;; esac
if [ "$SWITCH_TEST" = 1 ]; then
  [ "$CONFIG" = Best ] || { echo "error: --switch-test is for Best only" >&2; exit 2; }
  [ "$ENGINE" = rules ] || { echo "error: --switch-test needs ROUTER_ENGINE=rules" >&2; exit 2; }
fi
if [ "$SUBTASK_DEMO" = 1 ]; then
  [ "$CONFIG" = Best ] || { echo "error: --subtask-demo is for Best only (A and B run with routing off: no subtask tool)" >&2; exit 2; }
  [ "$SWITCH_TEST" = 0 ] || { echo "error: --subtask-demo and --switch-test don't go together (no subtask tool in a switch test)" >&2; exit 2; }
fi
if [ "$START_GIVEN" = 1 ]; then
  [ "$SWITCH_TEST" = 1 ] || { echo "error: --start is for --switch-test runs only (Best starts on Flash-Lite)" >&2; exit 2; }
  case "$START" in
    flash-lite) MODEL="$FLASH_LITE" ;;
    lightning)  MODEL="$LIGHTNING" ;;
    *) echo "error: --start must be flash-lite or lightning" >&2; exit 2 ;;
  esac
fi

# -i matches with fnmatch against the full "org/name" (harbor/models/job/config.py:126-145)
case "$TASK_ID" in
  swe-rebench/*) ;;
  */*) echo "error: task id must be in org 'swe-rebench'" >&2; exit 2 ;;
  *) TASK_ID="swe-rebench/${TASK_ID}" ;;
esac
SHORT="${TASK_ID#swe-rebench/}"

for key in DAYTONA_API_KEY "${KEYS[@]}"; do
  if [ -z "${!key:-}" ]; then
    echo "error: $key is not set. Export it in this shell first." >&2
    exit 1
  fi
done

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VENV="$REPO_ROOT/.venv-harbor-ref"
HARBOR="$VENV/bin/harbor"
PY="$VENV/bin/python"
[ -x "$HARBOR" ] || { echo "error: $HARBOR not found" >&2; exit 1; }
"$PY" -I -c 'import daytona' 2>/dev/null || {
  echo "error: the daytona package is missing from .venv-harbor-ref (harbor[daytona] extra)" >&2
  exit 1
}
[ -f "$REPO_ROOT/policy/policy.yaml" ] || { echo "error: policy/policy.yaml not found" >&2; exit 1; }
[ -f "$REPO_ROOT/plugin/src/index.ts" ] || { echo "error: plugin/src/index.ts not found" >&2; exit 1; }
[ -f "$REPO_ROOT/plugin/engines.switchtest.yaml" ] || { echo "error: plugin/engines.switchtest.yaml not found" >&2; exit 1; }

confirm() {
  if [ ! -t 0 ]; then
    echo "not started: $1. Not a terminal, so not asking." >&2
    exit "$EXIT_NOT_STARTED"
  fi
  local answer
  read -r -p "$1. Start anyway? [y/N] " answer
  case "$answer" in y|Y|yes|YES) ;; *) echo "not started" >&2; exit 1 ;; esac
}

# The key goes to curl as a header on stdin (-H @-): not in argv, not printed, not written.
check_openrouter_quota() {
  local response status body counts used limit remaining
  response="$(printf 'Authorization: Bearer %s\n' "$OPENROUTER_API_KEY" \
    | curl -sS --max-time 20 -w '\n%{http_code}' -H @- "$KEY_URL")" \
    || { echo "not started: could not reach $KEY_URL" >&2; exit "$EXIT_NOT_STARTED"; }
  status="${response##*$'\n'}"
  body="${response%$'\n'*}"
  counts="$(printf '%s' "$body" | "$PY" -I -c '
import json, sys
status = sys.argv[1]
try:
    doc = json.load(sys.stdin)
except ValueError:
    sys.exit(f"not started: {sys.argv[2]} answered HTTP {status}, not JSON")
if status != "200":
    err = doc.get("error") if isinstance(doc, dict) else None
    message = err.get("message") if isinstance(err, dict) else None
    sys.exit(f"not started: {sys.argv[2]} answered HTTP {status}: {str(message)[:200]}")
data = doc.get("data") if isinstance(doc, dict) else None
free = data.get("free_model_daily_requests") if isinstance(data, dict) else None
if not isinstance(free, dict):
    print("? ? ?")
else:
    print(" ".join(str(free.get(k)) for k in ("used", "limit", "remaining")))
' "$status" "$KEY_URL")" || exit "$EXIT_NOT_STARTED"
  read -r used limit remaining <<<"$counts"
  echo "openrouter free-model requests today (UTC): used $used, limit $limit, remaining $remaining"
  echo "  (GET $KEY_URL, data.free_model_daily_requests; fields per $KEY_DOC)"
  if ! [[ "$remaining" =~ ^[0-9]+$ ]]; then
    confirm "OpenRouter did not report data.free_model_daily_requests.remaining"
  else
    QUOTA_REMAINING="$remaining"
    if [ "$remaining" -lt "$MIN_FREE_REQUESTS" ]; then
      confirm "Only $remaining OpenRouter free-model requests left today (fewer than $MIN_FREE_REQUESTS; reset 00:00 UTC; failed attempts count too, openrouter.ai/pricing)"
    fi
  fi
}

if [[ " ${KEYS[*]} " == *" OPENROUTER_API_KEY "* ]]; then
  check_openrouter_quota
fi

cd "$REPO_ROOT"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
if [ "$SWITCH_TEST" = 1 ]; then
  JOBS_DIR="runs/smoke-switchtest"
  JOB="${STAMP}__${CONFIG}-switchtest-${START}__${SHORT}"
elif [ "$SUBTASK_DEMO" = 1 ]; then
  JOBS_DIR="runs/smoke-subtask"
  JOB="${STAMP}__${CONFIG}-subtask-demo__${SHORT}"
else
  JOBS_DIR="runs/$CONFIG"
  JOB="${STAMP}__${CONFIG}__${SHORT}"
fi
mkdir -p "$JOBS_DIR"
if [ -n "${RUN_CONFIG_JOB_FILE:-}" ]; then
  printf '%s\n' "$REPO_ROOT/$JOBS_DIR/$JOB" > "$RUN_CONFIG_JOB_FILE"
fi

# ROUTER_TASK_ID: the full task id. Harbor's trial name cuts it at 32 characters
# (models/trial/config.py:603-606); routed_pi.py only cross-checks against that.
AE=(
  --ae "ROUTER_TASK_ID=$SHORT"
  --ae "ROUTER_POLICY=$REMOTE_POLICY"
  --ae "ROUTER_ENGINE=$ENGINE"
  --ae "ROUTER_TRACE_DIR=$TRACE_DIR"
  --ae "ROUTER_OFF=$OFF"
)
if [ "$SWITCH_TEST" = 1 ]; then
  AE+=(--ae "ROUTER_ENGINE_CONFIG=$REMOTE_SWITCHTEST")
fi
if [ "$SUBTASK_DEMO" = 1 ]; then
  AE+=(--ae "ROUTER_SUBTASK_DEMO=1")
fi
# Numbers only. Harbor keeps --ae values literal (harbor/cli/utils.py:210-232) and Daytona shell-quotes
# them (environments/daytona/environment.py:2102).
QUOTA_JSON="not passed (the plugin treats it as 0: no step down into Lightning)"
if [ -n "$QUOTA_REMAINING" ]; then
  QUOTA_JSON="{\"$QUOTA_GROUP\":$QUOTA_REMAINING}"
  AE+=(--ae "ROUTER_QUOTA_REMAINING=$QUOTA_JSON")
fi
for key in "${KEYS[@]}"; do
  AE+=(--ae "${key}=\${${key}}")   # literal ${KEY}: Harbor expands it, the shell does not
done

echo "config $CONFIG | task $TASK_ID | model $MODEL | ROUTER_OFF=$OFF | engine $ENGINE | switch test $SWITCH_TEST | subtask demo $SUBTASK_DEMO | pi $PI_VERSION | daytona, storage ${STORAGE_CAP_MB} MB"
echo "ROUTER_QUOTA_REMAINING: $QUOTA_JSON"

echo "job: $JOBS_DIR/$JOB"
echo

# --sm: Pi gets --model <provider>/<id> unchanged (harbor/cli/jobs.py:669-678).
# PYTHONPATH: Harbor imports the agent class with importlib (harbor/utils/import_path.py:9-27).
status=0
PYTHONPATH="$REPO_ROOT${PYTHONPATH:+:$PYTHONPATH}" "$HARBOR" run \
  -d "$DATASET" \
  -i "$TASK_ID" \
  -a "$AGENT" \
  -m "$MODEL" \
  --sm \
  --ak "version=${PI_VERSION}" \
  "${AE[@]}" \
  -e daytona \
  --override-storage-mb "$STORAGE_CAP_MB" \
  -n 1 \
  -o "$JOBS_DIR" \
  --job-name "$JOB" || status=$?

echo
echo "== $CONFIG / $SHORT (harbor exit $status) =="
found=0
while IFS= read -r trial; do
  found=1
  reward_file="$trial/verifier/reward.txt"
  trace="$trial/agent/router/trace.jsonl"
  reward="$( [ -f "$reward_file" ] && cat "$reward_file" || echo "none (no verifier/reward.txt)")"
  if [ -f "$trace" ]; then
    errors="$(grep -c '^{"type":"provider_error"' "$trace" || true)"
    paces="$(grep -c '^{"type":"pace"' "$trace" || true)"
    loaded="$(grep -q '^{"type":"plugin_loaded"' "$trace" && echo yes || echo NO)"
    load_error="$(grep -q '^{"type":"load_error"' "$trace" && echo "yes (see trace)" || echo no)"
  else
    errors="n/a"; paces="n/a"; loaded="NO (no $trace)"; load_error="n/a"
  fi
  echo "trial:          $trial"
  echo "reward:         $reward"
  echo "provider_error: $errors"
  echo "plugin_loaded:  $loaded"
  echo "load_error:     $load_error"
  echo "pace lines:     $paces"
  if [ -f "$trial/agent/pi.txt" ] && grep -q 'Failed to load extension\|Extension error' "$trial/agent/pi.txt"; then
    echo "pi.txt:         extension errors present:"
    grep -m 5 'Failed to load extension\|Extension error' "$trial/agent/pi.txt" | sed 's/^/                /'
  fi
  if [ -f "$trace" ]; then
    # Engine, Pi retry settings, and one line per decision: the rule that settled it, the move, what
    # pi.setModel did, and the model Pi reported for that call (the call the decision was made for).
    "$PY" -I - "$trace" <<'PY' || echo "decisions:      could not read the trace"
import json, sys
records = []
for line in open(sys.argv[1], encoding="utf-8"):
    try:
        records.append(json.loads(line))
    except ValueError:
        pass
loaded = next((r for r in records if r.get("type") == "plugin_loaded"), None)
if loaded:
    print(f"engine:         {loaded.get('engine')} | config {loaded.get('engines_config_file')} | switch_test {loaded.get('switch_test')}")
    print(f"pi retry:       {json.dumps(loaded.get('pi_retry'))}")
    print(f"pi cwd:         {loaded.get('cwd')}")
for d in (r for r in records if r.get("type") == "decision"):
    applied = d.get("applied") or {}
    usage = d.get("reported_usage") or {}
    advice = ((d.get("engine") or {}).get("output") or {})
    reasons = advice.get("reasons") or []
    fired = "; ".join(f"{f.get('rule')}: {f.get('detail')}" for f in d.get("rules_fired") or [])
    line = (f"call {d.get('call_index')}: rule {d.get('rule')} | engine tier {advice.get('tier')}"
            f" | {d['from']['model']} -> {d['chosen']['model']} | set_model {applied.get('set_model')}"
            f" | reported {usage.get('model', '-')}")
    if applied.get("set_model") == "ok":
        line += " | SWITCH " + ("reported = applied" if usage.get("model") == applied.get("model")
                                else "REPORTED != APPLIED" if usage else "call made no report")
    print(f"decision:       {line}")
    if reasons and str(reasons[0]).startswith("switch test"):
        print(f"                  {reasons[0]}")
    if fired:
        print(f"                  fired: {fired}")
for q in (r for r in records if r.get("type") == "quota"):
    groups = ", ".join(f"{g.get('group')} start {g.get('start')} (reported {g.get('reported')}), {g.get('requests')} request(s), {g.get('remaining')} left"
                       for g in q.get("groups") or []) or "no groups"
    print(f"{'quota ' + str(q.get('phase')) + ':':<16}{q.get('source')} | {groups} | guard below {q.get('min_remaining')}")
    for problem in q.get("problems") or []:
        print(f"                  problem: {problem}")
for s in (r for r in records if r.get("type") == "subtask"):
    d, c, u = s.get("decision") or {}, s.get("child") or {}, s.get("usage") or {}
    print(f"subtask:        {s.get('subtask_index')} (level {s.get('level')}, after call {s.get('parent_call_index')}, demo {s.get('demo')})"
          f" | rule {d.get('rule')} | {(d.get('from') or {}).get('model')} -> {(d.get('chosen') or {}).get('model')}"
          f" | scope {d.get('scope')} | child {c.get('status')}, {u.get('calls')} call(s), ${u.get('cost_usd', 0):.4f} at policy prices")
    print(f"                  child trace: {c.get('trace_dir')}" + (f" | error: {c.get('error')}" if c.get("error") else ""))
for o in (r for r in records if r.get("type") == "route_off"):
    print(f"route off:      before call {o.get('call_index')} | {o.get('from_model')} -> {o.get('to_model')} | set_model {o.get('set_model')}"
          + (f" | warning: {o.get('warning')}" if o.get("warning") else ""))
for r in (r for r in records if r.get("type") in ("switch_test_end", "floor_unmet_abort")):
    detail = {k: v for k, v in r.items() if k not in ("type", "schema_version", "timestamp", "task_id")}
    print(f"session ended:  {r['type']} {json.dumps(detail)}")
PY
  fi
  if [ -f "$trace" ] && command -v node >/dev/null; then
    node "$REPO_ROOT/plugin/src/postrun.ts" "$trial" | sed 's/^/filled copy:    /' || echo "filled copy:    failed (see above)"
  fi
done < <(find "$JOBS_DIR/$JOB" -mindepth 2 -maxdepth 2 -type d -name agent -exec dirname {} \; 2>/dev/null)
[ "$found" = 1 ] || echo "no trial folder under $JOBS_DIR/$JOB (see $JOBS_DIR/$JOB/job.log)"
echo "job dir: $JOBS_DIR/$JOB"
exit "$status"
