import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type DecideInput, decide } from "../src/decide.ts";
import { CacheTracker } from "../src/estimator.ts";
import { loadPolicyFile } from "../src/policy.ts";
import { parseQuotaRemaining, QuotaLedger } from "../src/quota.ts";
import { traceProblems } from "../src/trace.ts";
import { assistant, type CallSpec, call, edit, type Harness, harness, usageOf } from "./fake-pi.ts";
import { fixedEngine, LARGE, loadFixture, loadVariant, MEDIUM, POLICY, parseYaml, quietSignals, SMALL } from "./helpers.ts";

const LIGHTNING = { provider: "openrouter", id: "nvidia/nemotron-3.5-lightning:free" };
const FLASH_LITE = { provider: "google", id: "gemini-3.5-flash-lite" };
const LIGHTNING_KEY = "openrouter/nvidia/nemotron-3.5-lightning:free";
const FLASH_LITE_KEY = "google/gemini-3.5-flash-lite";
const runPolicy = loadPolicyFile(POLICY, parseYaml);
const quotaEnv = (n: number) => ({ ROUTER_QUOTA_REMAINING: `{"openrouter_free":${n}}` });
const decisions = (lines: Record<string, any>[]) => lines.filter((l) => l.type === "decision");
const quotaLines = (lines: Record<string, any>[]) => lines.filter((l) => l.type === "quota");

/** A variant of the test fixture where tier 1 ("small") counts toward group "g" (limit 50), guard at 10. */
const guardedFixture = () =>
	loadVariant((d) => {
		d.models[0].daily_quota = { group: "g", limit: 50 };
	});

