# Week 1 Interim: scenario admission status

World: `software/copperline-agent-platform` 1.0.0 (`interim/world/world.validated.json`).
Status on 2026-12-09: **local checks only. Import & check is pending** (Sim Hours is down; the world
draft is not yet saved on the engine). Nothing has been submitted.

| Scenario | Public half | Local check (as-is) | Local check (with world shim) |
|---|---|---|---|
| A · Payments reviews ran on the cheap model | `interim/world/scenarios/payments-reviews-cheap-model/scenario.yaml` | 41 errors, 1 warning | 11 errors, 1 warning |
| B · Cache hit rate dropped to zero overnight | `interim/world/scenarios/cache-hits-dropped-overnight/scenario.yaml` | 43 errors, 1 warning | 11 errors, 1 warning |
| C · 429s as soon as runs go parallel | `interim/world/scenarios/parallel-runs-hit-429s/scenario.yaml` | 45 errors, 1 warning | 13 errors, 1 warning |
| D · Cost per task doubled but nobody switched | `interim/world/scenarios/cost-per-task-doubled/scenario.yaml` | 43 errors, 1 warning | 11 errors, 1 warning |

Sealed halves, rubrics and design briefs live in `interim/sealed/<slug>/` and are git-ignored.

## How the checks were run

`interim/skills/simhours-scenario-author/scripts/check.py` is the only local check the skill offers
(`pack.py` runs it and refuses to zip while it reports errors). It ran twice per scenario:

- **As-is:** scenario folder with `scenario.yaml`, `sealed.yaml`, `rubric.yaml`.
- **With world shim:** the same folder plus a throwaway `world.yaml` generated from
  `world.validated.json`, so the checker can resolve component ids. The shim is local only and is
  not part of any upload.

## Remaining codes, and why they are expected

Every remaining code comes from one of two known checker limits. No other code remains: no YAML,
reference, timeline, persona, evidence, rubric or `sealed_leak` errors.

| Code | Where | Why |
|---|---|---|
| `world_unknown`, `ref_component` | as-is only | `check.py` resolves worlds only from its bundled v1 catalog or a v1 `world.yaml`. Our world is v2 (composed `software/*` components). |
| `kind_unknown` (6) | shim only | The shim's composed components have no v1 kind. |
| `mechanism_unknown`, `fault_no_driver` | sealed / rubric | Fault hooks of composed components are not in the bundled v1 mechanism catalog (authoring guide §3.1 says they are the v2 way to plant faults). |
| `no_symptom_checks` | sealed | The bundled catalog has no grader check that reads a composed component's observables, so fix checks are empty. |
| `no_tempting_shortcut` (warning) | public | The bundled catalog has no action effect for composed components, so no scenario offers executable actions. Tempting moves are present as people's suggestions. |

The admission rule "no sealed string appears in anything a player sees" passes locally: 0
`sealed_leak` codes, plus a grep of all four public halves for every fault id, every fault-hook name
in the world and every milestone id (none found).

## To verify at Import & check

1. The engine accepts composed fault hooks as mechanisms and has drivers for them (clears
   `mechanism_unknown` and `fault_no_driver`).
2. The `source` names passed to `component.observations` are the components' real observable ids.
3. The fault params match each hook's parameters.
4. Whether empty fix checks (`no_symptom_checks`) block admission. If so, the engine needs a check
   over composed-component observables, and an action effect for composed-component actions, to
   grade containment, fix and unsafe moves.
5. Oracle 5×: each scenario's diagnostic evidence differs from the fault-free world (no
   `symptom_not_in_evidence`).
6. Baselines fail (abstain; blame the latest write).
7. No-op/no-drift and headless browser checks.
