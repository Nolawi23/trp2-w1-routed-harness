import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type DecideInput, decide, floorFor } from "../src/decide.ts";
import { CacheTracker } from "../src/estimator.ts";
import { requireModel } from "../src/policy.ts";
import { fixedEngine, LARGE, loadFixture, loadVariant, MEDIUM, quietSignals, SMALL } from "./helpers.ts";

const policy = loadFixture();

const input = (overrides: Partial<DecideInput> = {}): DecideInput => ({
	policy,
	engine: fixedEngine({ tier: 1 }),
	signals: quietSignals(),
	current: SMALL,
	paths_touched: [],
	spent_usd: 0,
	turns_since_last_switch: 10,
	recent_latencies_ms: [],
	expected_output_tokens: 500,
	cache: new CacheTracker(),
	scope: "s",
	now_ms: 1_000_000,
	tool_call_models: [],
	quota_remaining: {},
	...overrides,
});

describe("floors", () => {
	test("an engine answer below a floor is raised to the floor, and the record names the rule", () => {
		const decision = decide(input({ engine: fixedEngine({ tier: 1 }), paths_touched: ["src/payments/charge.py"] }));
		assert.equal(decision.engine.output.tier, 1);
		assert.equal(decision.to.tier, 3);
		assert.equal(decision.to.model, "test/large");
		assert.equal(decision.switched, true);
		assert.equal(decision.rule, "floor");
		assert.deepEqual(decision.floor, { tier: 3, globs: ["**/payments/**"] });

		const line = JSON.stringify(decision);
		assert.ok(!line.includes("\n"), "one decision must be one JSONL line");
		const record = JSON.parse(line);
		assert.equal(record.rule, "floor");
		assert.match(record.rules_fired.at(-1).detail, /\*\*\/payments\/\*\* -> minimum tier 3/);
	});

	test("the highest matching floor wins", () => {
		assert.deepEqual(floorFor(policy, ["auth/login.py", "payments/x.py"]), { tier: 3, globs: ["**/payments/**"] });
		assert.deepEqual(floorFor(policy, ["README.md"]), { tier: 1, globs: [] });
	});

	test("a cooldown cannot keep the run below its floor", () => {
		const decision = decide(input({ engine: fixedEngine({ tier: 2 }), paths_touched: ["auth/x.py"], turns_since_last_switch: 0 }));
		assert.equal(decision.to.tier, 2);
		assert.equal(decision.switched, true);
	});

	test("the cost ceiling cannot push below the floor", () => {
		const decision = decide(
			input({ engine: fixedEngine({ tier: 3 }), current: LARGE, paths_touched: ["payments/x.py"], spent_usd: 4.99 }),
		);
		assert.equal(decision.to.tier, 3);
		assert.equal(decision.rule, "cost_ceiling");
		assert.equal(decision.ceiling.exceeded, true);
	});
});

describe("policy step rules", () => {
	test("a step-up signal forces one tier up over the engine's advice", () => {
		const decision = decide(input({ signals: quietSignals({ failing_test_runs_in_a_row: 2 }) }));
		assert.equal(decision.to.tier, 2);
		assert.equal(decision.rule, "step_up");
		assert.match(decision.rules_fired[0].detail, /failing_test_runs_in_a_row=2 >= 2/);
	});

	test("a step down is blocked until every step-down condition holds", () => {
		const decision = decide(input({ current: LARGE, signals: quietSignals({ progress_turns_in_a_row: 2 }) }));
		assert.equal(decision.to.tier, 3);
		assert.equal(decision.rule, "step_down_blocked");
	});

	test("a step down is one tier at most", () => {
		const decision = decide(input({ current: LARGE, signals: quietSignals({ progress_turns_in_a_row: 3 }) }));
		assert.equal(decision.to.tier, 2);
		assert.equal(decision.rule, "step_down");
	});
});

describe("cost ceiling", () => {
	test("picks the highest tier whose next call fits under the ceiling", () => {
		// Next call, 20k prefix + 500 output, all cold: small $0.027, medium $0.081, large $0.27.
		const decision = decide(input({ engine: fixedEngine({ tier: 3 }), current: MEDIUM, spent_usd: 4.9 }));
		assert.equal(decision.to.tier, 2);
		assert.equal(decision.rule, "cost_ceiling");
		assert.equal(decision.ceiling.exceeded, false);
	});
});

describe("no-switch rules", () => {
	test("a cooldown vetoes an advised switch", () => {
		const decision = decide(input({ engine: fixedEngine({ tier: 2 }), turns_since_last_switch: 1 }));
		assert.equal(decision.to.tier, 1);
		assert.equal(decision.rule, "no_switch_cooldown");
		assert.notEqual(decision.estimate.proposed, null, "the vetoed switch is still priced");
	});

	test("low engine confidence vetoes an advised switch", () => {
		const decision = decide(input({ engine: fixedEngine({ tier: 2, confidence: 0.5 }) }));
		assert.equal(decision.to.tier, 1);
		assert.equal(decision.rule, "no_switch_low_confidence");
	});
});