describe("policy: daily_quota and quota_guard_min_remaining", () => {
	const refused = (change: (d: Record<string, any>) => void, key: RegExp) => assert.throws(() => loadVariant(change), key);

	test("both keys are required; daily_quota may be null", () => {
		assert.deepEqual(
			loadFixture().models.map((m) => m.daily_quota),
			[null, null, null],
		);
		refused((d) => delete d.models[0].daily_quota, /missing key "models\[0\]\.daily_quota"/);
		refused((d) => delete d.quota_guard_min_remaining, /missing key "quota_guard_min_remaining"/);
		refused((d) => {
			d.quota_guard_min_remaining = -1;
		}, /quota_guard_min_remaining/);
	});

	test("a daily_quota needs a group name and a limit of at least 1, and nothing else", () => {
		refused((d) => {
			d.models[0].daily_quota = { group: "", limit: 50 };
		}, /models\[0\]\.daily_quota\.group/);
		refused((d) => {
			d.models[0].daily_quota = { group: "g", limit: 0 };
		}, /models\[0\]\.daily_quota\.limit/);
		refused((d) => {
			d.models[0].daily_quota = { group: "g", limit: 50, reset: "00:00" };
		}, /unknown key "models\[0\]\.daily_quota\.reset"/);
	});

	test("one group has one limit, and the guard minimum may not exceed it", () => {
		refused((d) => {
			d.models[0].daily_quota = { group: "g", limit: 50 };
			d.models[1].daily_quota = { group: "g", limit: 1000 };
		}, /models\[1\]\.daily_quota\.limit.*one group has one limit/);
		refused((d) => {
			d.models[0].daily_quota = { group: "g", limit: 5 };
		}, /quota_guard_min_remaining" is 10, above the daily limit 5 of group "g"/);
	});
});

describe("ROUTER_QUOTA_REMAINING (parseQuotaRemaining)", () => {
	test("a JSON object with a count per group", () => {
		const q = parseQuotaRemaining('{"openrouter_free":37}', runPolicy);
		assert.equal(q.source, "env");
		assert.deepEqual(q.problems, []);
		assert.deepEqual(q.groups.get("openrouter_free"), { limit: 50, reported: 37, start: 37 });
	});

	test("missing or empty: every group starts at 0, and the problem says so", () => {
		for (const text of [undefined, "", "  "]) {
			const q = parseQuotaRemaining(text, runPolicy);
			assert.equal(q.source, "missing");
			assert.equal(q.groups.get("openrouter_free")?.start, 0);
			assert.match(q.problems[0], /not set; every daily_quota group starts at 0/);
		}
	});

	test("not a JSON object: unreadable, every group at 0", () => {
		for (const text of ["37", "[37]", "null", "{openrouter_free: 37}", '"37"']) {
			const q = parseQuotaRemaining(text, runPolicy);
			assert.equal(q.source, "unreadable", text);
			assert.equal(q.groups.get("openrouter_free")?.start, 0, text);
		}
	});

	test("a bad or missing count puts only that group at 0; unknown names are ignored; counts above the limit are cut", () => {
		for (const value of ['"37"', "-1", "3.5", "null"]) {
			const q = parseQuotaRemaining(`{"openrouter_free":${value}}`, runPolicy);
			assert.equal(q.source, "env");
			assert.deepEqual(q.groups.get("openrouter_free"), { limit: 50, reported: null, start: 0 }, value);
			assert.match(q.problems[0], /not an integer >= 0; it starts at 0/);
		}
		const other = parseQuotaRemaining('{"other":5}', runPolicy);
		assert.equal(other.groups.get("openrouter_free")?.start, 0);
		assert.deepEqual(other.problems, [
			'ROUTER_QUOTA_REMAINING names "other", which no policy model\'s daily_quota uses; ignored',
			'ROUTER_QUOTA_REMAINING has no count for group "openrouter_free"; it starts at 0',
		]);
		const high = parseQuotaRemaining('{"openrouter_free":1000}', runPolicy);
		assert.deepEqual(high.groups.get("openrouter_free"), { limit: 50, reported: 1000, start: 50 });
		assert.match(high.problems[0], /above the policy limit 50; cut to 50/);
	});

	test("a policy without daily_quota groups needs no variable", () => {
		const q = parseQuotaRemaining(undefined, loadFixture());
		assert.equal(q.groups.size, 0);
		assert.deepEqual(q.problems, []);
	});

	test("the ledger counts requests to models in a group only, and never goes below 0", () => {
		const ledger = new QuotaLedger(runPolicy, parseQuotaRemaining('{"openrouter_free":2}', runPolicy));
		ledger.count(FLASH_LITE);
		assert.deepEqual(ledger.remaining(), { openrouter_free: 2 });
		for (let i = 0; i < 3; i++) ledger.count(LIGHTNING);
		assert.equal(ledger.used("openrouter_free"), 3);
		assert.deepEqual(ledger.remaining(), { openrouter_free: 0 });
		assert.equal(ledger.groupOf(FLASH_LITE), null);
		assert.equal(ledger.groupOf(LIGHTNING), "openrouter_free");
	});
});

describe("quota_guard (decide, policy/policy.yaml)", () => {
	/** On Flash-Lite, the policy allows a step down (3 progress turns, no failures); the engine advises it. */
	const input = (overrides: Partial<DecideInput> = {}): DecideInput => ({
		policy: runPolicy,
		engine: fixedEngine({ tier: 1, confidence: 1 }),
		signals: quietSignals({ progress_turns_in_a_row: 3, prefix_tokens: 20_000 }),
		current: FLASH_LITE,
		paths_touched: [],
		spent_usd: 0,
		turns_since_last_switch: 10,
		recent_latencies_ms: [],
		expected_output_tokens: 300,
		cache: new CacheTracker(),
		scope: "s",
		now_ms: 1_000_000,
		tool_call_models: [FLASH_LITE_KEY],
		quota_remaining: { openrouter_free: 25 },
		...overrides,
	});

	test("25 left (= quota_guard_min_remaining): the step down goes through", () => {
		const d = decide(input());
		assert.equal(d.rule, "step_down");
		assert.equal(d.to.model, LIGHTNING_KEY);
		assert.ok(!d.rules_fired.some((f) => f.rule === "quota_guard"));
	});

	test("24 left: refused by quota_guard, which names the group, the count and the minimum", () => {
		const d = decide(input({ quota_remaining: { openrouter_free: 24 } }));
		assert.equal(d.rule, "quota_guard");
		assert.equal(d.switched, false);
		assert.equal(d.to.model, FLASH_LITE_KEY);
		assert.deepEqual(
			d.rules_fired.map((f) => f.rule),
			["step_down", "quota_guard"],
		);
		assert.equal(
			d.rules_fired[1].detail,
			"openrouter/nvidia/nemotron-3.5-lightning:free counts toward daily quota group openrouter_free, which has 24 request(s) left today < quota_guard_min_remaining 25; step down refused",
		);
	});

	test("no count for the group: treated as 0, so the step down is refused (fail closed)", () => {
		const d = decide(input({ quota_remaining: {} }));
		assert.equal(d.rule, "quota_guard");
		assert.match(d.rules_fired.at(-1)?.detail ?? "", /has 0 request\(s\) left/);
	});

	test("it also refuses the forced step downs: latency_over_target and the cost ceiling", () => {
		const slow = decide(
			input({
				engine: fixedEngine({ tier: 2 }),
				signals: quietSignals(),
				recent_latencies_ms: [20_000, 20_000, 20_000, 20_000, 20_000],
				quota_remaining: { openrouter_free: 3 },
			}),
		);
		assert.deepEqual(
			slow.rules_fired.map((f) => f.rule),
			["latency_over_target", "quota_guard"],
		);
		assert.equal(slow.to.model, FLASH_LITE_KEY);
		const broke = decide(input({ engine: fixedEngine({ tier: 2 }), signals: quietSignals(), spent_usd: 1.0, quota_remaining: { openrouter_free: 3 } }));
		assert.deepEqual(
			broke.rules_fired.map((f) => f.rule),
			["cost_ceiling", "quota_guard"],
		);
		assert.equal(broke.to.model, FLASH_LITE_KEY);
		assert.equal(broke.ceiling.exceeded, true, "the ceiling is recorded as exceeded");
	});

	test("a step up is never touched by the guard", () => {
		const d = decide(
			input({ current: LIGHTNING, engine: fixedEngine({ tier: 2, confidence: 1 }), tool_call_models: [], quota_remaining: { openrouter_free: 0 } }),
		);
		assert.equal(d.to.model, FLASH_LITE_KEY);
		assert.ok(!d.rules_fired.some((f) => f.rule === "quota_guard"));
	});

	test("with three tiers it stops at the lowest tier that is not guarded", () => {
		const d = decide({
			...input(),
			policy: guardedFixture(),
			current: LARGE,
			engine: fixedEngine({ tier: 3 }),
			signals: quietSignals(),
			recent_latencies_ms: [40_000, 40_000, 40_000, 40_000, 40_000], // fixture target 30,000 ms: down to tier 1
			tool_call_models: [],
			quota_remaining: { g: 9 },
		});
		assert.deepEqual(
			d.rules_fired.map((f) => [f.rule, f.tier]),
			[
				["latency_over_target", 1],
				["quota_guard", 2],
			],
		);
		assert.equal(d.to.model, "test/medium");
		void SMALL;
		void MEDIUM;
	});
});

/** One call whose single attempt saw these HTTP statuses: Pi's provider-level retries, then success. */
async function callWithRetries(h: Harness, statuses: number[], spec: CallSpec = {}): Promise<void> {
	const { pi, clock } = h;
	await pi.emit("turn_start", { turnIndex: 0, timestamp: clock.ms });
	await pi.emit("before_provider_request", { payload: {} });
	for (const status of statuses) await pi.emit("after_provider_response", { status, headers: {} });
	clock.tick(1_000);
	const message = assistant(pi, usageOf(2_000, 300), "toolUse", undefined, spec.tools?.length ?? 0);
	await pi.emit("message_end", { message });
	for (const tool of spec.tools ?? []) await pi.emit("tool_result", tool);
	await pi.emit("turn_end", { turnIndex: 0, message });
}

/** One failed attempt (Pi will retry the call): no HTTP response at all. */
async function failedAttempt(h: Harness): Promise<void> {
	const { pi, clock } = h;
	await pi.emit("turn_start", { turnIndex: 0, timestamp: clock.ms });
	await pi.emit("before_provider_request", { payload: {} });
	clock.tick(500);
	const message = assistant(pi, usageOf(0, 0), "error", "fetch failed");
	await pi.emit("message_end", { message });
	await pi.emit("turn_end", { turnIndex: 0, message });
}

describe("quota counting and the guard through the router (policy/policy.yaml)", () => {
	const start = (env: Record<string, string>, model = LIGHTNING) => {
		const h = harness({ ROUTER_POLICY: POLICY, ...env }, {}, model);
		h.pi.ctx.modelRegistry = { find: (provider, id) => [LIGHTNING, FLASH_LITE].find((m) => m.provider === provider && m.id === id) };
		return h;
	};

	test("counts every request to Lightning: attempts, provider-level retries, failed attempts", async () => {
		const h = start({ ...quotaEnv(30), ROUTER_OFF: "1" });
		await callWithRetries(h, [429, 429, 200]); // 1 attempt, 3 HTTP requests
		await failedAttempt(h); // 1 request, no response
		await callWithRetries(h, [200]); // Pi's retry of that call: 1 request
		await call(h); // the fake's plain call fires no after_provider_response: 1 request
		await h.pi.emit("session_shutdown", { reason: "quit" });
		const lines = h.lines();
		for (const l of lines) assert.deepEqual(traceProblems(l), [], `${l.type} line matches the trace schema`);
		const [first, last] = quotaLines(lines);
		assert.equal(first.phase, "start");
		assert.deepEqual(first.groups, [{ group: "openrouter_free", limit: 50, reported: 30, start: 30, requests: 0, remaining: 30 }]);
		assert.equal(first.source, "env");
		assert.deepEqual(first.problems, []);
		assert.equal(last.phase, "end");
		assert.deepEqual(last.groups[0], { group: "openrouter_free", limit: 50, reported: 30, start: 30, requests: 6, remaining: 24 });
		assert.equal(lines.at(-1)?.type, "task_end", "the end quota line comes just before task_end");
		assert.equal(lines.at(-2)?.type, "quota");
	});

	test("requests to Flash-Lite are not counted", async () => {
		const h = start({ ...quotaEnv(30), ROUTER_OFF: "1" }, FLASH_LITE);
		await callWithRetries(h, [503, 200]);
		await call(h);
		await h.pi.emit("session_shutdown", { reason: "quit" });
		assert.equal(quotaLines(h.lines())[1].groups[0].requests, 0);
	});

	test("Best from Flash-Lite with 24 left: three progress turns, then quota_guard keeps Flash-Lite", async () => {
		const h = start(quotaEnv(24), FLASH_LITE);
		for (let i = 0; i < 5; i++) await call(h, { tools: [edit(`/work/f${i}.py`)] });
		await h.pi.emit("session_shutdown", { reason: "quit" });
		const d = decisions(h.lines());
		const guarded = d.filter((x) => x.rule === "quota_guard");
		assert.ok(guarded.length > 0, "the guard fired");
		assert.ok(guarded.every((x) => x.rules_fired.some((f: any) => f.rule === "step_down") && x.chosen.model === FLASH_LITE_KEY));
		assert.deepEqual(h.pi.setModelCalls, [], "Pi is never asked to switch");
		const finished = d.filter((x) => x.call_state === "finished");
		assert.equal(finished.length, 5);
		assert.ok(finished.every((x) => x.reported_usage.model === FLASH_LITE_KEY), "every call ran on Flash-Lite");
	});

	test("Best from Flash-Lite with 25 left: the same run steps down to Lightning", async () => {
		const h = start(quotaEnv(25), FLASH_LITE);
		for (let i = 0; i < 5; i++) await call(h, { tools: [edit(`/work/f${i}.py`)] });
		await h.pi.emit("session_shutdown", { reason: "quit" });
		assert.deepEqual(h.pi.setModelCalls, [LIGHTNING_KEY]);
		assert.ok(!decisions(h.lines()).some((x) => x.rule === "quota_guard"));
	});

	test("routing on without ROUTER_QUOTA_REMAINING: logged on stderr and in the quota line; no step down", async () => {
		const h = start({}, FLASH_LITE);
		for (let i = 0; i < 5; i++) await call(h, { tools: [edit(`/work/f${i}.py`)] });
		await h.pi.emit("session_shutdown", { reason: "quit" });
		const lines = h.lines();
		const q = quotaLines(lines)[0];
		assert.equal(q.source, "missing");
		assert.equal(q.groups[0].start, 0);
		assert.match(q.problems[0], /ROUTER_QUOTA_REMAINING is not set/);
		assert.ok(h.stderr.some((s) => /router: ROUTER_QUOTA_REMAINING: .*not set/.test(s)));
		assert.ok(decisions(lines).some((x) => x.rule === "quota_guard"));
		assert.deepEqual(h.pi.setModelCalls, []);
	});

	test("routing off without the variable: recorded in the quota line, nothing on stderr", async () => {
		const h = start({ ROUTER_OFF: "1" }, FLASH_LITE);
		await call(h);
		await h.pi.emit("session_shutdown", { reason: "quit" });
		assert.equal(quotaLines(h.lines())[0].source, "missing");
		assert.ok(!h.stderr.some((s) => s.includes("ROUTER_QUOTA_REMAINING")));
	});

	test("the guard sees the session's own requests: up from Lightning, then the step back down is refused", async () => {
		// 27 left at the start. Lightning spends 4 or more of them before the step up, so fewer than 25 remain.
		const h = start(quotaEnv(27), LIGHTNING);
		for (let i = 0; i < 8 && h.pi.setModelCalls.length === 0; i++) await call(h); // no progress: the engine advises up
		assert.deepEqual(h.pi.setModelCalls, [FLASH_LITE_KEY], "stepped up to Flash-Lite");
		for (let i = 0; i < 5; i++) await call(h, { tools: [edit(`/work/f${i}.py`)] }); // progress: the engine advises down
		await h.pi.emit("session_shutdown", { reason: "quit" });
		const lines = h.lines();
		const used = quotaLines(lines)[1].groups[0].requests;
		assert.ok(used >= 3 && 27 - used < 25, `Lightning made ${used} request(s)`);
		const guarded = decisions(lines).filter((x) => x.rule === "quota_guard");
		assert.ok(guarded.length > 0);
		assert.match(guarded[0].rules_fired.at(-1).detail, new RegExp(`has ${27 - used} request\\(s\\) left today < quota_guard_min_remaining 25`));
		assert.deepEqual(h.pi.setModelCalls, [FLASH_LITE_KEY], "no second switch");
	});
});
