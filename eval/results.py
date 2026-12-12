#!/usr/bin/env python3
"""Build RESULTS.md from committed Harbor run folders. Python standard library only (3.9+).

Usage:
  python3 eval/results.py                      # configs A, B, Best from runs/A, runs/B, runs/Best
  python3 eval/results.py --config smoke=runs/smoke-daytona
  python3 eval/results.py -o RESULTS.md        # write the file instead of printing

Inputs (paths relative to the repo root unless absolute):
  HELDOUT.md          held-out task ids, lines like "1. <id>: <url>"
  policy/policy.yaml  prices: models[].provider, .id, .price_per_mtok_usd.{input,cached_input,cache_write,output}
  runs/<config>/      Harbor job dirs; every trial dir (a result.json with "task_name") below it is read

Per trial, where each number comes from:
  R  <trial>/verifier/reward.txt                 reward
  S  <trial>/agent/pi/sessions/*.jsonl           calls, tokens, provider errors, latency fallback
     (Pi's session; <trial>/agent/pi.txt only if no session file exists)
  X  <trial>/agent/router/trace.jsonl            latency per call, switches, plugin_loaded (policy and
                                                 plugin version, routing on/off), routing_off
  J  <trial>/result.json                         wall time (started_at -> finished_at), Harbor token cross-check
  P  the policy file                             prices

Definitions:
  prompt tokens   = input + cacheRead + cacheWrite (Pi's `input` excludes cached tokens)
  cost            = uncached input (input x input price + cacheWrite x cache_write price)
                  + cached input (cacheRead x cached_input price) + output (output x output price)
  cache hit rate  = cacheRead / prompt tokens
  latency         = trace latency_ms of finished calls when the trace exists; else, per successful call,
                    session entry timestamp (appended when the reply ends) - message.timestamp (set by
                    pi-ai when the request starts)
  passed          = reward >= 1
  attempt rule    = see ATTEMPT_RULE below (first attempt with >= 1 successful LLM call; never by reward). With
                    none, the last attempt is shown scored 0 and marked "no successful call: quota / provider
                    error / infra"; with no attempt, "no run". Every held-out id x config gets a row.
  method          = METHOD below, printed in RESULTS.md's header
  plugin check    = every run needs a plugin_loaded trace line; runs of the routing config (--routing-config,
                    default Best) must not have a routing_off line, runs of every other config must have one
  cost views      = actual spend ($0.00: free tiers, no credits bought; stated, not computed) and the reference
                    cost at the prices in the policy file
"""
from __future__ import annotations

import argparse
import datetime as dt
import glob
import json
import os
import re
import statistics
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_CONFIGS = ["A=runs/A", "B=runs/B", "Best=runs/Best"]
DEFAULT_ROUTING_CONFIG = "Best"
MIN_TIME = dt.datetime.min.replace(tzinfo=dt.timezone.utc)

ATTEMPT_RULE = (
    "**Attempt rule.** An attempt is one Harbor trial. It counts if Pi made at least one successful LLM call in it "
    "(an assistant message in Pi's session whose stop reason is not `error` or `aborted`). For each held-out task and "
    "config, the FIRST such attempt (by result.json `started_at`) is counted; later attempts are listed but not counted. "
    "Attempts with zero successful calls (sandbox, auth or infrastructure failures, or provider errors only) are not "
    "counted and may be rerun. Reward is never used to choose an attempt. If no attempt for a held-out task and config "
    "has a successful call, its row still appears: it shows the LAST attempt, scored reward 0, marked "
    "\"no successful call: <reason>\" (quota, provider error or infra); with no attempt at all the row says \"no run\". "
    "So every held-out id x config has a row. Every attempt is in the Attempts table with the reason it was or wasn't "
    "counted."
)
# The RESULTS method: how each number is produced. Printed in the header of RESULTS.md.
METHOD = [
    "**Tokens.** Per successful call, from Pi's session: `input` (uncached prompt tokens), `cacheRead`, `cacheWrite`, "
    "`output`. For Google, Pi sets `input = promptTokenCount - cachedContentTokenCount` and `cacheRead = "
    "cachedContentTokenCount` (pi-ai 1.8.0 `dist/api/google-generative-ai.js:174-176`), so prompt = input + cacheRead + "
    "cacheWrite. Harbor's `n_input_tokens` is that same sum (harbor 0.28.0 `agents/installed/pi.py:832`); it is "
    "cross-checked and any difference is flagged.",
    "**Cost.** Reference cost = Pi's reported tokens x the published per-token prices in the policy file, split into "
    "uncached input (input x input price + cacheWrite x cache-write price), cached input (cacheRead x cached-input "
    "price) and output. Harbor's `cost_usd` is Pi's own list-price estimate and is not used.",
    "**Cache hit rate** = cacheRead / prompt tokens, as the provider reported them through Pi. Whether cached tokens "
    "on a free tier were really discounted is not known from these files.",
    "**Latency** per call: the router trace's `latency_ms` (measured after any pacing wait) when the trace exists; "
    "otherwise the session entry time minus `message.timestamp` (request start). **Wall** = result.json "
    "`finished_at - started_at`.",
    "**Provider errors & ended by.** `provider errors [S]` counts failed assistant messages by HTTP status from Pi's "
    "session `errorMessage`. `ended by [S,X]` classifies the final assistant message and `task_end.outcome.pi_status` "
    "as `completed`, `Google 429 input-tokens-per-minute` (`GenerateContentInputTokensPerModelPerMinute-FreeTier`), "
    "`OpenRouter daily-limit 429` (`free-models-per-day`, labelled `quota-limited (0 successful calls)` when ok = 0 "
    "or `quota-limited after N calls` when ok > 0), or `other`.",
    "**Per-config numbers** (costs, medians) use counted attempts only. A held-out id without a counted attempt counts "
    "as not passed. Sample size is n=5 tasks (1 trial each); no statistical significance claims are made.",
]
ACTUAL_SPEND = (
    "**Actual spend: $0.00.** Every run uses free tiers (Gemini API free tier, OpenRouter `:free` models) and no "
    "credits were bought, so nothing was billed. This figure is stated by the author, not computed from run files."
)


