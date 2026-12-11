import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import { type DecideInput, decide } from "../src/decide.ts";
import { loadEnginesConfigFile, validateEnginesConfig } from "../src/engines/config.ts";
import { createEngine } from "../src/engines/index.ts";
import { CacheTracker } from "../src/estimator.ts";
import { loadPolicyFile } from "../src/policy.ts";
import { traceProblems } from "../src/trace.ts";
import { bash, type CallSpec, call, edit, harness } from "./fake-pi.ts";
import { ENGINES_CONFIG, fixedEngine, loadVariant, MEDIUM, POLICY, parseYaml, quietSignals, SMALL } from "./helpers.ts";

const SWITCHTEST = join(dirname(fileURLToPath(import.meta.url)), "..", "engines.switchtest.yaml");
const decisions = (lines: Record<string, any>[]) => lines.filter((l) => l.type === "decision");

const LIGHTNING = { provider: "openrouter", id: "nvidia/nemotron-3.5-lightning:free" };
const FLASH_LITE = { provider: "google", id: "gemini-3.5-flash-lite" };
const LIGHTNING_KEY = "openrouter/nvidia/nemotron-3.5-lightning:free";
const FLASH_LITE_KEY = "google/gemini-3.5-flash-lite";
const runPolicy = loadPolicyFile(POLICY, parseYaml);
/** What scripts/run-config.sh passes when OpenRouter reports 40 free requests left today. */
const QUOTA_40 = { ROUTER_QUOTA_REMAINING: '{"openrouter_free":40}' };

describe("switch-test engine config", () => {
	test("engines.switchtest.yaml = engines.config.yaml plus switch_test; the real config has none", () => {
		const real = loadEnginesConfigFile(ENGINES_CONFIG, parseYaml);
		const smoke = loadEnginesConfigFile(SWITCHTEST, parseYaml);
		assert.equal(real.switch_test, null);
		assert.deepEqual(smoke.switch_test, { advise: "down", after_switch: "up", end_after_calls: 2 });
		assert.deepEqual({ ...smoke, switch_test: null }, real, "same tuning otherwise");
	});

	test("the rules engine advises down until the tier changes, then up, with confidence 1", () => {
		const engine = createEngine("rules", loadEnginesConfigFile(SWITCHTEST, parseYaml));
		const at = (tier: number) => engine.suggest({ ...quietSignals({ same_region_edits: 9 }), current_tier: tier, max_tier: 2 });
		const first = at(2);
		assert.deepEqual([first.tier, first.confidence], [1, 1], "down, even with a step-up signal crossed");
		assert.match(first.reasons[0], /advise down until the first switch/);
		assert.equal(at(2).tier, 1, "still down while the session stays on tier 2");
		const after = at(1);
		assert.deepEqual([after.tier, after.confidence], [2, 1]);
		assert.match(after.reasons[0], /advise up after the switch/);
		assert.equal(engine.name, "rules+switch_test");
	});

	test('after_switch "rules": the engine gives its normal advice after the switch', () => {
		const data = YAML.parse(readFileSync(SWITCHTEST, "utf8"));
		data.switch_test.after_switch = "rules";
		const engine = createEngine("rules", validateEnginesConfig(data));
		engine.suggest({ ...quietSignals(), current_tier: 2, max_tier: 2 });
		const after = engine.suggest({ ...quietSignals(), current_tier: 1, max_tier: 2 });
		assert.equal(after.tier, 1);
		assert.ok(!after.reasons[0].startsWith("switch test"));
	});

	test("refused: unknown moves, end_after_calls 0, and the score engine with a switch test", () => {
		const bad = (change: (d: any) => void) => {
			const data = YAML.parse(readFileSync(SWITCHTEST, "utf8"));
			change(data);
			return () => validateEnginesConfig(data);
		};
		assert.throws(
			bad((d) => {
				d.switch_test.advise = "sideways";
			}),
			/switch_test\.advise/,
		);
		assert.throws(
			bad((d) => {
				d.switch_test.end_after_calls = 0;
			}),
			/switch_test\.end_after_calls/,
		);
		assert.throws(() => createEngine("score", loadEnginesConfigFile(SWITCHTEST, parseYaml)), /rules engine only/);
	});
});

