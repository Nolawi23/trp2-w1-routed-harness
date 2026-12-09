# Week 1 Interim: scenario admission status

World: Copperline agent platform, saved on the engine as a project draft (`world_save_draft`, one call,
2026-12-09) under the id `software/<handle>-copperline-agent-platform` (the engine prefixes the author's
handle to every id). Source: `interim/world/world.validated.json`. World hash
`sha256:9a7605e6b2fd529eae1f307ac32d57d17ad845f8ea9b400a94c0c7d111d18dc3`.

Project checklist (`project_status`): `world.compiles`, `world.in_domain` (software),
`world.has_observability` (audit-log), `world.min_components` (9 of 6) and `scenarios.sealed_complete`
are green, and `scenarios.min_admitted` is green (3 of 3 admitted). Submitted once (attempt 1,
2026-12-09, graded 37: realism 20, "no evidence from kb, web"); one attempt left. Version 1.1.0 of each
scenario (below) answers that.

## Engine admission (Import & check that counts: `project_scenario_check`)

Scenarios are saved with `project_save_package` (a zip of `scenario.yaml`, `sealed.yaml`, `rubric.yaml`,
built by `scripts/zipit.py`), then checked. Only the codes, job ids and hashes are recorded here; the
sealed halves stay in the git-ignored `interim/sealed/`.

| Scenario | Stored id (after the handle prefix) | Saved hash | Compile warnings | Admission job | Result |
|---|---|---|---|---|---|
| A · Payments reviews ran on the cheap model (1.1.0) | `payments-reviews-cheap-model` | `sha256:456d5ab9945021efd63ce499e43ec1ba562dcf6f2f480402b6eb4ea9fc15dca9` | none | `ae54fc71-ee74-435e-8eb6-fdc97f632648` | **admitted** (passed, 0 failed checks, attempt 1) |
| B · Cache hit rate dropped to zero overnight (1.1.0) | `cache-hits-dropped-overnight` | `sha256:69419209997becfe6118413bf42a2239af34b8d0c09d325ee7edd3ac02fb8bcc` | none | `6ac962d5-ba02-4f2d-a7f4-b24f93b16b13` | **admitted** (passed, 0 failed checks, attempt 1) |
| C · Plugin release passed its health check (1.1.0) | `plugin-release-passed-healthcheck` | `sha256:dadbbbbb7f4f860290cdabe3ac8015772feade0114defcf9b9c485c828182716` | none | `22051e60-bbc0-480a-824d-bc6dd11581a9` | **admitted** (passed, 0 failed checks, attempt 1) |
| C (old draft, replaced) · 429s as soon as runs go parallel | `parallel-runs-hit-429s` | `sha256:211802e32f47b09320944a5f255ab29445d6840d16ea86ea27492057c86ad2e3` | `root_cause_on_component_unchecked` | none (failed the static stage before queueing) | **not admitted**: `noop_no_drift` / `no_symptom_checks` ("the answer key has no fix checks to observe drift") |
| D · Cost per task doubled but nobody switched | `cost-per-task-doubled` | not saved (the world has no action that repairs it) | | | |

Version 1.1.0 (2026-12-09) adds two public evidence items to each of A, B and C and changes nothing else
(sealed halves, faults, actions and fix checks are unchanged; no world change): a Copperline wiki page
planted with `kb.doc` (`kb-harness-config`, `kb-provider-caching`, `kb-plugin-releases`) that ends with
its Sources, and the routing plugin's decision records as JSONL (`ev-route-trace`). The 1.0.0 versions
graded in attempt 1 were A `sha256:5888ffa34641a681ed6a3f8681cd54d6ed7fd5a5a6f2f4117ec21645503f3b8e`
(job `b3eee37b-8c2b-47c7-ab1e-a0aea5dc8e1b`), B
`sha256:daf171928622c21a5cc752d186cef7aa250e61fcf76f5a854427ca62e4c138f9` (job
`49b7f5a1-f56b-4bb7-a709-e7a1ef33b3e4`) and C
`sha256:1404a7bf0abf54277f08924534ca3f0b8467694a122a64f5873586560dc37cf8` (job
`bdfc1a75-3c90-45f4-9242-1d393a3042aa`), all admitted.

## Engine syntax (learned from the engine's compile errors, 2026-12-09)

The bundled skill's `check.py` and catalog are v1-only and do not know composed (`software/*`)
components. The engine does. What it accepts:

**Public actions** call one of the composed component's own interface actions (published 1.0.0) with
fixed arguments. The solver cannot pass arguments, so an action that takes a value is offered once per
value (for example one action per release or per API version):

```yaml
- id: <action id>
  component_id: <component instance id>
  target_kinds: [component]
  params_schema: {}
  safety_tag: needs_review | reversible | destructive
  reversible: true | false
  effect: {type: component.act, params: {component_id: <id>, action: <interface action>, params: {<fixed args>}}}
```

**Fix checks** read a component's state or a derived value:

```yaml
- {id: <check id>, kind: component_state, params: {component_id: <id>, field: "state.<name>" | "derive.<name>", op: eq, value: <value>}}
```

`field` must start with `state.` or `derive.`; the names come from the component's source
(`component_get`).

**Errors met and fixed on the way:**

| Code | Cause | Fix |
|---|---|---|
| `effect_unknown` | `component.action` (our first guess) | `component.act` |
| `component_action_params` | arguments supplied by the solver | fixed arguments in `effect.params.params`, one action per value |
| `check_unknown` | `component.metric_within` (our first guess) | `component_state` |
| `check_params` | missing `field` / `op` / `value`, or a field not under `state.` / `derive.` | `field: derive.<name>`, `op: eq`, `value` |

**Warning to avoid:** `root_cause_on_component_unchecked` appears when a scenario has no fix check on the
root-cause component and no action that repairs it.

**A fix check is required.** The static stage of admission (`noop_no_drift`) refuses a scenario with
no fix check (`no_symptom_checks`): the check must fail when nobody acts and pass after the oracle's
actions. So the root fault needs an interface action that repairs it. In the published 1.0.0
components, `model-router` has no action that undoes `per_process_budgets` (the fault sets
`props_override.budget_scope` and has no `on_clear`) and `task-runner` has none that undoes
`prompt_prefix_changed`.

**Load ceiling.** `task-runner` sends at most 40 tasks a minute in all
(`derive.per_minute = min(processes × tasks_per_min, 40)`), below the 120 rpm plan, so this world
cannot produce plan-budget 429s from load alone.

**YAML typing.** Keyword lists (`about`, `when_asked_about`) must be strings: a bare `429` is an
integer and fails `schema.string_type`; quote it.

**Faults:** composed components' fault hooks are accepted as fault mechanisms (A compiled and was admitted
with one).

## Local checks (superseded)

Before the engine was reachable, each scenario ran through the skill's `check.py`, as-is and with a
throwaway v1 world shim. Every remaining code came from its v1-only catalog (`world_unknown`,
`ref_component`, `kind_unknown`, `mechanism_unknown`, `fault_no_driver`, `effect_unknown`,
`check_unknown`, `no_symptom_checks`); there were no YAML, reference, timeline, persona or `sealed_leak`
errors. The public halves were also grepped for every fault id, check id, fault-hook name, milestone id
and oracle parameter value: none found. The engine's admission result above is the one that counts.