# ---------------------------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------------------------

def rel(path: str | None) -> str:
    if path is None:
        return "-"
    try:
        r = os.path.relpath(path, REPO)
    except ValueError:
        return path
    return path if r.startswith("..") else r


def repo_path(p: str) -> str:
    return p if os.path.isabs(p) else os.path.join(REPO, p)


def parse_time(s: str) -> dt.datetime:
    """ISO 8601 with 'Z' or an offset, up to 9 fraction digits (3.9's fromisoformat is strict)."""
    m = re.fullmatch(r"(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d+))?(Z|[+-]\d\d:\d\d)?", s.strip())
    if not m:
        raise ValueError(f"not an ISO timestamp: {s!r}")
    frac = (m.group(2) or "0")[:6].ljust(6, "0")
    tz = m.group(3) or ""
    tz = "+00:00" if tz == "Z" else tz
    t = dt.datetime.fromisoformat(f"{m.group(1)}.{frac}{tz}")
    return t if t.tzinfo else t.replace(tzinfo=dt.timezone.utc)


def median(xs):
    xs = [x for x in xs if x is not None]
    return statistics.median(xs) if xs else None


def fmt_int(x) -> str:
    return "-" if x is None else f"{x:,}"


def fmt_usd(x) -> str:
    return "n/a" if x is None else f"${x:.6f}"


def fmt_pct(x) -> str:
    return "n/a" if x is None else f"{100 * x:.1f}%"


def fmt_s(x) -> str:
    return "n/a" if x is None else f"{x:.2f} s"


# ---------------------------------------------------------------------------------------------
# YAML subset reader (no PyYAML): block mappings, block lists, plain/quoted scalars, comments.
# Anything else (flow collections, anchors, multi-line strings) is refused, not guessed.
# ---------------------------------------------------------------------------------------------

class YamlError(ValueError):
    pass


def _strip_comment(line: str) -> str:
    quote = None
    for i, ch in enumerate(line):
        if quote:
            if ch == quote:
                quote = None
        elif ch in "\"'":
            quote = ch
        elif ch == "#" and (i == 0 or line[i - 1] in " \t"):
            return line[:i].rstrip()
    return line.rstrip()


def _split_key(text: str):
    """'key: value' -> (key, value); None if the text is not a mapping entry."""
    quote = None
    for i, ch in enumerate(text):
        if quote:
            if ch == quote:
                quote = None
        elif ch in "\"'":
            quote = ch
        elif ch == ":" and (i + 1 == len(text) or text[i + 1] in " \t"):
            key = text[:i].strip()
            if len(key) >= 2 and key[0] == key[-1] and key[0] in "\"'":
                key = key[1:-1]
            return key, text[i + 1:].strip()
    return None


def _scalar(text: str, where: str):
    if text == "" or text in ("~", "null", "Null", "NULL"):
        return None
    if text[0] in "[{&*|>!":
        raise YamlError(f"{where}: unsupported YAML ({text[:20]!r}); write it in block style")
    if text[0] == '"':
        try:
            return json.loads(text)
        except json.JSONDecodeError as e:
            raise YamlError(f"{where}: bad double-quoted string: {e}") from None
    if text[0] == "'":
        if len(text) < 2 or text[-1] != "'":
            raise YamlError(f"{where}: unterminated single-quoted string")
        return text[1:-1].replace("''", "'")
    if text in ("true", "True", "TRUE"):
        return True
    if text in ("false", "False", "FALSE"):
        return False
    if re.fullmatch(r"[-+]?\d+", text):
        return int(text)
    if re.fullmatch(r"[-+]?(\d+\.\d*|\.\d+|\d+)([eE][-+]?\d+)?", text):
        return float(text)
    return text