describe("gemini_signature_lock (decide, policy/policy.yaml)", () => {
	const input = (overrides: Partial<DecideInput> = {}): DecideInput => ({
		policy: runPolicy,
		engine: fixedEngine({ tier: 2, confidence: 1 }),
		signals: quietSignals({ prefix_tokens: 20_000 }),
		current: LIGHTNING,
		paths_touched: [],
		spent_usd: 0,
		turns_since_last_switch: 10,
		recent_latencies_ms: [],
		expected_output_tokens: 300,
		cache: new CacheTracker(),
		scope: "s",
		now_ms: 1_000_000,
		tool_call_models: [LIGHTNING_KEY],
		quota_remaining: { openrouter_free: 50 },
		...overrides,
	});

	test("the policy marks Flash-Lite, not Lightning", () => {
		assert.deepEqual(
			runPolicy.models.map((m) => [m.id, m.requires_thought_signatures]),
			[
				["nvidia/nemotron-3.5-lightning:free", false],
				["gemini-3.5-flash-lite", true],
			],
		);
	});

	test("an advised step up to Flash-Lite is refused once Lightning has made tool calls", () => {
		const d = decide(input());
		assert.equal(d.rule, "gemini_signature_lock");
		assert.equal(d.switched, false);
		assert.equal(d.to.model, LIGHTNING_KEY);
		const fired = d.rules_fired.at(-1);
		assert.equal(fired?.rule, "gemini_signature_lock");
		assert.match(fired?.detail ?? "", /google\/gemini-3\.5-flash-lite requires thought signatures/);
		assert.match(fired?.detail ?? "", /openrouter\/nvidia\/nemotron-3\.5-lightning:free/);
		assert.match(fired?.detail ?? "", /fresh-context sub-task/);
	});

	test("no tool calls yet, or only Flash-Lite's own: the step up goes through", () => {
		for (const models of [[], [FLASH_LITE_KEY]]) {
			const d = decide(input({ tool_call_models: models }));
			assert.equal(d.switched, true, `tool calls from ${JSON.stringify(models)}`);
			assert.equal(d.to.model, FLASH_LITE_KEY);
			assert.ok(!d.rules_fired.some((f) => f.rule === "gemini_signature_lock"));
		}
	});

	test("it also holds against a forced step up (policy step_up) and a floor", () => {
		const forced = decide(input({ engine: fixedEngine({ tier: 1 }), signals: quietSignals({ failed_commands_in_a_row: 3 }) }));
		assert.deepEqual(
			forced.rules_fired.map((f) => f.rule),
			["step_up", "gemini_signature_lock"],
		);
		assert.equal(forced.switched, false);
		const floor = decide(input({ engine: fixedEngine({ tier: 1 }), paths_touched: ["src/auth/session.py"] }));
		assert.equal(floor.rule, "gemini_signature_lock", "decide reports it; the router then ends the session (floor_unmet_abort)");
		assert.equal(floor.floor.tier, 2);
		assert.equal(floor.to.tier, 1);
	});

	test("a step down from Flash-Lite is not affected", () => {
		const d = decide(
			input({
				current: FLASH_LITE,
				engine: fixedEngine({ tier: 1, confidence: 1 }),
				signals: quietSignals({ progress_turns_in_a_row: 3, prefix_tokens: 20_000 }),
				tool_call_models: [FLASH_LITE_KEY],
			}),
		);
		assert.equal(d.rule, "step_down");
		assert.equal(d.to.model, LIGHTNING_KEY);
	});

	test("with three tiers it stops at the highest tier that is not locked", () => {
		const policy = loadVariant((data) => {
			data.models[2].requires_thought_signatures = true;
		});
		const d = decide(input({ policy, current: SMALL, engine: fixedEngine({ tier: 3, confidence: 1 }), tool_call_models: ["test/small"] }));
		assert.equal(d.rule, "gemini_signature_lock");
		assert.equal(d.to.tier, 2);
		assert.equal(d.to.model, "test/medium");
	});
});

