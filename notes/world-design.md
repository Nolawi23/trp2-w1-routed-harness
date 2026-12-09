# World design: software/copperline-agent-platform

Sim Hours project "Week 1 Interim: A World Where Routing Fails" (due Wed 9 Dec 2026, 23:00 EAT).
Written 2026-12-08 from the swan MCP server (`/api/mcp/author`). The world is
`interim/world/world.validated.json`, also as `interim/world/package/world.yaml` (same document) for the
project's zip upload: **saved in Sim Hours on 2026-12-09**, world hash
`sha256:9a7605e6b2fd529eae1f307ac32d57d17ad845f8ea9b400a94c0c7d111d18dc3` (see "Status" and `interim/ADMISSION.md`).

## 1. What I read, and what I could not

| Source | Result |
|---|---|
| `create-world` prompt, `swan://guides/authoring`, `swan://guides/compose-world` | **Not readable.** The client lists no swan resources or prompts; `ReadMcpResourceTool` answers "Resource not found" for both guides. I used Ask Swan's document search (`ask_search` / `ask_get`) instead. |
| The project's requirements and checklist | **Not found.** This connection has no project-status or `assignment_submit` tool. The docs say the checklist is computed by `swan.project.checks` against `schemas/project-requirements.v1.json`, but its items and thresholds (how many components is "enough", what counts as observability) are in the assignment, not in the docs. `ask_question` timed out three times. |
| Connection binding | Bound to an assignment: `world_agent_pack` on another world answered `not_granted_here: outside your assignment's world or domain`. Which assignment it is: not shown. |
| `unit_kinds` (software), `component_palette` (software), `component_interface` ×6, `component_get software/usage-meter` | Read; summarised below. |