describe("switch-cost check", () => {
	test("refuses a step up whose next call costs too much more than staying", () => {
		const cache = new CacheTracker();
		cache.recordCall("s", requireModel(policy, SMALL), 999_000, 200_000);
		// stay: small warm 200k cached = $0.022; switch: large cold 200k at $12.5/M = $2.52.
		const decision = decide(input({ engine: fixedEngine({ tier: 3 }), cache, signals: quietSignals({ prefix_tokens: 200_000 }) }));
		assert.equal(decision.to.tier, 1);
		assert.equal(decision.rule, "switch_cost_step_up_premium");
		assert.ok(decision.estimate.proposed && decision.estimate.proposed.delta_usd > 2);
	});

	test("refuses a step down that does not pay back in time", () => {
		const strict = loadVariant((d) => {
			d.no_switch.max_step_down_payback_calls = 1;
		});
		const cache = new CacheTracker();
		cache.recordCall("s", requireModel(strict, LARGE), 999_000, 100_000);
		const decision = decide(
			input({
				policy: strict,
				cache,
				current: LARGE,
				engine: fixedEngine({ tier: 2 }),
				signals: quietSignals({ prefix_tokens: 100_000, progress_turns_in_a_row: 3 }),
			}),
		);
		assert.equal(decision.to.tier, 3);
		assert.equal(decision.rule, "switch_cost_step_down_payback");
		// stay $0.12, switch $0.381: +$0.261 now; steady saving $0.084 per call -> about 3.1 calls.
		assert.ok(decision.estimate.proposed?.payback_calls && decision.estimate.proposed.payback_calls > 3);
	});

	test("every switch that happens is priced first", () => {
		const decision = decide(input({ engine: fixedEngine({ tier: 2 }) }));
		assert.equal(decision.switched, true);
		assert.equal(decision.rule, "engine");
		assert.equal(decision.estimate.proposed?.switch.model, decision.to.model);
		assert.equal(decision.estimate.proposed?.stay.model, decision.from.model);
	});
});

describe("guards", () => {
	test("an out-of-range engine answer is clamped and recorded", () => {
		const decision = decide(input({ engine: fixedEngine({ tier: 7 }) }));
		assert.equal(decision.to.tier, 3);
		assert.equal(decision.rules_fired[0].rule, "engine_out_of_range");
	});

	test("a current model outside the policy is refused: no default tier", () => {
		assert.throws(() => decide(input({ current: { provider: "test", id: "unlisted" } })), /no default tier/);
	});
});

describe("cost ceiling counts the task's spend so far", () => {
	// Next call, 20k prefix + 500 output, cold: small $0.027, medium $0.081. Ceiling $5.
	test("a next call that fits alone is refused when spend so far + next call exceeds the ceiling", () => {
		const decision = decide(input({ engine: fixedEngine({ tier: 2 }), spent_usd: 4.95 }));
		// The next call alone ($0.081) is far under the $5 ceiling; only spend so far + next call is over.
		assert.equal(decision.to.tier, 1);
		assert.equal(decision.estimate.proposed, null, "the ceiling settled before any switch was proposed");
		assert.equal(decision.rule, "cost_ceiling");
		assert.match(decision.rules_fired.at(-1)?.detail ?? "", /spent \$4\.950000 \+ next call \$0\.081000 on tier 2 > ceiling \$5\.000000/);
	});

	test("the same switch goes ahead when spend so far + next call fits", () => {
		const decision = decide(input({ engine: fixedEngine({ tier: 2 }), spent_usd: 4.9 }));
		assert.equal(decision.to.tier, 2);
		assert.equal(decision.rule, "engine");
		assert.ok(Math.abs(decision.ceiling.projected_usd - 4.981) < 1e-9);
	});
});

describe("latency_over_target", () => {
	const slow = [40_000, 41_000, 39_000, 45_000, 50_000]; // median 41,000 ms > target 30,000

	test("a slow current model sends the run to the cheapest allowed tier, logged as its own rule", () => {
		const decision = decide(input({ engine: fixedEngine({ tier: 2 }), current: MEDIUM, recent_latencies_ms: slow }));
		assert.equal(decision.to.tier, 1);
		assert.equal(decision.rule, "latency_over_target");
		assert.deepEqual(decision.latency, { target_ms: 30_000, recent_ms: slow, median_ms: 41_000, over_target: true });
		assert.match(decision.rules_fired[0].detail, /median of the last 5 calls on test\/medium is 41000 ms > target 30000 ms/);
	});

	test("does not apply when a step-up signal fired in that turn", () => {
		const decision = decide(
			input({ engine: fixedEngine({ tier: 2 }), current: MEDIUM, recent_latencies_ms: slow, signals: quietSignals({ failing_test_runs_in_a_row: 2 }) }),
		);
		assert.equal(decision.to.tier, 3);
		assert.equal(decision.rule, "step_up");
		assert.equal(decision.latency.over_target, true);
		assert.ok(!decision.rules_fired.some((r) => r.rule === "latency_over_target"));
	});

	test("never goes below the floor", () => {
		const decision = decide(
			input({ engine: fixedEngine({ tier: 2 }), current: MEDIUM, recent_latencies_ms: slow, paths_touched: ["auth/x.py"] }),
		);
		assert.equal(decision.to.tier, 2);
		assert.equal(decision.rule, "latency_over_target");
	});

	test("needs a full window of 5 calls and uses the median, not the mean", () => {
		const fewer = decide(input({ engine: fixedEngine({ tier: 2 }), current: MEDIUM, recent_latencies_ms: slow.slice(1) }));
		assert.equal(fewer.latency.median_ms, null);
		assert.equal(fewer.rule, "engine");
		const spiky = decide(input({ engine: fixedEngine({ tier: 2 }), current: MEDIUM, recent_latencies_ms: [10_000, 10_000, 10_000, 90_000, 90_000] }));
		assert.equal(spiky.latency.median_ms, 10_000);
		assert.equal(spiky.latency.over_target, false);
		assert.equal(spiky.to.tier, 2);
	});
});
