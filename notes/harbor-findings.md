# Harbor findings (read from installed source)

- **Harbor version:** `0.28.0` (`pip install harbor` into a throwaway venv on the Mac; `harbor --version` → `0.28.0`; `Requires-Python: >=3.12` from `harbor-0.28.0.dist-info/METADATA`).
- **Pi version pinned:** `@earendil-works/pi-coding-agent@1.8.0` (`npm view @earendil-works/pi-coding-agent version` → `1.8.0`, published 2026-12-03).
- Read on 2026-12-07. Nothing was run except `--help`, `--print-config`, and in-process Python calls of adapter methods against a fake environment (no Docker, no Pi, no trial).
- Paths below are relative to `site-packages/` of that install. Line numbers are for harbor 0.28.0.

---

## a. Pi agent adapter: `harbor/agents/installed/pi.py`

### Package name and version pinning: **pinning is supported**

| What | Where | Excerpt |
|---|---|---|
| Package names | `pi.py:46-48` | `_CURRENT_PI_PACKAGE = "@earendil-works/pi-coding-agent"`, `_LEGACY_PI_PACKAGE = "@mariozechner/pi-coding-agent"`, `_PI_PACKAGE_RENAME_VERSION = Version("0.74.0")` |
| Legacy name only for versions < 0.74.0 | `pi.py:208-215` | `if Version(self._version) < _PI_PACKAGE_RENAME_VERSION: return _LEGACY_PI_PACKAGE` |
| Install command | `pi.py:263-282` | `version_spec = f"@{install_version}" if install_version else "@latest"` (264) … `npm install -g --ignore-scripts {package_name}{version_spec}` (278), after `nvm_node_install_snippet()` (277), then `pi --version` (280) |
| Where `_version` comes from | `harbor/agents/installed/base.py:729-737` | `if isinstance(self.options, InstalledAgentOptions): version = self.options.version` … `self._version = version` |
| CLI surface | `harbor agent schema pi` | `version  string \| null  null  Agent CLI version to install. Omit for latest…` |
| How to pass it | `harbor run --help` | `--ak,--agent-kwarg <list[str]> Agent key=value option. Repeatable. See harbor agent schema <name>.` → **`--ak version=1.8.0`** |

Verified in-process: `AgentFactory.create_agent_from_config(AgentConfig(name="pi", kwargs={"version": "1.8.0"}, ...))` gives `_version == "1.8.0"`. Calling `install()` against a fake environment produced `npm install -g --ignore-scripts @earendil-works/pi-coding-agent@1.8.0 && pi --version`. **Without `version`, Harbor installs `@latest` (unpinned).**

Caveats in the same file:
- `pi.py:57-59, 228-242`: if a task declares MCP servers, Pi must be in `>=0.84.1,<0.86.0`, so 1.8.0 would raise. All 860 swe-rebench-leaderboard tasks have `mcp_servers: []` (registry metadata), so this doesn't apply.
- `pi.py:201-202`: `get_version_command` → `. ~/.nvm/nvm.sh; pi --version`. `installed/base.py:1206-1212` raises `Requested version …, but the environment provides …` on mismatch, which only applies when skip_install is used.

### `-m` model format

| What | Where | Excerpt |
|---|---|---|
| Required shape | `pi.py:484-486` | `raise ValueError("Model name must be in the format provider/model_name")`; `provider, model_id = self._parse_model_name(self.model_name)` |
| Parser | `harbor/agents/agent_auth_resolution.py:324-341` | `parse_model_name` → `litellm.get_llm_provider(model=model_name)`; on failure returns `(None, model_name)`; with `skip_model_parsing` returns `("harbor-skip-parsing", model_name)` |
| Alias `google` → `gemini` | `agent_auth_resolution.py:305-317` | `"google": "gemini",` (312) |
| CLI args passed to Pi | `pi.py:522-527` | `provider_arg = "" if provider is None or (self.skip_model_parsing and models_json is None) else f"--provider {shlex.quote(provider)} "`; `model_args = f"{provider_arg}--model {shlex.quote(model_id)} "` |
| Pi command | `pi.py:568-571` | `pi --print --mode json --session-dir … {model_args}` |
| Gemini default API format | `pi.py:134-136` | `"gemini": ModelApiFormat.GOOGLE_GENERATE_CONTENT` |

In-process results (`Pi(...).run()` against a fake environment, dummy key):

| `-m` value | Pi receives | Works with Pi 1.8.0? |
|---|---|---|
| `gemini/gemini-2.5-flash-lite` (default parsing) | `--provider gemini --model gemini-2.5-flash-lite` | **No.** Pi 1.8.0 has no provider named `gemini` |
| `google/gemini-2.5-flash-lite` (default parsing) | litellm can't parse it, so provider is None: `--model google/gemini-2.5-flash-lite`, but **no key is forwarded** (env `[]`) | Only if the key is passed via `--ae` |
| `gemini-2.5-flash-lite` (bare) | litellm picks `vertex_ai`: `--provider vertex_ai …` | No |
| **`google/gemini-2.5-flash-lite` + `--sm`** | `--model google/gemini-2.5-flash-lite` (no `--provider`) | **Yes.** Pi parses the `provider/` prefix itself |

