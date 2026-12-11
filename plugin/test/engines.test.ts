import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { decide } from "../src/decide.ts";
import { createEngine, ENGINES } from "../src/engines/index.ts";
import { createRulesEngine } from "../src/engines/rules.ts";
import { EnginesConfigError, validateEnginesConfig } from "../src/engines/config.ts";
import { createScoreEngine } from "../src/engines/score.ts";
import type { Features } from "../src/engines/types.ts";
import { CacheTracker } from "../src/estimator.ts";
import YAML from "yaml";
import { ENGINES_CONFIG, loadEngines, loadFixture, quietSignals, SMALL } from "./helpers.ts";

const config = loadEngines();

const features = (overrides: Partial<Features> = {}): Features => ({
	...quietSignals(),
	current_tier: 2,
	max_tier: 3,
	...overrides,
});

describe("engine: rules", () => {
	const engine = createRulesEngine(config.rules);

	test("advises one tier up when a signal crosses its threshold", () => {
		const advice = engine.suggest(features({ failed_commands_in_a_row: 2 }));
		assert.equal(advice.tier, 3);
		assert.equal(advice.effort, "high");
		assert.match(advice.reasons[0], /failed_commands_in_a_row=2 >= 2/);
	});

	test("never advises above the top tier", () => {
		assert.equal(engine.suggest(features({ current_tier: 3, turns_without_progress: 9 })).tier, 3);
	});

	test("advises one tier down after calm progress", () => {
		const advice = engine.suggest(features({ progress_turns_in_a_row: 3 }));
		assert.equal(advice.tier, 1);
		assert.equal(advice.effort, "low");
	});

	test("advises staying otherwise", () => {
		assert.equal(engine.suggest(features()).tier, 2);
	});
});

describe("engine: score", () => {
	const engine = createScoreEngine(config.score);

	test("a quiet run scores into tier 1 with high confidence", () => {
		const advice = engine.suggest(features({ prefix_tokens: 0, files_touched: 0 }));
		assert.equal(advice.tier, 1);
		assert.equal(advice.confidence, 0.95);
		assert.equal(advice.effort, "low");
	});

	test("a saturated run scores into the top tier", () => {
		const advice = engine.suggest(
			features({
				failed_commands_in_a_row: 9,
				failing_test_runs_in_a_row: 9,
				same_region_edits: 9,
				turns_without_progress: 9,
				prefix_tokens: 1e6,
				files_touched: 99,
			}),
		);
		assert.equal(advice.tier, 3);
		assert.equal(advice.effort, "high");
	});

	test("more failures never lower the advised tier", () => {
		let last = 0;
		for (let failures = 0; failures <= 6; failures++) {
			const tier = engine.suggest(features({ failed_commands_in_a_row: failures, failing_test_runs_in_a_row: failures })).tier;
			assert.ok(tier >= last, `tier fell from ${last} to ${tier} at ${failures} failures`);
			last = tier;
		}
		assert.equal(last, 2);
	});

	test("ignores the current tier", () => {
		const a = engine.suggest(features({ current_tier: 1 }));
		const b = engine.suggest(features({ current_tier: 3 }));
		assert.equal(a.tier, b.tier);
	});

	test("refuses weights that do not sum to 1", () => {
		assert.throws(
			() => createScoreEngine({ ...config.score, weights: { ...config.score.weights, files_touched: 0.5 } }),
			/must sum to 1/,
		);
	});
});

describe("engine registry", () => {
	test("creates both engines by name and refuses unknown names", () => {
		assert.equal(createEngine("rules", config).name, "rules");
		assert.equal(createEngine("score", config).name, "score");
		assert.throws(() => createEngine("llm", config), /unknown engine "llm"; known engines: rules, score/);
	});
});

describe("swapping engines changes nothing in the policy code", () => {
	const source = (relative: string) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8");
	const imports = (text: string) => [...text.matchAll(/^import[^;]*?from\s+"([^"]+)"/gms)].map((m) => m[1]);

	test("policy.ts and decide.ts import no engine, only the engine interface", () => {
		assert.deepEqual(
			imports(source("../src/policy.ts")).filter((p) => p.includes("engines")),
			[],
		);
		assert.deepEqual(
			imports(source("../src/decide.ts")).filter((p) => p.includes("engines")),
			["./engines/types.ts"],
		);
		assert.match(source("../src/decide.ts"), /^import type \{[^}]*\} from "\.\/engines\/types\.ts";$/m);
	});

	test("every registered engine runs through the same, unchanged policy", () => {
		const policy = loadFixture();
		const before = JSON.stringify(policy);
		const signals = quietSignals({ failed_commands_in_a_row: 3, prefix_tokens: 2_000 });
		const shapes = new Set<string>();
		for (const name of Object.keys(ENGINES)) {
			const decision = decide({
				policy,
				engine: createEngine(name, config),
				signals,
				current: SMALL,
				paths_touched: ["src/auth/session.py"],
				spent_usd: 0,
				turns_since_last_switch: 10,
				recent_latencies_ms: [],
				expected_output_tokens: 500,
				cache: new CacheTracker(),
				scope: "s",
				now_ms: 0,
				tool_call_models: [],
				quota_remaining: {},
			});
			assert.equal(decision.engine.name, name);
			assert.ok(decision.to.tier >= 2, `${name}: below the auth floor`);
			shapes.add(Object.keys(decision).join(","));
		}
		assert.equal(JSON.stringify(policy), before, "the policy object changed");
		assert.equal(shapes.size, 1, "decisions differ in shape between engines");
	});
});

describe("engine config (plugin/engines.config.yaml)", () => {
	const raw = () => YAML.parse(readFileSync(ENGINES_CONFIG, "utf8"));

	test("loads, deep-frozen", () => {
		assert.equal(config.rules.step_up.failed_commands_in_a_row, 2);
		assert.ok(Object.isFrozen(config.score.weights));
	});

	test("refuses a misspelled key", () => {
		const data = raw();
		data.rules.step_down_after_progres_turns = data.rules.step_down_after_progress_turns;
		delete data.rules.step_down_after_progress_turns;
		assert.throws(
			() => validateEnginesConfig(data),
			(e: unknown) => e instanceof EnginesConfigError && e.message.includes('(did you mean "rules.step_down_after_progress_turns"?)'),
		);
	});

	test("refuses weights that do not sum to 1", () => {
		const data = raw();
		data.score.weights.files_touched = 0.2;
		assert.throws(() => validateEnginesConfig(data), /"score.weights" must sum to 1/);
	});

	test("engine code holds no thresholds or weights of its own", () => {
		for (const file of ["../src/engines/rules.ts", "../src/engines/score.ts"]) {
			const text = readFileSync(fileURLToPath(new URL(file, import.meta.url)), "utf8");
			assert.doesNotMatch(text, /DEFAULT_|=\s*\{\s*failed_commands_in_a_row:\s*\d/, file);
		}
	});
});
