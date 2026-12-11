import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { PLUGIN_VERSION, RECEIPT_JSON, RECEIPT_TXT, ROUTE_TXT, startRouter, TRACE_FILE } from "../src/router.ts";
import { fillTrace, traceProblems } from "../src/trace.ts";
import { assistant, bash, call, edit, FakePi, harness, readTrace, usageOf } from "./fake-pi.ts";
import { ENGINES_CONFIG, FIXTURE, parseYaml } from "./helpers.ts";

const PAYMENTS = edit("/work/src/payments/pay.py"); // floor: **/payments/** -> tier 3
const types = (lines: Record<string, any>[]) => lines.map((l) => l.type);
const decisions = (lines: Record<string, any>[]) => lines.filter((l) => l.type === "decision");

describe("router: loading", () => {
	test("writes plugin_loaded with plugin, policy and Pi versions and the engine; registers every hook", () => {
		const h = harness({ ROUTER_ENGINE: "score" });
		const [loaded] = h.lines();
		assert.deepEqual(
			{ ...loaded, timestamp: "x" },
			{
				type: "plugin_loaded",
				schema_version: 1,
				timestamp: "x",
				task_id: "task-1",
				plugin_version: PLUGIN_VERSION,
				policy_version: 1,
				policy_file: FIXTURE,
				engine: "score",
				pi_version: "1.8.0",
				routing: "on",
				engines_config_file: ENGINES_CONFIG,
				switch_test: false,
				pi_retry: {
					settings_file: join(h.dir, "pi-agent", "settings.json"),
					found: false,
					max_retries: null,
					base_delay_ms: null,
					provider_max_retries: null,
				},
				cwd: "/work",
			},
		);
		assert.deepEqual(
			[...h.pi.handlers.keys()].sort(),
			["after_provider_response", "before_provider_request", "message_end", "session_compact", "session_shutdown", "tool_result", "turn_end", "turn_start"],
		);
	});

	test("missing ROUTER_TRACE_DIR: error on stderr, throws, writes nothing", () => {
		const stderr: string[] = [];
		assert.throws(
			() =>
				startRouter(new FakePi(), {
					env: { ROUTER_POLICY: FIXTURE, ROUTER_ENGINE: "rules", ROUTER_TASK_ID: "t" },
					parseYaml,
					piVersion: "1.8.0",
					enginesConfigFile: ENGINES_CONFIG,
					stderr: (t) => stderr.push(t),
				}),
			/ROUTER_TRACE_DIR is not set/,
		);
		assert.match(stderr.join("\n"), /ROUTER_TRACE_DIR is not set/);
	});

	test("anything else missing or invalid: one load_error line listing every problem, then throws", () => {
		const dir = mkdtempSync(join(tmpdir(), "router-load-"));
		const stderr: string[] = [];
		const pi = new FakePi();
		assert.throws(
			() =>
				startRouter(pi, {
					env: { ROUTER_TRACE_DIR: dir, ROUTER_ENGINE: "magic", ROUTER_POLICY: join(dir, "missing.yaml"), ROUTER_OFF: "yes" },
					parseYaml,
					piVersion: "1.8.0",
					enginesConfigFile: ENGINES_CONFIG,
					stderr: (t) => stderr.push(t),
				}),
			/refused to load \(4 problem\(s\)/,
		);
		const lines = readTrace(dir);
		assert.equal(lines.length, 1);
		const [line] = lines;
		assert.equal(line.type, "load_error");
		assert.equal(line.task_id, null);
		assert.deepEqual(traceProblems(line), []);
		assert.match(line.problems[0], /ROUTER_TASK_ID is not set/);
		assert.match(line.problems[1], /ROUTER_ENGINE must be one of rules, score, got "magic"/);
		assert.match(line.problems[2], /ROUTER_OFF must be "1", "0" or unset/);
		assert.match(line.problems[3], /ROUTER_POLICY ".*missing\.yaml": .*/);
		assert.equal(pi.handlers.size, 0, "no handler is registered");
		assert.match(stderr.join("\n"), /refused to load/);
	});

	test("an invalid policy is a load error with the loader's message", () => {
		const dir = mkdtempSync(join(tmpdir(), "router-load-"));
		assert.throws(
			() =>
				startRouter(new FakePi(), {
					env: { ROUTER_TRACE_DIR: dir, ROUTER_ENGINE: "rules", ROUTER_POLICY: ENGINES_CONFIG, ROUTER_TASK_ID: "t" },
					parseYaml,
					piVersion: "1.8.0",
					enginesConfigFile: ENGINES_CONFIG,
					stderr: () => {},
				}),
			/policy refused/,
		);
		assert.equal(readTrace(dir)[0].task_id, "t");
	});
});

describe("router: per call", () => {
	test("the first call gets its decision at turn_start; usage, latency and stop reason fill its line", async () => {
		const h = harness();
		await call(h, { usage: usageOf(1_200, 400, 18_000, 0, 0.0123), latencyMs: 2_100, stopReason: "toolUse" });
		const [first] = decisions(h.lines());
		assert.equal(first.call_index, 0);
		assert.equal(first.call_state, "finished");
		assert.equal(first.from.model, "test/small");
		assert.equal(first.reported_usage.prompt_tokens, 19_200, "prompt = input + cacheRead + cacheWrite");
		assert.equal(first.reported_usage.stop_reason, "toolUse");
		assert.equal(first.latency_ms, 2_100, "latency is timed from before_provider_request, not turn_start");
		assert.deepEqual(first.next_prompt, {
			tokens: 0,
			last_prompt_tokens: 0,
			last_output_tokens: 0,
			tool_result_chars: 0,
			method: "estimate: last prompt + last output + new tool-result chars / 4",
		});
	});

	test("without before_provider_request, latency falls back to turn_start", async () => {
		const h = harness();
		await h.pi.emit("turn_start", { turnIndex: 0, timestamp: h.clock.ms });
		h.clock.tick(700);
		await h.pi.emit("message_end", { message: assistant(h.pi, usageOf(100, 10), "stop") });
		assert.equal(decisions(h.lines())[0].latency_ms, 700);
	});

	test("the next call's decision is made at turn_end, with the prompt estimate from last prompt + output + tool text / 4", async () => {
		const h = harness();
		const tool = bash("ls", 0, "x".repeat(400));
		await call(h, { usage: usageOf(1_000, 200, 3_000, 0), tools: [tool] });
		const lines = h.lines();
		const second = h.router.writer.hasPending(1);
		assert.ok(second, "call 1's decision is pending after turn_end");
		await h.pi.emit("session_shutdown", { reason: "quit" });
		const pending = decisions(h.lines()).find((d) => d.call_index === 1)!;
		const chars = tool.content[0].text!.length;
		assert.deepEqual(pending.next_prompt, {
			tokens: 4_000 + 200 + Math.ceil(chars / 4),
			last_prompt_tokens: 4_000,
			last_output_tokens: 200,
			tool_result_chars: chars,
			method: "estimate: last prompt + last output + new tool-result chars / 4",
		});
		assert.equal(pending.call_state, "not_sent", "the agent stopped before call 1");
		assert.equal(decisions(lines).length, 1);
	});

	test("a switch is looked up in Pi's model registry and applied with pi.setModel; the next call runs on it", async () => {
		const h = harness();
		await call(h, { tools: [PAYMENTS] });
		assert.deepEqual(h.pi.setModelCalls, ["test/large"]);
		await call(h);
		const [, second] = decisions(h.lines());
		assert.equal(second.rule, "floor");
		assert.equal(second.switched, true);
		assert.deepEqual(second.applied, { set_model: "ok", model: "test/large", effort: "not_applied" });
		assert.equal(second.reported_usage.model, "test/large");
		assert.ok(["low", "medium", "high"].includes(second.chosen.effort), "the engine's effort is recorded");
	});

	test("setModel returning false: logged, the current model is kept", async () => {
		const h = harness();
		h.pi.setModelResult = false;
		await call(h, { tools: [PAYMENTS] });
		await call(h);
		const [, second] = decisions(h.lines());
		assert.equal(second.switched, true);
		assert.deepEqual(second.applied, { set_model: "refused", model: "test/small", effort: "not_applied" });
		assert.equal(second.reported_usage.model, "test/small");
		assert.match(h.stderr.join("\n"), /setModel\("test\/large"\) returned false/);
	});

	test("a model Pi's registry does not know: not_found, no setModel call", async () => {
		const h = harness();
		h.pi.ctx.modelRegistry = { find: () => undefined };
		await call(h, { tools: [PAYMENTS] });
		await h.pi.emit("session_shutdown", { reason: "quit" });
		assert.deepEqual(h.pi.setModelCalls, []);
		assert.equal(decisions(h.lines())[1].applied.set_model, "not_found");
	});

	test("a failed attempt: provider_error line with HTTP status and retry number; the retry keeps the call's decision", async () => {
		const h = harness();
		const { pi, clock } = h;
		// attempt 0 fails with 429
		await pi.emit("turn_start", { turnIndex: 0, timestamp: clock.ms });
		await pi.emit("before_provider_request", { payload: {} });
		clock.tick(300);
		await pi.emit("after_provider_response", { status: 429, headers: {} });
		const failed = assistant(pi, usageOf(0, 0), "error", "429 RESOURCE_EXHAUSTED");
		await pi.emit("message_end", { message: failed });
		await pi.emit("turn_end", { turnIndex: 0, message: failed });
		// attempt 1 fails without an HTTP status (network)
		await pi.emit("turn_start", { turnIndex: 0, timestamp: clock.ms });
		await pi.emit("before_provider_request", { payload: {} });
		clock.tick(200);
		const failed2 = assistant(pi, usageOf(0, 0), "error", "fetch failed");
		await pi.emit("message_end", { message: failed2 });
		await pi.emit("turn_end", { turnIndex: 0, message: failed2 });
		// attempt 2 succeeds
		await call(h, { latencyMs: 900 });

		const lines = h.lines();
		const errors = lines.filter((l) => l.type === "provider_error");
		assert.deepEqual(
			errors.map((e) => [e.call_index, e.retry, e.http_status, e.message, e.latency_ms]),
			[
				[0, 0, 429, "429 RESOURCE_EXHAUSTED", 300],
				[0, 1, null, "fetch failed", 200],
			],
		);
		const ds = decisions(lines);
		assert.equal(ds.length, 1, "one decision for call 0, finished by the third attempt");
		assert.equal(ds[0].call_index, 0);
		assert.equal(ds[0].latency_ms, 900, "latency of the attempt that answered");
		await pi.emit("session_shutdown", { reason: "quit" });
		const receipt = JSON.parse(readFileSync(join(h.dir, RECEIPT_JSON), "utf8"));
		assert.equal(receipt.failed_attempts, 2);
		assert.equal(receipt.calls, 1);
		const next = decisions(h.lines()).find((d) => d.call_index === 1)!;
		assert.equal(next.engine.input.turn_index, 1, "failed attempts are not turns");
		assert.equal(next.engine.input.turns_without_progress, 1);
	});

	test("a call whose every attempt failed: the decision is written as no_response; the task ends as error", async () => {
		const h = harness();
		const { pi } = h;
		await pi.emit("turn_start", { turnIndex: 0, timestamp: h.clock.ms });
		await pi.emit("before_provider_request", { payload: {} });
		const failed = assistant(pi, usageOf(0, 0), "error", "500");
		await pi.emit("message_end", { message: failed });
		await pi.emit("turn_end", { turnIndex: 0, message: failed });
		await pi.emit("session_shutdown", { reason: "quit" });
		const lines = h.lines();
		assert.equal(decisions(lines)[0].call_state, "no_response");
		assert.equal(lines.at(-1)!.outcome.pi_status, "error");
	});
});

describe("router: run signals reach the engine", () => {
	test("two failing commands in a row: the rules engine advises a step up for the next call", async () => {
		const h = harness();
		await call(h, { tools: [bash("make", 2), bash("make", 2)] });
		await h.pi.emit("session_shutdown", { reason: "quit" });
		const next = decisions(h.lines())[1];
		assert.equal(next.engine.input.failed_commands_in_a_row, 2);
		assert.equal(next.engine.output.tier, 2);
	});

	test("failing test runs, same-region edits and turns without progress are counted", async () => {
		const h = harness();
		const pytestFail = bash("python -m pytest -q", 1, "=== 1 failed, 2 passed in 0.31s ===");
		await call(h, { tools: [pytestFail, edit("/work/a.py", "@@ -5,2 +5,3 @@\n")] });
		await call(h, { tools: [pytestFail, edit("/work/a.py", "@@ -6,2 +6,2 @@\n")] });
		await call(h, { tools: [bash("ls", 0)] }); // no edit, no new test result
		await call(h, { tools: [bash("python -m pytest -q", 1, "=== 1 failed, 2 passed in 0.12s ===")] }); // same result: no progress
		await h.pi.emit("session_shutdown", { reason: "quit" });
		const last = decisions(h.lines()).at(-1)!.engine.input;
		assert.equal(last.failing_test_runs_in_a_row, 3);
		assert.equal(last.same_region_edits, 2);
		assert.equal(last.turns_without_progress, 2);
		assert.equal(last.files_touched, 1);
		assert.equal(last.turn_index, 4);
	});
});

describe("router: off switch", () => {
	test("ROUTER_OFF=1: routing_off line, usage lines only, the model never changes", async () => {
		const h = harness({ ROUTER_OFF: "1" });
		await call(h, { tools: [PAYMENTS] });
		await call(h, { usage: usageOf(500, 50, 1_500) });
		await h.pi.emit("session_shutdown", { reason: "quit" });
		const lines = h.lines();
		assert.deepEqual(
			types(lines),
			["plugin_loaded", "routing_off", "quota", "usage", "pace", "usage", "quota", "task_end"],
			"pacing still applies",
		);
		assert.equal(lines[0].routing, "off");
		assert.deepEqual(h.pi.setModelCalls, []);
		assert.equal(lines[5].reported_usage.prompt_tokens, 2_000);
		assert.equal(lines[7].outcome.calls, 2);
		assert.match(readFileSync(join(h.dir, ROUTE_TXT), "utf8"), /routing is off/);
		assert.equal(JSON.parse(readFileSync(join(h.dir, RECEIPT_JSON), "utf8")).routing, "off");
	});
});

describe("router: compaction", () => {
	test("session_compact resets the session's cache and writes a compaction line", async () => {
		const h = harness();
		await call(h, { usage: usageOf(500, 100, 4_000) }); // 4,500-token prompt: cached for test/small (min 1000)
		await call(h, { usage: usageOf(500, 100, 4_000) });
		const warm = decisions(h.lines())[1].estimate.stay.warm;
		await h.pi.emit("session_compact", { reason: "threshold", willRetry: false });
		await h.pi.emit("session_shutdown", { reason: "quit" });
		const lines = h.lines();
		const compaction = lines.find((l) => l.type === "compaction")!;
		assert.deepEqual(
			{ call_index: compaction.call_index, reason: compaction.reason, will_retry: compaction.will_retry, scope: compaction.scope },
			{ call_index: 2, reason: "threshold", will_retry: false, scope: "session" },
		);
		assert.equal(warm, true, "warm before the compaction");
	});

	test("a decision made after a compaction sees a cold cache; without the compaction it is warm", async () => {
		const nextWarmth = async (compact: boolean) => {
			const h = harness();
			const { pi, clock } = h;
			await pi.emit("turn_start", { turnIndex: 0, timestamp: clock.ms });
			await pi.emit("before_provider_request", { payload: {} });
			const message = assistant(pi, usageOf(500, 100, 4_000)); // 4,500-token prompt: cacheable on test/small
			await pi.emit("message_end", { message });
			if (compact) await pi.emit("session_compact", { reason: "manual", willRetry: false });
			await pi.emit("turn_end", { turnIndex: 0, message }); // decides call 1
			await pi.emit("session_shutdown", { reason: "quit" });
			return decisions(h.lines())[1].estimate.stay.warm;
		};
		assert.equal(await nextWarmth(false), true);
		assert.equal(await nextWarmth(true), false);
	});
});

describe("router: handler errors", () => {
	test("a handler that fails writes handler_error and re-throws (Pi logs it and carries on)", async () => {
		const h = harness();
		h.pi.ctx.model = undefined;
		await assert.rejects(h.pi.emit("turn_start", { turnIndex: 0, timestamp: h.clock.ms }), /no current model/);
		const line = h.lines().find((l) => l.type === "handler_error")!;
		assert.deepEqual([line.event, line.message], ["turn_start", "Pi has no current model to route from"]);
	});
});

describe("router: session_shutdown", () => {
	test("task_end, receipt.json, receipt.txt and route.txt", async () => {
		const h = harness();
		await call(h, { usage: usageOf(2_000, 500, 0, 0, 0.004), tools: [PAYMENTS] });
		await call(h, { usage: usageOf(1_000, 400, 3_000, 0, 0.02), stopReason: "stop" });
		await h.pi.emit("session_shutdown", { reason: "quit" });
		await h.pi.emit("session_shutdown", { reason: "quit" }); // a second shutdown writes nothing more

		const lines = h.lines();
		for (const line of lines) assert.deepEqual(traceProblems(line), [], JSON.stringify(line));
		assert.equal(lines.filter((l) => l.type === "task_end").length, 1);
		const end = lines.at(-1)!;
		// small: 2000 x 1 + 500 x 4 = 4000 -> 0.004; large: 1000 x 10 + 3000 x 1 + 400 x 40 = 29000 -> 0.029
		assert.equal(end.outcome.pi_status, "completed");
		assert.equal(end.outcome.calls, 2);
		assert.ok(Math.abs(end.outcome.total_cost_usd - 0.033) < 1e-12);

		const receipt = JSON.parse(readFileSync(join(h.dir, RECEIPT_JSON), "utf8"));
		assert.deepEqual(
			receipt.model_mix.map((m: any) => [m.model, m.tier, m.calls]),
			[
				["test/large", 3, 1],
				["test/small", 1, 1],
			],
		);
		assert.ok(Math.abs(receipt.cost_usd.at_policy_prices - 0.033) < 1e-12);
		assert.ok(Math.abs(receipt.cost_usd.reported_by_pi - 0.024) < 1e-12);
		assert.equal(receipt.cache.hit_rate, 3_000 / 6_000, "cacheRead / prompt tokens");
		// pinned to test/large: 0.029 + (2000 x 10 + 500 x 40) / 1e6 = 0.069
		assert.equal(receipt.pinned_a.label, "estimate");
		assert.equal(receipt.pinned_a.model, "test/large");
		assert.ok(Math.abs(receipt.pinned_a.cost_usd - 0.069) < 1e-12);
		assert.match(receipt.pinned_a.method, /priced at this model's policy prices/);
		assert.equal(receipt.switches, 1);

		const text = readFileSync(join(h.dir, RECEIPT_TXT), "utf8");
		assert.match(text, /Cache hit rate: 50\.0%/);
		assert.match(text, /Pinned to test\/large \(estimate\): \$0\.0690, routing saved \$0\.0360/);

		const route = readFileSync(join(h.dir, ROUTE_TXT), "utf8");
		assert.equal(route, h.router.routeText());
		assert.match(route, /call 1: switch test\/small \(tier 1\) -> test\/large \(tier 3\)\. Settled by floor\./);
		assert.match(route, /call 0: stay on test\/small/);

		// the post-run fill reads this trace as it is
		assert.equal(fillTrace(readFileSync(join(h.dir, TRACE_FILE), "utf8"), 1).trim().split("\n").length, lines.length);
		assert.ok(existsSync(join(h.dir, RECEIPT_TXT)));
	});
});