def parse_yaml(text: str, name: str):
    lines = []
    for n, raw in enumerate(text.splitlines(), 1):
        if "\t" in raw[: len(raw) - len(raw.lstrip())]:
            raise YamlError(f"{name}:{n}: tab in indentation")
        s = _strip_comment(raw)
        if s.strip() in ("", "---"):
            continue
        lines.append([n, len(s) - len(s.lstrip(" ")), s.strip()])

    def block(i: int, ind: int):
        if lines[i][2].startswith("- ") or lines[i][2] == "-":
            return seq(i, ind)
        return mapping(i, ind)

    def child(i: int, ind: int, where: str):
        """Value on the lines after a 'key:' or '-' with nothing after it."""
        if i < len(lines) and (lines[i][1] > ind or (lines[i][1] == ind and lines[i][2].startswith("-"))):
            return block(i, lines[i][1])
        return None, i

    def mapping(i: int, ind: int):
        out = {}
        while i < len(lines) and lines[i][1] == ind and not (lines[i][2].startswith("- ") or lines[i][2] == "-"):
            n, _, content = lines[i]
            where = f"{name}:{n}"
            kv = _split_key(content)
            if kv is None:
                raise YamlError(f"{where}: expected 'key: value', got {content!r}")
            key, rest = kv
            if key in out:
                raise YamlError(f"{where}: duplicate key {key!r}")
            if rest == "":
                out[key], i = child(i + 1, ind, where)
            else:
                out[key], i = _scalar(rest, where), i + 1
        if i < len(lines) and lines[i][1] > ind:
            raise YamlError(f"{name}:{lines[i][0]}: unexpected indentation")
        return out, i

    def seq(i: int, ind: int):
        out = []
        while i < len(lines) and lines[i][1] == ind and (lines[i][2].startswith("- ") or lines[i][2] == "-"):
            n, _, content = lines[i]
            where = f"{name}:{n}"
            item = content[1:].strip()
            if item == "":
                value, i = child(i + 1, ind, where)
            elif _split_key(item) is not None and item[0] not in "\"'":
                lines[i] = [n, ind + (len(content) - len(item)), item]  # "- key: v" starts a mapping
                value, i = mapping(i, lines[i][1])
            else:
                value, i = _scalar(item, where), i + 1
            out.append(value)
        if i < len(lines) and lines[i][1] > ind:
            raise YamlError(f"{name}:{lines[i][0]}: unexpected indentation")
        return out, i

    if not lines:
        return None
    value, i = block(0, lines[0][1])
    if i != len(lines):
        raise YamlError(f"{name}:{lines[i][0]}: unexpected content at indentation {lines[i][1]}")
    return value


def load_prices(path: str):
    """({"provider/id": {"input":..,"cached_input":..,"cache_write":..,"output":..}}, policy version).
    Prices are USD per 1M tokens."""
    with open(path, encoding="utf-8") as f:
        doc = parse_yaml(f.read(), rel(path))
    if not isinstance(doc, dict) or not isinstance(doc.get("models"), list):
        raise YamlError(f"{rel(path)}: no 'models' list")
    prices = {}
    for k, m in enumerate(doc["models"]):
        where = f"{rel(path)}: models[{k}]"
        if not isinstance(m, dict) or not isinstance(m.get("id"), str) or not isinstance(m.get("provider"), str):
            raise YamlError(f"{where}: needs string 'id' and 'provider'")
        p = m.get("price_per_mtok_usd")
        keys = ("input", "cached_input", "cache_write", "output")
        if not isinstance(p, dict) or any(not isinstance(p.get(x), (int, float)) or isinstance(p.get(x), bool) for x in keys):
            raise YamlError(f"{where}: price_per_mtok_usd needs numbers {', '.join(keys)}")
        prices[f"{m['provider']}/{m['id']}"] = {x: float(p[x]) for x in keys}
    return prices, doc.get("version")


# ---------------------------------------------------------------------------------------------
# Reading one trial
# ---------------------------------------------------------------------------------------------

def error_status(msg: dict) -> str:
    """HTTP status of a failed assistant message, from Pi's errorMessage text."""
    if msg.get("stopReason") == "aborted":
        return "aborted"
    text = msg.get("errorMessage") or ""
    try:
        outer = json.loads(text)
        code = (outer.get("error") or {}).get("code") if isinstance(outer, dict) else None
        if isinstance(code, int):
            return str(code)
    except (json.JSONDecodeError, AttributeError):
        pass
    m = re.search(r'"code"\s*:\s*(\d{3})\b', text) or re.search(r"\b([45]\d\d)\b", text)
    return m.group(1) if m else "unknown"


