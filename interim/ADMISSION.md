# Week 1 Interim: scenario admission status

World: `software/copperline-agent-platform` 1.0.0 (`interim/world/world.validated.json`).
Status on 2026-12-09: **local checks only. Import & check is pending** (Sim Hours is down; the world
draft is not yet saved on the engine). Nothing has been submitted.

| Scenario | Public half | Local check (as-is) | Local check (with world shim) |
|---|---|---|---|
| A · Payments reviews ran on the cheap model | `interim/world/scenarios/payments-reviews-cheap-model/scenario.yaml` | 51 errors | 16 errors |
| B · Cache hit rate dropped to zero overnight | `interim/world/scenarios/cache-hits-dropped-overnight/scenario.yaml` | 55 errors | 17 errors |
| C · 429s as soon as runs go parallel | `interim/world/scenarios/parallel-runs-hit-429s/scenario.yaml` | 57 errors | 19 errors |
| D · Cost per task doubled but nobody switched | `interim/world/scenarios/cost-per-task-doubled/scenario.yaml` | 55 errors | 17 errors |

No warnings in any run. Sealed halves, rubrics and design briefs live in `interim/sealed/<slug>/`
and are git-ignored.

## How the checks were run

`interim/skills/simhours-scenario-author/scripts/check.py` is the only local check the skill offers
(`pack.py` runs it and refuses to zip while it reports errors). It ran twice per scenario:

- **As-is:** scenario folder with `scenario.yaml`, `sealed.yaml`, `rubric.yaml`.
- **With world shim:** the same folder plus a throwaway `world.yaml` generated from
  `world.validated.json`, so the checker can resolve component ids. The shim is local only and is
  not part of any upload.

## Remaining codes, and why they are expected

The bundled checker's catalog is v1 only: it knows none of the composed (`software/*`) components'
actions, fault hooks or checks that the engine's component interfaces publish. Every remaining code
comes from that. No other code remains: no YAML, reference, timeline, persona, evidence, action-id,
oracle-mismatch or `sealed_leak` errors.

| Code | Where | Why |
|---|---|---|
| `world_unknown`, `ref_component` | as-is only | `check.py` resolves worlds only from its bundled v1 catalog or a v1 `world.yaml`. Our world is v2. |
| `kind_unknown` (6) | shim only | The shim's composed components have no v1 kind. |
| `effect_unknown` | public actions | One per action: `component.action` is not in the bundled catalog (see below). |
| `mechanism_unknown`, `fault_no_driver` | sealed / rubric | Fault hooks of composed components are not in the bundled v1 mechanism catalog (authoring guide §3.1 says they are the v2 way to plant faults). |
| `check_unknown` | sealed | A proposed check kind for composed-component metrics (see below). |
| `no_symptom_checks` | sealed | Scenarios whose fix is not an interface action have no fix check. |

The admission rule "no sealed string appears in anything a player sees" passes locally: 0
`sealed_leak` codes, plus a grep of all four public halves for every fault id, check id, fault-hook
name in the world, milestone id and oracle parameter value (none found).

## Verify at Import & check

**Actions (public, in every scenario).** Each calls an action that the component's published
interface declares (`component_interface`, 1.0.0), with the interface's own parameters:

| Action id | Component | Interface action | Solver gives | safety_tag |
|---|---|---|---|---|
| `plugin-set-field` | route-plugin | model-router `set_plugin_field` | `field` (string) | needs_review |
| `provider-pin-api` | llm-provider | llm-provider `pin_api_version` | `version` (v1/v2) | needs_review |
| `deploy-rollback-to` | plugin-deploy | deploy-controller `rollback_to` | `release` (integer) | needs_review |
| `runners-pause` | pi-sessions | task-runner `pause_processes` | none | needs_review |
| `runners-resume` | pi-sessions | task-runner `resume_processes` | none | reversible |
| `routing-kill-switch` | routing-kill-switch | feature-flag-service `kill_switch` | none | destructive |

To verify for each:
1. The effect syntax `effect: {type: component.action, params: {component_id, action}}`. This is
   our guess, modelled on the `component.observations` evidence generator; no doc names it.
2. The solver's `params` (declared in `params_schema`) reach the interface action as its arguments.
3. `target_kinds: [component]` is the right kind for a composed component.
4. The safety-tag mapping from the interface's `read_only` / `writes_production` /
   `deploys_to_prod` / `needs_review` to the scenario tags.

**Sealed items** (totals across the four scenarios; details in the sealed briefs):
5. 3 oracle actions, each one of the actions above with solver params: verify they execute.
6. 2 fix checks of the proposed kind `component.metric_within {component_id, source, min | max,
   window_min}` over a component's published metric observable. No interface or bundled catalog
   defines a check for composed components; if the engine rejects it, it needs one.
7. 8 unsafe-action references, all to action ids above.
8. Whether `no_symptom_checks` blocks admission for the scenarios without a fix check.

**Engine behaviour:**
9. Composed fault hooks are accepted as mechanisms and have drivers (clears `mechanism_unknown`
   and `fault_no_driver`).
10. The `source` names passed to `component.observations` are the components' observable ids.
11. The fault params match each hook's parameters.
12. Oracle 5×: each scenario's diagnostic evidence differs from the fault-free world (no
    `symptom_not_in_evidence`).
13. Baselines fail (abstain; blame the latest write).
14. No-op/no-drift and headless browser checks.