Rules from the docs (`docs/help/scenarios-to-write.md`, `docs/agents/connect-mcp.md`, glossary):
- A project = ONE world in the target domain plus scenarios in it. A saved world "must be in the project's domain and becomes your project world".
- A software world must use at least one `software/*` composed component; a world of units only is saved as a `data-platforms` world.
- Request cap: 64 KB per MCP request unless the project sets its own.
- Scenario evidence must read differently from the healthy world (admission's Oracle 5× check, `symptom_not_in_evidence`).
- Component card = `purpose`, `owner`, `schedule`, `quirks`; display strings only; must never name a scenario's fault or answer.

## 2. World v2 format (found by `world_validate`, which writes nothing)

- Component entry keys: only `id`, `use`, `props`, `title`, `layout`. `card`, `team` or `params` on the entry: `schema.additionalProperties`.
- `context` must be an object (a string fails `schema.type`); it accepts any keys.
- **Units** (`builtin/<kind>@1`) take `props.card`, `props.team` and `props.ports` (declared per instance).
- **Composed components** (`software/*`) take only their own props. `props.card` → `prop_unknown`. Their card comes from the component itself (e.g. usage-meter's built-in card: owner `finops`, generic purpose). I put each per-world card in `context.cards` and in a knowledge-base doc (`kb-owners`). Whether Learn shows `context.cards` is **unverified**.
- A unit's input port accepts any composed out port (no schema check); one out port may feed two connectors.

## 3. Core components (all `published` 1.0.0)

| Instance | Ref | Ports | Observables (what a responder sees) | Actions | Fault hooks |
|---|---|---|---|---|---|
| pi-sessions | software/task-runner@1.0.0 | tasks_out → (routed_task), results_in ← (task_result) | `runners` dashboard, `runner_log`, `tasks_ok`, `tasks_rate_limited` | read_results, pause_processes, resume_processes | prompt_prefix_changed, retry_storm(copies), traffic_spike(factor) |
| route-plugin | software/model-router@1.0.0 | tasks_in, requests_out (llm_request), responses_in (llm_response), results_out | `routing` dashboard, `router_log`, `router_429_log`, `below_floor`, `fallbacks`, `provider_429s` | read_policy, set_plugin_field(field) | fallback_ignores_floor, per_process_budgets, policy_field_renamed(new_field) |
| llm-provider | software/llm-provider@1.0.0 | requests_in, responses_out, usage_out (stream, llm_usage) | `status` dashboard, `provider_log`, `provider_errors`, `requests_ok`, `rate_limited`, `server_errors`, `spend_minor` | read_usage, pin_api_version(v1/v2) | model_retired(model), overloaded(share_bp), rate_limit_cut(rpm), slow_responses(extra_ms), usage_fields_renamed |
| usage-meter | software/usage-meter@1.0.0 | usage_in (stream), alerts_out (stream, alert) | `spend` dashboard, `meter_log`, `spend_today`, `cached_share_bp` | read_meter | double_counts(share_bp), drops_events(share_bp) |

The router has a single `requests_out` port, so it can reach only one provider. I used one
llm-provider; its card says the pool's second provider sits behind the same account and key.

## 4. Supporting components

| Instance | Ref | Why | What it shows | Fault hooks |
|---|---|---|---|---|
| eng-chat | builtin/chat@1 | #agent-platform channel; usage-meter alerts land here | `chat.thread` | none |
| kb | builtin/knowledge_base@1 | POLICY.md (`kb-policy-md`), routing runbook (`kb-routing-runbook`), owners list (`kb-owners`) | `kb.doc` | outdated-runbook |
| audit-log | builtin/audit_log@1 | Router decision records and plugin/policy releases | `audit.log` | none |
| routing-kill-switch | software/feature-flag-service@1.0.0 | The routing "off" command (`kill_switch` action), flag `pi-routing-plugin` at 100% | `flag_log`, `configured_rollout`, `served_rollout` | stale_cache, wrong_targeting |
| plugin-deploy | software/deploy-controller@1.0.0 | CI/deploy for plugin and POLICY.md versions | `rollout` dashboard, `deploy_log`, `error_rate_bp`, `rollbacks`; actions read_rollout, rollback, rollback_to | capacity_shortage, crashing_release, shallow_health_check |

Other software components I didn't use: api-gateway, auth-service, cron-scheduler, job-queue,
kv-cache, relational-db, webhook-dispatcher.

## 5. Wiring (8 connectors)

```
pi-sessions.tasks_out      -> route-plugin.tasks_in
route-plugin.requests_out  -> llm-provider.requests_in
llm-provider.responses_out -> route-plugin.responses_in
route-plugin.results_out   -> pi-sessions.results_in
llm-provider.usage_out     -> usage-meter.usage_in
usage-meter.alerts_out     -> eng-chat.in
route-plugin.results_out   -> audit-log.in      (decision records)
plugin-deploy.deploys_out  -> audit-log.in      (releases)
```
Not connected, because there is no port for it: routing-kill-switch (its `evaluations_in` /
`results_out` have nothing to connect to: the router has no flag port), kb, and
plugin-deploy.releases_in. **So in the simulation the kill switch and a rollback do not
change routing.** The runbook doesn't claim they do.

## 6. Props and a normal day

- Router: floor_tier 3, floor_paths [review, plan], budget_scope shared, plan_rpm 120, default_tier 1, fallback_respects_floor true, max_fallbacks 1, policy_field `floor`, processes 8.
- Provider: rpm_per_key 120 (= plan_rpm), tpm_per_key 1,000,000; prices per Mtok in minor units: economy 25, standard 80, premium 300 (12× economy); cached input 10%; output 5× input.
- Pi sessions: 8 processes × 6 tasks/min, 6,000 input / 500 output tokens, 70% cached prefix, 30% of tasks on floor paths.
- Meter: daily_budget_minor 50,000, cached_field `cached_tokens`, same pricing as the provider.

`world_simulate` of the four core components, 30 min, seed 1, no faults: 1,200 tasks sent, 1,160
ok, 0 rate-limited, 0 provider 429s, 0 below floor, 0 fallbacks; review/plan answered by premium
331 of 331; routed tier1 846 / tier3 354; spend 576 minor units in 30 min (≈ 28,000 a day), so the
50,000 budget does not alert on a normal day.

## 7. Status

- **Saved, 2026-12-09:** the world is saved on the engine as the project world (`world_save_draft`, one call),
  id `software/<handle>-copperline-agent-platform`, hash
  `sha256:9a7605e6b2fd529eae1f307ac32d57d17ad845f8ea9b400a94c0c7d111d18dc3`. Scenario saves, checks and
  admissions are recorded in `interim/ADMISSION.md`. The notes below are from 2026-12-08 and are
  superseded; they are kept for the record.
- `world_validate` (draft: true and draft: false): **ok, 0 issues, storable**. World hash
  `sha256:33ab34f8e54de8f159ec0595e3189830e4ab2acd8b4d97aaffd19daeac546d51`. 6 composed + 3 units.
- `world_save_draft` over MCP: refused `content_forbidden` 4 times, 0 versions saved. The lead tutor
  confirmed MCP save is refused for everyone and that trainees upload the world as a zip instead.
- Package for the zip upload: `interim/world/package/world.yaml` is the v2 document as strict YAML
  (the skill's `load_strict` reads it back equal to the JSON). The zip (`world.yaml` only, no
  scenario, no sealed file) is built locally into `interim/upload/` and is not committed.
- **Open problem, found 2026-12-08:** the engine's Import & check (`scenario_check`, read-only)
  reads `world.yaml` only as a **v1** world and rejects this one: 90 schema errors (id must have no
  `/`; components need `kind`, `ports`, `params`, `fidelity`; `use`, `props`, `layout`, `domain`,
  `context` not allowed; connectors need `{component_id, port_id}` and `kind`). The skill's
  `check.py` agrees (125 errors, same causes). Adding `schema: world.v2` changes nothing; a file
  named `world.v2.yaml` is refused (`unexpected_file`). The skill says why: its `world.yaml` format
  is v1, a v1 world is always `data-platforms`, a world in any other domain needs a composed
  component (v2), and a v2 world "is not stored on the engine yet" except by `world_save_draft`.
  Converting to v1 would drop the `software/` id and every composed component, so I did not.
  Whether the project page's **Check** uses the same compiler is unverified: pressing Check (it keeps
  nothing) settles it.
- Project checklist: **not checked** (no tool on this connection shows it).
- Not done: scenarios, submit, practice, publish.