Evidence from Pi (read from npm tarballs downloaded with `npm pack`; nothing executed):
- `@earendil-works/pi-ai@1.8.0`, `dist/models.generated.js`: the provider map has `"google"` and `"google-vertex"`, **no `"gemini"`**.
- `@earendil-works/pi-ai@1.8.0`, `dist/env-api-keys.js:88`: `google: "GEMINI_API_KEY",`.
- `@earendil-works/pi-coding-agent@1.8.0`, `dist/core/model-resolver.js:322-330`: `--provider` must match a known provider, otherwise ``error: `Unknown provider "${cliProvider}"...` ``. Lines 85-94 (`resolveModelReference`): `splitProviderPrefix(text, pool)` handles `--model provider/id`.
- `@earendil-works/pi-ai@1.8.0`, `dist/providers/data/google.json`: Flash-Lite models are `gemini-2.5-flash-lite` (in $0.10 / out $0.40 per Mtok), `gemini-3.1-flash-lite` (0.25/1.5), `gemini-3.5-flash-lite` (0.3/2.5), `gemini-flash-lite-latest` (0.25/1.5). **Cheapest: `gemini-2.5-flash-lite`.**

`--sm` is a hidden flag (not in `harbor run --help`): `harbor/cli/jobs.py:669-678`
```python
    skip_model_parsing: Annotated[
        bool,
        Option(
            "--skip-model-parsing-and-provider-mapping",
            "--sm",
            help="Pass the model string unchanged and skip provider credential and endpoint mapping.",
            rich_help_panel="Agent",
            hidden=True,
```
It's applied at `cli/jobs.py:1728-1730` (`agent["skip_model_parsing"] = True`). The `harbor agent auth pi` output also refers to it: "Harbor provider defaults (bypassed by --skip-model-parsing-and-provider-mapping)".

**Format used in `scripts/smoke.sh`: `-m google/gemini-2.5-flash-lite --sm` plus `--ae 'GEMINI_API_KEY=${GEMINI_API_KEY}'`.**

### Env vars forwarded for API keys

| What | Where | Excerpt |
|---|---|---|
| Pi's own fallback key/URL names | `pi.py:138-141` | `api_key_candidate_names=["OPENAI_API_KEY"]`, `base_url_candidate_names=["OPENAI_BASE_URL", "OPENAI_API_BASE"]` |
| Gemini provider key names | `agent_auth_resolution.py:119-140` | `"GOOGLE_API_KEY", "GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY"`; extra env `GOOGLE_APPLICATION_CREDENTIALS, GOOGLE_CLOUD_PROJECT, GOOGLE_CLOUD_LOCATION, GOOGLE_GENAI_USE_VERTEXAI` |
| Key forwarded under the name it was found as | `agent_auth_resolution.py:773-787` | `key_destination = key_source if key_source in provider_key_names else provider_key_names[0]`; `env[key_destination] = api_key` |
| Provider extra env forwarded if set | `agent_auth_resolution.py:812-816` | `for name in provider_spec.extra_env_names: … env[name] = resolved[1]` |
| Anthropic OAuth | `pi.py:490-493` | forwards `ANTHROPIC_OAUTH_TOKEN` when provider is `anthropic` |
| Env passed to Pi exec | `pi.py:489, 582` | `env = dict(access.env)` … `env=env` |
| Agent overlay env (`--ae`) | `harbor/agents/factory.py:292`; `harbor/trial/trial.py:733, 764, 1929` | `extra_env = resolve_env_vars(config.env)`; `with self.agent_environment.scoped_exec_env(self.agent.extra_env)` |
| `${VAR}` templates | `harbor/utils/env.py:162-199` | `Templates like "${VAR_NAME}" are replaced with values from os.environ.` |
| Log masking | `harbor/agents/installed/base.py:1063-1072`; `harbor/utils/env.py:51` | exec log redacts keys where `is_sensitive_env_key(key)` |

In-process results:
- With default parsing and `-m gemini/…`, the forwarded env is `['GEMINI_API_KEY']`.
- With `--sm`, the provider spec is skipped, so **nothing is auto-forwarded**. The key must come from `--ae`.
- `--print-config` with `--ae 'GEMINI_API_KEY=${GEMINI_API_KEY}'` stores the literal template `"${GEMINI_API_KEY}"`. The secret value appeared 0 times in the output.

`harbor run --help`:
```
 --ae,--agent-env  <list[str]>  Agent environment variable as KEY=VALUE. Repeatable.
```

---

## b. `harbor run` flags: one task of `swe-rebench/swe-rebench-leaderboard`, concurrency