def read_jsonl(path: str):
    out, bad = [], 0
    with open(path, encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            try:
                out.append(json.loads(line))
            except json.JSONDecodeError:
                bad += 1
    return out, bad


class Trial:
    def __init__(self, config: str, trial_dir: str, result: dict, prices: dict):
        self.config = config
        self.dir = trial_dir
        self.flags: list[str] = []
        self.task_id = str(result.get("task_name", "")).split("/", 1)[-1]
        self.trial_name = result.get("trial_name") or os.path.basename(trial_dir)
        self.agent = ((result.get("config") or {}).get("agent") or {}).get("name") or (result.get("agent_info") or {}).get("name")
        self.label = ""
        self.status = ""
        self.reason = ""
        self.f_result = os.path.join(trial_dir, "result.json")
        self.f_reward = os.path.join(trial_dir, "verifier", "reward.txt")
        self.f_trace = os.path.join(trial_dir, "agent", "router", "trace.jsonl")
        sessions = sorted(glob.glob(os.path.join(trial_dir, "agent", "pi", "sessions", "*.jsonl")))
        pitxt = os.path.join(trial_dir, "agent", "pi.txt")
        self.f_calls = sessions if sessions else ([pitxt] if os.path.exists(pitxt) else [])
        self.calls_source = "session" if sessions else ("pi.txt" if self.f_calls else None)
        self._wall(result)
        self._reward()
        self._calls(prices)
        self._trace()
        self._harbor_check(result)

    # -- J: result.json
    def _wall(self, result: dict):
        self.started = self.wall_s = None
        self.exception_type = None
        try:
            s, e = result.get("started_at"), result.get("finished_at")
            if s:
                self.started = parse_time(s)
            if s and e:
                self.wall_s = (parse_time(e) - parse_time(s)).total_seconds()
            else:
                self.flags.append(f"no started_at/finished_at in {rel(self.f_result)}")
        except ValueError as err:
            self.flags.append(f"{rel(self.f_result)}: {err}")
        if result.get("exception_info"):
            exc = result["exception_info"]
            kind = exc.get("exception_type") if isinstance(exc, dict) else None
            self.exception_type = kind or "unknown"
            self.flags.append(f"Harbor exception {kind or ''} in {rel(self.f_result)}".replace("  ", " "))

    # -- R: reward.txt
    def _reward(self):
        self.reward = None
        if not os.path.exists(self.f_reward):
            self.flags.append(f"no reward file ({rel(self.f_reward)} missing)")
            return
        text = open(self.f_reward, encoding="utf-8").read().strip()
        try:
            self.reward = float(text)
        except ValueError:
            self.flags.append(f"{rel(self.f_reward)}: not a number: {text[:40]!r}")

    # -- S: Pi session (or pi.txt)
    def _calls(self, prices: dict):
        self.ok = self.failed = 0
        self.errors: dict[str, int] = {}
        self.last_assistant: dict | None = None
        self.tok = {"input": 0, "cacheRead": 0, "cacheWrite": 0, "output": 0}
        self.cost = {"uncached": 0.0, "cached": 0.0, "output": 0.0}
        self.cost_known = True
        self.models: dict[str, int] = {}
        self.session_latencies: list[float] = []
        if not self.f_calls:
            self.flags.append("no Pi session file and no agent/pi.txt: calls and tokens unknown")
            self.cost_known = False
            return
        unpriced = set()
        for path in self.f_calls:
            records, bad = read_jsonl(path)
            if bad:
                self.flags.append(f"{rel(path)}: {bad} line(s) not JSON, skipped")
            for r in records:
                if self.calls_source == "session":
                    if r.get("type") != "message":
                        continue
                    msg, entry_ts = r.get("message") or {}, r.get("timestamp")
                else:
                    if r.get("type") != "message_end":
                        continue
                    msg, entry_ts = r.get("message") or {}, None
                if msg.get("role") != "assistant":
                    continue
                self.last_assistant = msg
                if msg.get("stopReason") in ("error", "aborted"):
                    self.failed += 1
                    st = error_status(msg)
                    self.errors[st] = self.errors.get(st, 0) + 1
                    continue
                self.ok += 1
                u = msg.get("usage") or {}
                t = {k: int(u.get(k) or 0) for k in self.tok}
                for k in self.tok:
                    self.tok[k] += t[k]
                model = f"{msg.get('provider')}/{msg.get('model')}"
                self.models[model] = self.models.get(model, 0) + 1
                p = prices.get(model)
                if p is None:
                    unpriced.add(model)
                else:
                    self.cost["uncached"] += (t["input"] * p["input"] + t["cacheWrite"] * p["cache_write"]) / 1e6
                    self.cost["cached"] += t["cacheRead"] * p["cached_input"] / 1e6
                    self.cost["output"] += t["output"] * p["output"] / 1e6
                if entry_ts and isinstance(msg.get("timestamp"), (int, float)):
                    try:
                        start = dt.datetime.fromtimestamp(msg["timestamp"] / 1000, dt.timezone.utc)
                        self.session_latencies.append((parse_time(entry_ts) - start).total_seconds())
                    except ValueError:
                        pass
        if unpriced:
            self.cost_known = False
            self.flags.append(f"model(s) not in the policy, cost not computed: {', '.join(sorted(unpriced))}")
        if self.calls_source == "pi.txt":
            self.flags.append("no Pi session file; calls read from agent/pi.txt (no latency fallback)")

    @property
    def prompt(self) -> int:
        return self.tok["input"] + self.tok["cacheRead"] + self.tok["cacheWrite"]

    @property
    def hit_rate(self):
        return self.tok["cacheRead"] / self.prompt if self.prompt else None

    @property
    def cost_total(self):
        return sum(self.cost.values()) if self.cost_known else None

    # -- X: router trace
    def _trace(self):
        self.has_trace = os.path.exists(self.f_trace)
        self.plugin_loaded = False
        self.plugin: dict = {}
        self.routing_off = False
        self.switches = None
        self.trace_latencies: list[float] = []
        self.trace_errors: dict[str, int] = {}
        self.task_end_status: str | None = None
        self.last_trace_error: dict | None = None
        if not self.has_trace:
            return
        records, bad = read_jsonl(self.f_trace)
        if bad:
            self.flags.append(f"{rel(self.f_trace)}: {bad} line(s) not JSON, skipped")
        self.switches = 0
        finished = 0
        for r in records:
            t = r.get("type")
            if t == "plugin_loaded":
                if self.plugin_loaded:
                    self.flags.append(f"more than one plugin_loaded line in {rel(self.f_trace)}; the first is used")
                else:
                    self.plugin = r
                self.plugin_loaded = True
            elif t == "routing_off":
                self.routing_off = True
            elif t == "load_error":
                self.flags.append(f"plugin load_error in {rel(self.f_trace)}: {'; '.join(r.get('problems') or [])}")
            elif t == "decision":
                if (r.get("applied") or {}).get("set_model") == "ok":
                    self.switches += 1
                if r.get("call_state") == "finished":
                    finished += 1
                    if isinstance(r.get("latency_ms"), (int, float)):
                        self.trace_latencies.append(r["latency_ms"] / 1000)
            elif t == "usage":
                finished += 1
                if isinstance(r.get("latency_ms"), (int, float)):
                    self.trace_latencies.append(r["latency_ms"] / 1000)
            elif t == "provider_error":
                st = str(r.get("http_status")) if r.get("http_status") is not None else "unknown"
                self.trace_errors[st] = self.trace_errors.get(st, 0) + 1
                self.last_trace_error = r
            elif t == "task_end":
                outcome = r.get("outcome") or {}
                if isinstance(outcome.get("pi_status"), str):
                    self.task_end_status = outcome["pi_status"]
        if finished != self.ok:
            self.flags.append(f"trace has {finished} finished call(s), Pi's session {self.ok} ({rel(self.f_trace)})")
        if sum(self.trace_errors.values()) != self.failed:
            self.flags.append(f"trace has {sum(self.trace_errors.values())} provider_error line(s), Pi's session {self.failed} failed call(s)")

    @property
    def latencies(self):
        return (self.trace_latencies, "X") if self.has_trace else (self.session_latencies, "S")

    @property
    def provider_errors_text(self) -> str:
        if self.calls_source is None:
            return "unknown"
        if not self.errors:
            return "none"
        return ", ".join(f"{s} x{n}" for s, n in sorted(self.errors.items()))

    @property
    def ended_by(self) -> str:
        msg = self.last_assistant
        stop = msg.get("stopReason") if msg else None
        if self.task_end_status == "completed" or (stop not in (None, "error", "aborted") and self.task_end_status != "error"):
            return "completed"
        err_text = (msg.get("errorMessage") if msg else None) or ((self.last_trace_error or {}).get("message") or "")
        if "GenerateContentInputTokensPerModelPerMinute-FreeTier" in err_text or "generate_content_free_tier_input_token_count" in err_text:
            return "Google 429 input-tokens-per-minute"
        if "free-models-per-day" in err_text:
            label = "quota-limited (0 successful calls)" if self.ok == 0 else f"quota-limited after {self.ok} calls"
            return f"OpenRouter daily-limit 429 — {label}"
        if stop == "aborted" or self.task_end_status == "aborted":
            return "other (aborted)"
        if self.exception_type:
            return f"other (Harbor {self.exception_type})"
        if msg and stop == "error":
            return f"other (error {error_status(msg)})"
        return "other (unknown)"

    # -- cross-check with Harbor's own totals (J)
    def _harbor_check(self, result: dict):
        ar = result.get("agent_result") or {}
        pairs = (("n_input_tokens", self.prompt), ("n_cache_tokens", self.tok["cacheRead"]), ("n_output_tokens", self.tok["output"]))
        diffs = [f"{k} {ar.get(k)} vs {v}" for k, v in pairs if ar.get(k) is not None and ar.get(k) != v]
        if diffs:
            self.flags.append(f"Harbor's totals differ from Pi's session ({rel(self.f_result)}): {'; '.join(diffs)}")


def find_trials(config: str, root: str, prices: dict) -> list:
    trials = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames.sort()
        if "result.json" not in filenames:
            continue
        try:
            with open(os.path.join(dirpath, "result.json"), encoding="utf-8") as f:
                result = json.load(f)
        except (OSError, json.JSONDecodeError):
            continue
        if isinstance(result, dict) and "task_name" in result and "trial_name" in result:
            trials.append(Trial(config, dirpath, result, prices))
            dirnames[:] = []  # nothing below a trial dir is another trial
    return trials


def read_heldout(path: str) -> list:
    ids = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            m = re.match(r"\s*\d+\.\s+([A-Za-z0-9_.\-]+)\s*:", line)
            if m:
                ids.append(m.group(1))
    return ids


# ---------------------------------------------------------------------------------------------
# Choosing attempts (never by reward)
# ---------------------------------------------------------------------------------------------

def zero_call_reason(t: Trial) -> str:
    parts = ["0 successful LLM calls"]
    if t.exception_type:
        parts.append(f"Harbor exception {t.exception_type} [J]")
    if t.errors:
        parts.append("provider errors only: " + ", ".join(f"{s} x{n}" for s, n in sorted(t.errors.items())) + " [S]")
    if t.calls_source is None:
        parts.append("no Pi log")
    if t.agent == "oracle":
        parts.append("agent is oracle (makes no LLM calls)")
    return "; ".join(parts)


def no_success_marker(t: Trial) -> str:
    """'no successful call: <category> (<details>)' for an attempt with 0 successful LLM calls."""
    errs = dict(t.errors)
    for s, n in t.trace_errors.items():
        errs.setdefault(s, n)
    if "429" in errs:
        category = "quota"
    elif errs:
        category = "provider error"
    else:
        category = "infra"
    detail = zero_call_reason(t).replace("0 successful LLM calls; ", "").replace("0 successful LLM calls", "")
    return f"no successful call: {category}" + (f" ({detail})" if detail else "")


def choose_attempts(name: str, trials: list, heldout: list) -> dict:
    """Label every attempt, set its status and reason; return {held-out task id: counted attempt}."""
    order = sorted(trials, key=lambda t: (t.task_id, t.started or MIN_TIME, t.dir))
    for i, t in enumerate(order, 1):
        t.label = f"{name}-a{i}"
    counted = {}
    for t in order:
        if t.task_id not in heldout:
            t.status, t.reason = "excluded", f"task not in HELDOUT.md ({t.ok} successful LLM call(s))"
        elif t.ok >= 1 and t.task_id not in counted:
            counted[t.task_id] = t
            t.status, t.reason = "counted", f"first attempt with a successful LLM call ({t.ok} ok, {t.failed} failed) [S]"
        elif t.ok >= 1:
            t.status, t.reason = "not counted", f"a successful earlier attempt is counted ({counted[t.task_id].label})"
        else:
            t.status, t.reason = "not counted, may be rerun", zero_call_reason(t)
    return counted


def plugin_violations(t: Trial, routing_config: bool) -> list:
    where = rel(t.f_trace)
    if not t.has_trace:
        return [f"no router trace ({where} absent), so no plugin_loaded line"]
    out = []
    if not t.plugin_loaded:
        out.append(f"no plugin_loaded line in {where}")
    routing = t.plugin.get("routing")
    if routing_config:
        if t.routing_off:
            out.append(f"routing_off line in {where}, but this config must route")
        if routing == "off":
            out.append(f"plugin_loaded says routing off in {where}, but this config must route")
    else:
        if not t.routing_off:
            out.append(f"no routing_off line in {where} (a pinned config must record usage with routing off)")
        if routing == "on":
            out.append(f"plugin_loaded says routing on in {where}, but this is a pinned config")
    return out


# ---------------------------------------------------------------------------------------------
# Report
# ---------------------------------------------------------------------------------------------

SPLIT_KEYS = ("uncached", "cached", "output")

TASK_HEADER = (
    "| id | attempt | reward [R] | calls ok / failed [S] | provider errors [S] | ended by [S,X] | uncached input [S] | cache read [S] | cache write [S] "
    "| output [S] | prompt [S] | cache hit [S] | ref. cost uncached in [S,P] | ref. cost cached in [S,P] "
    "| ref. cost output [S,P] | ref. cost total [S,P] | median latency/call [X or S] | wall [J] | switches [X] |"
)
TASK_SEP = "|" + "---|" * (TASK_HEADER.count("|") - 1)


def fmt_split(c) -> str:
    if c is None:
        return "n/a"
    return " / ".join(fmt_usd(c[k]) for k in SPLIT_KEYS) + f" / **{fmt_usd(sum(c.values()))}**"


def task_row(t: Trial, marker: str | None = None) -> str:
    """One attempt. With a marker, the attempt had no successful call: it is shown and scored reward 0."""
    lats, src = t.latencies
    c = t.cost if t.cost_known else None
    have = t.calls_source is not None
    tok = lambda k: fmt_int(t.tok[k]) if have else "unknown"
    if marker:
        reward = "0 (scored)" + ("" if t.reward is None else f"; reward.txt {t.reward:g}")
    else:
        reward = "none" if t.reward is None else f"{t.reward:g}"
    cells = [
        t.task_id,
        f"{t.label}, last attempt: **{marker}**" if marker else t.label,
        reward,
        f"{t.ok} / {t.failed}" if have else "unknown (no Pi log)",
        t.provider_errors_text,
        t.ended_by,
        tok("input"),
        tok("cacheRead"),
        tok("cacheWrite"),
        tok("output"),
        fmt_int(t.prompt) if have else "unknown",
        fmt_pct(t.hit_rate),
        fmt_usd(c["uncached"] if c else None),
        fmt_usd(c["cached"] if c else None),
        fmt_usd(c["output"] if c else None),
        fmt_usd(t.cost_total),
        f"{fmt_s(median(lats))} ({src}, n={len(lats)})",
        fmt_s(t.wall_s),
        "n/a (no trace)" if t.switches is None else str(t.switches),
    ]
    return "| " + " | ".join(cells) + " |"


def sources_line(t: Trial, policy: str) -> str:
    calls = ", ".join(rel(p) for p in t.f_calls) or "none"
    trace = rel(t.f_trace) if t.has_trace else f"absent ({rel(t.f_trace)})"
    reward = rel(t.f_reward) if os.path.exists(t.f_reward) else f"absent ({rel(t.f_reward)})"
    return f"- **{t.label}**: R = `{reward}`; S = `{calls}`; X = `{trace}`; J = `{rel(t.f_result)}`; P = `{policy}`"


def no_run_row(task_id: str) -> str:
    n = TASK_HEADER.count("|") - 1
    cells = [task_id, "none: **no successful call: no run** (no attempt found)", "0 (scored)"] + ["-"] * (n - 3)
    return "| " + " | ".join(cells) + " |"


def task_table(entries: list, policy: str) -> list:
    """entries: Trial, (Trial, marker) for an attempt with no successful call, or a task id string for no run."""
    out = [TASK_HEADER, TASK_SEP]
    shown = []
    for e in entries:
        if isinstance(e, str):
            out.append(no_run_row(e))
        elif isinstance(e, tuple):
            out.append(task_row(*e))
            shown.append(e[0])
        else:
            out.append(task_row(e))
            shown.append(e)
    out += ["", "Sources:"]
    for t in shown:
        out.append(sources_line(t, policy))
        if t.models:
            out.append(f"  - models that answered [S]: {', '.join(f'{m} x{n}' for m, n in sorted(t.models.items()))}")
    if len(shown) < len(entries):
        out.append("- no run: no trial folder for that id in this config")
    return out


def attempts_table(trials: list) -> list:
    out = [
        "| attempt | config | task | agent [J] | started [J] | LLM calls ok / failed [S] | reward [R] (never used to choose) "
        "| plugin_loaded: routing, plugin / policy version [X] | routing_off line [X] | status | reason | trial dir |",
        "|---|---|---|---|---|---|---|---|---|---|---|---|",
    ]
    for t in trials:
        if t.plugin_loaded:
            pl = f"yes: {t.plugin.get('routing', '?')}, {t.plugin.get('plugin_version', '?')} / {t.plugin.get('policy_version', '?')}"
        else:
            pl = "no (trace absent)" if not t.has_trace else "no"
        out.append("| " + " | ".join([
            t.label,
            t.config,
            t.task_id,
            t.agent or "?",
            t.started.strftime("%Y-%m-%d %H:%M:%SZ") if t.started else "?",
            f"{t.ok} / {t.failed}" if t.calls_source else "unknown (no Pi log)",
            "none" if t.reward is None else f"{t.reward:g}",
            pl,
            ("yes" if t.routing_off else "no") if t.has_trace else "n/a (no trace)",
            t.status,
            t.reason,
            f"`{rel(t.dir)}`",
        ]) + " |")
    return out


def build(args) -> str:
    heldout_path = repo_path(args.heldout)
    policy_path = repo_path(args.policy)
    heldout = read_heldout(heldout_path)
    if not heldout:
        raise SystemExit(f"error: no held-out ids found in {rel(heldout_path)}")
    prices, prices_version = load_prices(policy_path)
    routing_config = args.routing_config

    configs = []
    for spec in args.config or DEFAULT_CONFIGS:
        if "=" not in spec:
            raise SystemExit(f"error: --config needs NAME=DIR, got {spec!r}")
        name, d = spec.split("=", 1)
        configs.append((name, repo_path(d)))

    policy_rel = rel(policy_path)
    L = [
        "# Results",
        "",
        "Held-out runs used plugin tag `best-heldout-v5` (`e839c03`, policy version 5); 5 tasks × 1 trial each; free tiers ($0.00 actual spend). "
        "Per the tutor's ruling, these original held-out runs are the graded result. "
        "The `/route` and sub-task demo (plugin `0.6.0`) is not a graded row.",
        "",
        f"Generated by `eval/results.py` on {dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%d %H:%M UTC')}. "
        f"Held-out ids: {len(heldout)}, from `{rel(heldout_path)}`. Prices: `{policy_rel}` (policy version {prices_version}). "
        f"Configs: {', '.join(f'{n} = `{rel(d)}`' for n, d in configs)}. Routing config: {routing_config}; every other config is pinned.",
        "",
        "## Method",
        "",
        "- " + ATTEMPT_RULE,
        "- " + ACTUAL_SPEND + " Every cost below is the **reference cost**: Pi's reported tokens priced at the "
        f"published prices in `{policy_rel}`, split into uncached input / cached input / output.",
    ]
    L += ["- " + m for m in METHOD]
    L += [
        "- Source letters: R = verifier/reward.txt, S = Pi session (agent/pi/sessions/*.jsonl), "
        "X = router trace (agent/router/trace.jsonl), J = trial result.json, P = policy prices. "
        "Each table lists the exact files under it.",
        "",
        f"## Prices [P: `{policy_rel}`], USD per 1M tokens",
        "",
        "| model | input | cached input | cache write | output |",
        "|---|---|---|---|---|",
    ]
    for m, p in prices.items():
        L.append(f"| {m} | {p['input']:g} | {p['cached_input']:g} | {p['cache_write']:g} | {p['output']:g} |")
    L.append("")

    flags, all_attempts, summary_rows = [], [], []
    per_config = []
    for name, d in configs:
        if not os.path.isdir(d):
            flags.append(f"config **{name}**: no run folder (`{rel(d)}` missing)")
            trials = []
        else:
            trials = find_trials(name, d, prices)
            if not trials:
                flags.append(f"config **{name}**: no trial in `{rel(d)}`")
        counted = choose_attempts(name, trials, heldout)
        trials.sort(key=lambda t: int(t.label.rsplit("-a", 1)[1]))
        all_attempts += trials
        per_config.append((name, d, trials, counted))

    for name, d, trials, counted in per_config:
        L.append(f"## Config {name} (`{rel(d)}`): one row per held-out id")
        L.append("")
        rows = [counted[i] for i in heldout if i in counted]
        entries = []
        for i in heldout:
            if i in counted:
                entries.append(counted[i])
                continue
            tried = [t for t in trials if t.task_id == i]
            if tried:
                last = max(tried, key=lambda t: (t.started or MIN_TIME, t.dir))
                marker = no_success_marker(last)
                last.status = "not counted, shown scored 0, may be rerun"
                entries.append((last, marker))
                flags.append(f"config **{name}**, `{i}`: {len(tried)} attempt(s), none with a successful LLM call "
                             f"({', '.join(t.label for t in tried)}); shown as {last.label} scored 0 ({marker}); rerun")
            else:
                entries.append(i)
                flags.append(f"config **{name}**: no run for held-out id `{i}`; shown as no run, scored 0")
        L.extend(task_table(entries, policy_rel))
        missing = [i for i in heldout if i not in counted]
        if missing:
            L += ["", f"No counted attempt (scored 0, not in the per-config costs and medians): "
                      f"{', '.join(f'`{i}`' for i in missing)}"]
        L.append("")

        passed = sum(1 for t in rows if t.reward is not None and t.reward >= 1)
        known = bool(rows) and all(t.cost_known for t in rows)
        tot = {k: sum(t.cost[k] for t in rows) for k in SPLIT_KEYS} if known else None
        lat_all, lat_src = [], set()
        for t in rows:
            lats, src = t.latencies
            lat_all += lats
            if lats:
                lat_src.add(src)
        summary_rows.append((name, rows, passed, tot, lat_all, lat_src))

        # flags for every attempt of this config (counted or not)
        is_routing = name == routing_config
        for t in trials:
            where = f"config **{name}**, {t.label} `{t.task_id}` ({t.status})"
            for v in plugin_violations(t, is_routing):
                flags.append(f"{where}: plugin check: {v}")
            if t.errors:
                errs = ", ".join(f"{s} x{n}" for s, n in sorted(t.errors.items()))
                flags.append(f"{where}: provider errors {errs} [S: {', '.join(rel(p) for p in t.f_calls)}]")
            if t.status == "counted" and t.plugin_loaded and t.plugin.get("policy_version") != prices_version:
                flags.append(f"{where}: ran with policy version {t.plugin.get('policy_version')} [X: {rel(t.f_trace)}], "
                             f"reference prices are from version {prices_version} [P: {policy_rel}]")
            for f in t.flags:
                flags.append(f"{where}: {f}")

        if is_routing:
            versions = {}
            for t in trials:
                if t.plugin_loaded:
                    versions.setdefault(t.plugin.get("policy_version"), []).append(t)
            if len(versions) > 1:
                top = max(len(v) for v in versions.values())
                common = [v for v, ts in versions.items() if len(ts) == top]
                dist = ", ".join(f"version {v}: {len(ts)} run(s)" for v, ts in sorted(versions.items(), key=lambda x: str(x[0])))
                flags.append(f"config **{name}**: runs use different policy versions ({dist})")
                for v, ts in versions.items():
                    if len(common) == 1 and v == common[0]:
                        continue
                    for t in ts:
                        flags.append(f"config **{name}**, {t.label} `{t.task_id}`: policy version {v} differs from the others "
                                     f"[X: {rel(t.f_trace)}]")

    L.append("## Per config")
    L.append("")
    L.append("| config | passed / total [R] | counted attempts | actual spend | reference cost, all counted tasks: "
             "uncached in / cached in / output / **total** [S,P] | reference cost per passed task | median reference cost per task "
             "| median wall per task [J] | median latency per call | median cache hit per task [S] |")
    L.append("|---|---|---|---|---|---|---|---|---|---|")
    for name, rows, passed, tot, lat_all, lat_src in summary_rows:
        if tot is None:
            per_pass = "n/a" if rows else "n/a (no counted attempt)"
        elif passed == 0:
            per_pass = f"n/a (0 passed); config total reference cost {fmt_split(tot)}"
        else:
            per_pass = fmt_split({k: v / passed for k, v in tot.items()})
        L.append("| " + " | ".join([
            name,
            f"{passed} / {len(heldout)}",
            f"{len(rows)} / {len(heldout)}",
            "$0.00 (free tiers)",
            fmt_split(tot),
            per_pass,
            fmt_usd(median([t.cost_total for t in rows])) if rows else "n/a",
            fmt_s(median([t.wall_s for t in rows])),
            f"{fmt_s(median(lat_all))} ({'+'.join(sorted(lat_src)) or '-'}, n={len(lat_all)})",
            fmt_pct(median([t.hit_rate for t in rows])),
        ]) + " |")
    L.append("")
    L.append("Every per-config number is computed from that config's counted attempts above, whose files are listed under "
             "each table. Total is the held-out count from HELDOUT.md; a held-out id with no counted attempt counts as not passed. "
             "Sample size is n=5 tasks (1 trial each); no statistical significance claims are made.")
    L.append("")

    L.append("## Flags")
    L.append("")
    if flags:
        L.extend(f"- {f}" for f in flags)
    else:
        L.append("None.")
    L.append("")

    L.append("## Attempts (every trial found, with the reason it was or wasn't counted)")
    L.append("")
    if all_attempts:
        L.extend(attempts_table(all_attempts))
    else:
        L.append("None.")
    L.append("")

    excluded = [t for t in all_attempts if t.status == "excluded"]
    L.append("## Excluded runs (task not in HELDOUT.md; not counted anywhere above)")
    L.append("")
    if excluded:
        L.extend(task_table(excluded, policy_rel))
    else:
        L.append("None.")
    L.append("")
    return "\n".join(L)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--config", action="append", metavar="NAME=DIR",
                    help=f"a config and its run folder; repeatable (default: {' '.join(DEFAULT_CONFIGS)})")
    ap.add_argument("--heldout", default="HELDOUT.md")
    ap.add_argument("--policy", default="policy/policy.yaml")
    ap.add_argument("--routing-config", default=DEFAULT_ROUTING_CONFIG,
                    help="the config whose runs route (no routing_off line); every other config is pinned and "
                         "must have one (default: Best)")
    ap.add_argument("-o", "--out", help="write here instead of stdout")
    args = ap.parse_args(argv)
    try:
        text = build(args)
    except (OSError, YamlError) as e:
        print(f"error: {e}", file=sys.stderr)
        return 1
    if args.out:
        with open(repo_path(args.out), "w", encoding="utf-8") as f:
            f.write(text + "\n")
        print(f"wrote {rel(repo_path(args.out))}", file=sys.stderr)
    else:
        print(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