describe("switch test through the router with policy/policy.yaml (what the smoke run should show)", () => {
	const run = async (tools: (i: number) => CallSpec["tools"], calls = 8) => {
		const h = harness({ ROUTER_POLICY: POLICY, ROUTER_ENGINE_CONFIG: SWITCHTEST, ...QUOTA_40 }, {}, FLASH_LITE);
		h.pi.ctx.modelRegistry = { find: (provider, id) => [LIGHTNING, FLASH_LITE].find((m) => m.provider === provider && m.id === id) };
		for (let i = 0; i < calls && h.pi.aborts === 0; i++) await call(h, { tools: tools(i) });
		await h.pi.emit("session_shutdown", { reason: "quit" });
		return { h, lines: h.lines(), d: decisions(h.lines()) };
	};

	test("start on Flash-Lite: blocked until 3 progress turns, then down to Lightning; the way back is locked; ends after 2 calls", async () => {
		const { h, lines, d } = await run((i) => [edit(`/work/f${i}.py`)]);
		assert.equal(lines[0].switch_test, true);
		assert.equal(lines[0].policy_version, 5);
		// calls 0-2: the engine advises down; the policy's step_down rule needs 3 progress turns in a row
		for (const i of [0, 1, 2]) {
			assert.equal(d[i].rule, "step_down_blocked", `call ${i}`);
			assert.equal(d[i].reported_usage.model, FLASH_LITE_KEY);
		}
		assert.match(d[2].rules_fired[0].detail, /progress_turns_in_a_row=2 < 3/);
		// call 3: allowed by step_down; applied, and the call ran on Lightning
		assert.equal(d[3].rule, "step_down");
		assert.deepEqual(d[3].applied, { set_model: "ok", model: LIGHTNING_KEY, effort: "not_applied" });
		assert.equal(d[3].reported_usage.model, LIGHTNING_KEY);
		// call 4: the engine advises up; Lightning's tool calls from call 3 lock Flash-Lite
		assert.equal(d[4].engine.output.tier, 2);
		assert.equal(d[4].rule, "gemini_signature_lock");
		assert.equal(d[4].switched, false);
		assert.equal(d[4].reported_usage.model, LIGHTNING_KEY);
		// after 2 calls on Lightning the plugin ends the session
		assert.equal(d.length, 5);
		assert.equal(h.pi.aborts, 1);
		for (const l of lines) assert.deepEqual(traceProblems(l), [], `${l.type} line matches the trace schema`);
		const end = lines.find((l) => l.type === "switch_test_end");
		assert.deepEqual([end?.call_index, end?.model, end?.calls_on_model], [5, LIGHTNING_KEY, 2]);
		assert.equal(lines.at(-1)?.type, "task_end");
		assert.equal(lines.at(-1)?.outcome.pi_status, "aborted");
		assert.deepEqual(h.pi.setModelCalls, [LIGHTNING_KEY]);
	});

	test("no progress (reads only): no step down, no abort, no Lightning call", async () => {
		const { h, d } = await run(() => [bash("cat setup.py", 0, "x")], 6);
		assert.ok(d.every((x) => x.rule === "step_down_blocked" && x.reported_usage?.model !== LIGHTNING_KEY));
		assert.equal(h.pi.aborts, 0);
		assert.deepEqual(h.pi.setModelCalls, []);
	});
});