From `harbor run --help` (harbor 0.28.0):
```
 --dataset  -d  <str>  Dataset name@version (e.g., 'dataset@1.0')
 --task  -t  <str>  Run a single task from the registry (org/name)
 --include-task-name  -i  <list[str]>  Task name to include from dataset (supports glob patterns)
 --n-tasks  -l  <int>  Maximum number of tasks to run (applied after other filters)
 --n-concurrent  -n  <int>  Number of concurrent trials to run (default: 4)
 --agent  -a  [...|oracle|pi|...]  Agent to run, ...
 --model  -m  <list[str]>  Model name for the agent (can be used multiple times)
 --ak,--agent-kwarg  <list[str]>  Agent key=value option. Repeatable. See harbor agent schema <name>.
 --ae,--agent-env  <list[str]>  Agent environment variable as KEY=VALUE. Repeatable.
 --job-name  <str>  Name of the job (default: timestamp)
 --jobs-dir  -o  <path>  Directory to store job results (default: jobs)
 --print-config  <bool>  Print the resolved JobConfig JSON and exit.
```
Source locations in `harbor/cli/jobs.py`: `--job-name` 453, `-o/--jobs-dir` 462-463, `-n/--n-concurrent` 555-556, `-a/--agent` 609-610, `-m/--model` 635-636, `--sm` 669-678, `--ak` 682-683, `--ae` 732-733, `-d/--dataset` 1191-1192, `-t/--task` 1231-1232, `-i/--include-task-name` 1241-1242. `harbor run` is an alias of `harbor job start`: `harbor/cli/main.py:186-190`.

**One task by id:**
`harbor run -d swe-rebench/swe-rebench-leaderboard -i swe-rebench/<task_id> -n 1 ...`
- `-i` uses `fnmatch(task_id.get_name(), pattern)` against the **full `org/name`**: `harbor/models/job/config.py:126-145`. A bare `spulec__freezegun-582` won't match. Use `swe-rebench/spulec__freezegun-582`. `smoke.sh` adds the prefix.
- Alternative (not used): `-t swe-rebench/<task_id>` runs the task package straight from the registry, without going through the dataset (`cli/jobs.py:1996-1999`, `PackageReference.parse(task_ref)`).
- With `-d` and no `@version`, the ref is `"latest"` (seen in `--print-config`). Today latest = `sha256:ebe7444e313a0d8db94fa541139826eaebe2b0abcd4900c6f73e750494910dca`, 860 tasks. Pinning a dataset digest with `name@sha256:…` was **not verified**.

**Concurrency flag:** `-n / --n-concurrent` (JobConfig `n_concurrent_trials`, default 4). `--n-concurrent-agents` exists too ("Per-agent execution concurrency cap, at most --n-concurrent"). It isn't needed for one task.

---

## c. Output layout

Job dir = `<jobs_dir>/<job_name>` (`harbor/job.py:724-726`). `jobs_dir` defaults to `jobs` (`models/job/config.py:516`). `job_name` defaults to `datetime.now().strftime("%Y-%m-%d__%H-%M-%S")` (`models/job/config.py:513-515`). Trials are written directly under the job dir (`harbor/job.py:629`, `trials_dir=self.job_dir`; `harbor/trial/trial.py:185`, `TrialPaths(trial_dir=(config.trials_dir / config.trial_name))`).

```
runs/smoke/<job_name>/                  # -o runs/smoke --job-name <job_name>
├── config.json                         # job.py:734
├── lock.json                           # job.py:737-738, models/job/lock.py:35
├── job.log                             # job.py:730
├── result.json                         # job.py:742
└── <task_name[:32]>__<7-char id>/      # trial dir; models/trial/config.py:603-606
    ├── config.json                     # paths.py:193
    ├── lock.json                       # paths.py:197
    ├── result.json                     # paths.py:298 (docstring line 107 says "results.json"; code says result.json)
    ├── exception.txt                   # paths.py:305 (on failure)
    ├── trial.log                       # paths.py:312
    ├── agent/                          # paths.py:206, mounted at /logs/agent
    │   ├── pi.txt                      # pi.py:149, Pi JSONL output (message_update events filtered out)
    │   ├── pi/sessions/                # pi.py:151
    │   └── trajectory.json             # pi.py:150 (ATIF)
    ├── verifier/                       # paths.py:264, mounted at /logs/verifier
    │   ├── test-stdout.txt             # paths.py:271
    │   ├── test-stderr.txt             # paths.py:278
    │   ├── reward.txt                  # paths.py:285
    │   └── reward.json                 # paths.py:293
    └── artifacts/manifest.json         # paths.py:231, 254
```
(`paths.py` = `harbor/models/trial/paths.py`.) `workspace/` (paths.py:211) appears only with `--record`. `steps/` (paths.py:317) appears only for multi-step tasks; all 860 tasks have `steps: []`.

## Not found / not verified
- Whether `harbor run` asks an interactive confirmation on a first run: **not found** (only `-y/--yes` "Auto-confirm prompts, including diff execution, host environment access…" exists). `smoke.sh` doesn't pass `-y`.
- `-d name@sha256:…` pinning syntax: not verified.
- An end-to-end Pi + Gemini trial: **not run** (Mac rule). The `--sm` route is verified at the command-construction level only.
