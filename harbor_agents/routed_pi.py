"""Harbor's Pi adapter with the routing plugin loaded (Harbor 0.28.0, Pi 1.8.0).

Use:  PYTHONPATH=<repo root> harbor run --agent harbor_agents.routed_pi:RoutedPi ...
      (Harbor imports "module.path:ClassName" with importlib: harbor/utils/import_path.py:9-27,
      harbor/agents/factory.py:25-28, 141-155; the repo root must be on sys.path.)

What it adds to harbor.agents.installed.pi.Pi (pi.py:123; Pi overrides neither hook):
- configure() (installed/base.py:1173-1180, "uploading ... runner scripts"): uploads plugin/ (PLUGIN_FILES: src/,
  engines.config.yaml, engines.switchtest.yaml, package.json; no node_modules, no tests) and policy/ to REMOTE_ROOT with
  environment.upload_dir (environments/base.py:1202; Daytona packs one tarball and keeps file
  modes: environments/daytona/environment.py:2212-2237).
- build_cli_flags() (installed/base.py:901-903): appends "--extension <REMOTE_ROOT>/plugin/src/index.ts".
  Pi.run places cli_flags after Harbor's own --extension args, before the prompt (pi.py:529-531, 566-575).
- Pi retry settings, the same for every configuration: configure() merges
  {"retry": {"maxRetries": 5, "provider": {"maxRetries": 2}}} into the agent user's
  ${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/settings.json, keeping any other keys.
  Pi reads <agentDir>/settings.json (pi core/settings-manager.js:123, 228; agentDir from
  PI_CODING_AGENT_DIR, else ~/.pi/agent: config.js:492, 517-530). retry.maxRetries is the session retry
  (default 3, settings-defaults.js:17-25; used for 503 "high demand"; quota 429s are not retried there,
  retry.js:4-28). retry.provider.maxRetries is the per-request HTTP retry, 429 included (default 0;
  pi-ai utils/provider-retry.js:10-22, 77-99; google-shared.js:556, openai-completions.js:136-141).
  Harbor points Pi at /tmp/harbor-pi-agent instead only for a custom endpoint or MCP servers
  (installed/pi.py:495-507); these runs use neither. The plugin logs what Pi will read in its
  plugin_loaded trace line (pi_retry), so a missed file shows as "found": false.
- ROUTER_TASK_ID comes from `--ae` (scripts/run-config.sh passes the full task id). Harbor's trial
  name cuts the task name at 32 characters (models/trial/config.py:603-606), and 3 of the 5 held-out
  ids are longer, so the trial folder cannot give the id. It is used only as a cross-check: the agent
  log folder is <trials_dir>/<trial_name>/agent (trial/trial.py:185, 1378-1381), and a warning is
  logged if that trial name, without its "__<7 chars>" suffix, is not a prefix of ROUTER_TASK_ID.
  Without `--ae ROUTER_TASK_ID` the (possibly cut) trial-name prefix is used, with a warning.
  Extra env is applied to every exec of the agent's setup and run (agents/base.py:172;
  trial/trial.py:733, 764, 1929; installed/base.py:1053-1055).

- Working directory, the same for every configuration (A, B and Best): run() starts Pi in the task's
  repository, /testbed, when that folder exists and the agent user can enter it, and otherwise leaves
  the folder Harbor starts in. Harbor's Pi adapter passes no cwd to its exec (installed/pi.py:557-583),
  and Daytona then uses the task's environment.workdir, else the sandbox default
  (environments/daytona/environment.py:2337; the field: models/task/config.py:479-483). Daytona does
  not read the image's WORKDIR, as the kernel and ACA environments do
  (environments/definition.py:138-172, aca_sandbox.py:424, 645). The SWE tasks here keep the repo in
  /testbed (their solution/solve.sh and tests/test.sh cd there) and set no workdir, so without this
  Pi started in /root. Only exec_as_agent calls made during run() get the cwd (installed/base.py:1117-1128);
  install and configure are unchanged. An explicit cwd overrides a task workdir, so a task that sets one
  is logged with a warning. The plugin records the folder Pi started in (plugin_loaded "cwd").

The other ROUTER_* variables also come from `--ae` (one run = one configuration): ROUTER_POLICY,
ROUTER_ENGINE, ROUTER_TRACE_DIR (/logs/agent/router: Harbor downloads /logs/agent into the trial's
agent/ folder, models/trial/paths.py:40, trial/trial.py:818-824), ROUTER_OFF, and for smoke runs
only ROUTER_ENGINE_CONFIG (plugin/engines.switchtest.yaml, uploaded with the plugin) and
ROUTER_SUBTASK_DEMO (scripts/run-config.sh --subtask-demo).

Sub-tasks (plugin 0.6.0, routing on only): the plugin's subtask tool starts a child Pi in the same sandbox,
with the uploaded plugin loaded again (--extension EXTENSION) and ROUTER_TRACE_DIR=<trace dir>/subtasks/<n>,
so a child's trace is downloaded with the trial's agent/ folder like the parent's. Nothing here changes.
"""