describe("floor vs gemini_signature_lock through the router: fail closed (policy/policy.yaml)", () => {
	const start = (model: typeof FLASH_LITE) => {
		const h = harness({ ROUTER_POLICY: POLICY, ...QUOTA_40 }, {}, model);
		h.pi.ctx.modelRegistry = { find: (provider, id) => [LIGHTNING, FLASH_LITE].find((m) => m.provider === provider && m.id === id) };
		return h;
	};

	test("a floor path touched after the step down to Lightning: floor_unmet_abort, session ended before the call", async () => {
		const h = start(FLASH_LITE);
		const paths = ["/work/f0.py", "/work/f1.py", "/work/f2.py", "/work/src/auth/session.py", "/work/f4.py", "/work/f5.py"];
		for (let i = 0; i < paths.length && h.pi.aborts === 0; i++) await call(h, { tools: [edit(paths[i])] });
		await h.pi.emit("session_shutdown", { reason: "quit" });
		const lines = h.lines();
		const d = decisions(lines);
		assert.equal(d[3].rule, "step_down", "normal rules: 3 progress turns, no failures");
		assert.equal(d[3].reported_usage.model, LIGHTNING_KEY);
		// call 3 (on Lightning) edited src/auth/session.py: the auth floor needs tier 2, the lock forbids it
		assert.equal(d[4].rule, "gemini_signature_lock");
		assert.equal(d[4].floor.tier, 2);
		assert.equal(d[4].chosen.tier, 1);
		assert.equal(d[4].call_state, "not_sent", "the call below the floor was never made");
		for (const l of lines) assert.deepEqual(traceProblems(l), [], `${l.type} line matches the trace schema`);
		const abort = lines.find((l) => l.type === "floor_unmet_abort");
		assert.ok(abort, "floor_unmet_abort line");
		assert.deepEqual(
			[abort.call_index, abort.model, abort.floor_tier, abort.floor_globs, abort.paths],
			[4, LIGHTNING_KEY, 2, ["**/auth/**"], ["src/auth/session.py"]],
		);
		assert.match(abort.lock, /requires thought signatures/);
		assert.equal(h.pi.aborts, 1);
		assert.equal(d.length, 5, "no decision after the abort");
		assert.equal(lines.at(-1)?.outcome.pi_status, "aborted");
		assert.deepEqual(h.pi.setModelCalls, [LIGHTNING_KEY]);
	});

	test("a floor path touched while on Flash-Lite: the floor holds, nothing is aborted", async () => {
		const h = start(FLASH_LITE);
		for (let i = 0; i < 6; i++) await call(h, { tools: [edit(`/work/src/auth/f${i}.py`)] });
		await h.pi.emit("session_shutdown", { reason: "quit" });
		const lines = h.lines();
		assert.ok(!lines.some((l) => l.type === "floor_unmet_abort"));
		assert.ok(decisions(lines).some((x) => x.rule === "floor"), "the step down is raised back to the floor");
		assert.equal(h.pi.aborts, 0);
		assert.deepEqual(h.pi.setModelCalls, []);
	});
});

describe("gemini_signature_lock through the router (Best routing, real engine config)", () => {
	test("on Lightning with tool calls, a forced step up is refused and recorded; Pi is never asked to switch", async () => {
		const h = harness({ ROUTER_POLICY: POLICY }, {}, LIGHTNING);
		h.pi.ctx.modelRegistry = { find: (provider, id) => [LIGHTNING, FLASH_LITE].find((m) => m.provider === provider && m.id === id) };
		for (let i = 0; i < 4; i++) await call(h, { tools: [bash("pytest", 1, "boom")] }); // failed commands: step up signals
		await h.pi.emit("session_shutdown", { reason: "quit" });
		const d = decisions(h.lines());
		const locked = d.filter((x) => x.rule === "gemini_signature_lock");
		assert.ok(locked.length > 0, "the lock fired");
		assert.ok(locked.every((x) => x.switched === false && x.applied.set_model === "not_needed"));
		assert.deepEqual(h.pi.setModelCalls, []);
	});

	test("the tool-call record ignores calls without tool calls", async () => {
		const h = harness({ ROUTER_POLICY: POLICY }, {}, LIGHTNING);
		h.pi.ctx.modelRegistry = { find: (provider, id) => [LIGHTNING, FLASH_LITE].find((m) => m.provider === provider && m.id === id) };
		// no tools on any call, so nothing locks; four turns without progress make the policy step up
		for (let i = 0; i < 5; i++) await call(h);
		await h.pi.emit("session_shutdown", { reason: "quit" });
		const d = decisions(h.lines());
		assert.ok(!d.some((x) => x.rule === "gemini_signature_lock"));
		assert.deepEqual(h.pi.setModelCalls, [FLASH_LITE_KEY]);
	});
});

void MEDIUM;