from __future__ import annotations

import json
import re
import shlex
import shutil
import tempfile
from pathlib import Path, PurePosixPath
from typing import Any

from harbor.agents.installed.pi import Pi
from harbor.environments.base import BaseEnvironment
from harbor.models.agent.context import AgentContext

REPO_ROOT = Path(__file__).resolve().parent.parent
PLUGIN_DIR = REPO_ROOT / "plugin"
POLICY_DIR = REPO_ROOT / "policy"

REMOTE_ROOT = PurePosixPath("/opt/trp2-router")
REMOTE_PLUGIN = REMOTE_ROOT / "plugin"
REMOTE_POLICY = REMOTE_ROOT / "policy"
EXTENSION = REMOTE_PLUGIN / "src" / "index.ts"
DEFAULT_TRACE_DIR = "/logs/agent/router"
# The task repository in the SWE task images; Pi starts there when it exists (see the module docstring).
TASK_REPO = "/testbed"
# Prints TASK_REPO when it is a folder the agent user can enter; always exits 0.
_PROBE_TASK_REPO = f"if [ -d {TASK_REPO} ] && [ -x {TASK_REPO} ]; then echo {TASK_REPO}; fi"

# Only what Pi needs to load the extension: the TypeScript sources, the engines configs, package.json.
PLUGIN_FILES = ("src", "engines.config.yaml", "engines.switchtest.yaml", "package.json")
TRIAL_SUFFIX = re.compile(r"__[A-Za-z0-9]{7}$")

# Pi retry settings for every configuration (A, B and Best): see the module docstring.
PI_RETRY = {"maxRetries": 5, "provider": {"maxRetries": 2}}

# Runs as the agent user with Pi's Node (nvm, as Harbor's Pi.run does: installed/pi.py:556).
# Merges PI_RETRY (argv[1]) into <agentDir>/settings.json and keeps every other key.
_MERGE_SETTINGS_JS = r"""
const fs = require("fs"), path = require("path"), os = require("os");
const want = JSON.parse(process.argv[1]);
const dir = process.env.PI_CODING_AGENT_DIR || path.join(os.homedir(), ".pi", "agent");
const file = path.join(dir, "settings.json");
let s = {};
try { s = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { if (e.code !== "ENOENT") throw e; }
const retry = s.retry || {};
s.retry = { ...retry, maxRetries: want.maxRetries,
            provider: { ...(retry.provider || {}), maxRetries: want.provider.maxRetries } };
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(file, JSON.stringify(s, null, 2) + "\n");
console.log("pi settings " + file + " retry=" + JSON.stringify(s.retry));
"""


def trial_task_prefix(logs_dir: Path | str) -> str:
    """The task-name prefix from <trials_dir>/<task name, cut at 32 chars>__<7 chars>/agent."""
    trial_name = Path(logs_dir).parent.name
    return TRIAL_SUFFIX.sub("", trial_name) or trial_name


def task_id_mismatch(task_id: str, prefix: str) -> str | None:
    """None when the trial-name prefix fits ROUTER_TASK_ID, else what is wrong."""
    if not task_id:
        return f"ROUTER_TASK_ID not set; using the trial-name prefix {prefix!r} (may be cut at 32 chars)"
    if not task_id.startswith(prefix):
        return f"ROUTER_TASK_ID {task_id!r} does not start with the trial-name prefix {prefix!r}"
    return None


class RoutedPi(Pi):
    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        prefix = trial_task_prefix(self.logs_dir)
        task_id = self._extra_env.get("ROUTER_TASK_ID", "").strip()
        problem = task_id_mismatch(task_id, prefix)
        if problem:
            self.logger.warning("routed_pi: %s", problem)
        self._extra_env["ROUTER_TASK_ID"] = task_id or prefix
        self._extra_env.setdefault("ROUTER_TRACE_DIR", DEFAULT_TRACE_DIR)
        # Set only while run() is running: the folder every exec_as_agent call of the run uses.
        self._run_cwd: str | None = None

    def _stage(self, into: Path) -> tuple[Path, Path]:
        plugin = into / "plugin"
        plugin.mkdir()
        for name in PLUGIN_FILES:
            source = PLUGIN_DIR / name
            if not source.exists():
                raise FileNotFoundError(f"routing plugin file missing: {source}")
            if source.is_dir():
                shutil.copytree(source, plugin / name, ignore=shutil.ignore_patterns("__pycache__", ".DS_Store"))
            else:
                shutil.copy2(source, plugin / name)
        policy = into / "policy"
        shutil.copytree(POLICY_DIR, policy, ignore=shutil.ignore_patterns(".DS_Store"))
        return plugin, policy

    async def configure(self, environment: BaseEnvironment) -> None:
        await super().configure(environment)
        await self.exec_as_root(environment, command=f"mkdir -p {shlex.quote(str(REMOTE_ROOT))}")
        with tempfile.TemporaryDirectory(prefix="routed-pi-") as tmp:
            plugin, policy = self._stage(Path(tmp))
            await environment.upload_dir(plugin, str(REMOTE_PLUGIN))
            await environment.upload_dir(policy, str(REMOTE_POLICY))
        await self.exec_as_root(environment, command=f"chmod -R a+rX {shlex.quote(str(REMOTE_ROOT))}")
        trace_dir = self._extra_env.get("ROUTER_TRACE_DIR", DEFAULT_TRACE_DIR)
        await self.exec_as_agent(environment, command=f"mkdir -p {shlex.quote(trace_dir)}")
        await self.exec_as_agent(
            environment,
            command=(
                ". ~/.nvm/nvm.sh; "
                f"node -e {shlex.quote(_MERGE_SETTINGS_JS)} {shlex.quote(json.dumps(PI_RETRY))}"
            ),
        )

    async def exec_as_agent(
        self,
        environment: BaseEnvironment,
        command: str,
        env: dict[str, str] | None = None,
        cwd: str | None = None,
        timeout_sec: int | None = None,
    ) -> Any:
        return await super().exec_as_agent(
            environment, command, env=env, cwd=cwd or self._run_cwd, timeout_sec=timeout_sec
        )

    async def run(self, instruction: str, environment: BaseEnvironment, context: AgentContext) -> None:
        probe = await self.exec_as_agent(environment, command=_PROBE_TASK_REPO)
        found = (probe.stdout or "").strip() == TASK_REPO
        task_workdir = getattr(getattr(environment, "task_env_config", None), "workdir", None)
        if found and task_workdir and task_workdir != TASK_REPO:
            self.logger.warning("routed_pi: the task sets workdir %s; Pi starts in %s instead", task_workdir, TASK_REPO)
        if found:
            self.logger.info("routed_pi: Pi starts in %s", TASK_REPO)
        else:
            self.logger.warning(
                "routed_pi: %s not found; Pi starts where Harbor starts (task workdir %s)", TASK_REPO, task_workdir
            )
        self._run_cwd = TASK_REPO if found else None
        try:
            await super().run(instruction, environment, context)
        finally:
            self._run_cwd = None

    def build_cli_flags(self) -> str:
        flags = super().build_cli_flags()
        extension = f"--extension {shlex.quote(str(EXTENSION))}"
        return f"{flags} {extension}".strip()
