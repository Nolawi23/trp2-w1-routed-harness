import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Pacer, rpmTarget, spacingMs } from "../src/pacer.ts";
import { call, harness, REGISTRY } from "./fake-pi.ts";

describe("pacer", () => {
	test("rpm_target = floor(0.8 x limit), at least 1; spacing = 60 / rpm_target s", () => {
		assert.deepEqual([rpmTarget(15), spacingMs(15)], [12, 5_000]);
		assert.deepEqual([rpmTarget(20), spacingMs(20)], [16, 3_750]);
		assert.deepEqual([rpmTarget(60), spacingMs(60)], [48, 1_250]);
		assert.deepEqual([rpmTarget(1), spacingMs(1)], [1, 60_000]);
	});

	test("each model has its own slots; a slot already past costs no wait", () => {
		const p = new Pacer();
		assert.equal(p.reserve("g/a", 15, 0).wait_ms, 0);
		assert.equal(p.reserve("g/a", 15, 1_000).wait_ms, 4_000);
		assert.equal(p.reserve("g/a", 15, 1_000).wait_ms, 9_000, "slots queue up");
		assert.equal(p.reserve("o/b", 20, 1_000).wait_ms, 0, "another model is not held back");
		assert.equal(p.reserve("g/a", 15, 60_000).wait_ms, 0);
	});
});

describe("router pacing (before_provider_request)", () => {
	// The test fixture's models have rpm 60: target 48, spacing 1,250 ms.
	test("waits for the model's next slot, logs the wait, and starts the latency clock after it", async () => {
		const h = harness();
		await call(h, { latencyMs: 400 }); // request at t+50, answered at t+450
		await call(h, { latencyMs: 700 }); // turn_start at t+450, request at t+500: slot at t+1,300
		assert.deepEqual(h.sleeps, [800]);
		const lines = h.lines();
		const pace = lines.filter((l) => l.type === "pace");
		assert.deepEqual(
			pace.map((l) => [l.call_index, l.retry, l.model, l.rpm_limit, l.rpm_target, l.spacing_ms, l.wait_ms]),
			[[1, 0, "test/small", 60, 48, 1_250, 800]],
		);
		const second = lines.filter((l) => l.type === "decision")[1];
		assert.equal(second.latency_ms, 700, "the wait is not counted as provider latency");
	});

	test("a call whose slot is already free does not wait and writes no pace line", async () => {
		const h = harness();
		await call(h, { latencyMs: 2_000 });
		await call(h, { latencyMs: 2_000 });
		assert.deepEqual(h.sleeps, []);
		assert.equal(h.lines().filter((l) => l.type === "pace").length, 0);
	});

	test("retries are paced too", async () => {
		const h = harness();
		const { pi, clock } = h;
		await pi.emit("turn_start", { turnIndex: 0, timestamp: clock.ms });
		await pi.emit("before_provider_request", { payload: {} });
		clock.tick(100);
		const failed = { role: "assistant" as const, provider: "test", model: "small", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { total: 0 } }, stopReason: "error", errorMessage: "503" };
		await pi.emit("message_end", { message: failed });
		await pi.emit("turn_end", { turnIndex: 0, message: failed });
		await pi.emit("turn_start", { turnIndex: 0, timestamp: clock.ms });
		await pi.emit("before_provider_request", { payload: {} });
		assert.deepEqual(h.sleeps, [1_150]);
		const [pace] = h.lines().filter((l) => l.type === "pace");
		assert.deepEqual([pace.call_index, pace.retry], [0, 1]);
	});

	test("pacing applies with ROUTER_OFF=1", async () => {
		const h = harness({ ROUTER_OFF: "1" });
		await call(h, { latencyMs: 100 });
		await call(h, { latencyMs: 100 });
		assert.equal(h.sleeps.length, 1);
		assert.equal(h.lines().filter((l) => l.type === "pace").length, 1);
	});

	test("after a switch the new model has its own slots", async () => {
		const h = harness();
		await call(h, { latencyMs: 100, tools: [{ toolName: "edit", input: { path: "/work/payments/a.py" }, content: [], details: { patch: "@@ -1 +1 @@" }, isError: false }] });
		assert.equal(h.pi.ctx.model, REGISTRY[2]);
		await call(h, { latencyMs: 100 });
		assert.deepEqual(h.sleeps, [], "test/large has not been called yet");
	});

	test("a model the policy does not list is not paced, with one warning", async () => {
		const h = harness();
		h.pi.ctx.model = { provider: "other", id: "x" };
		await h.pi.emit("before_provider_request", { payload: {} });
		await h.pi.emit("before_provider_request", { payload: {} });
		assert.deepEqual(h.sleeps, []);
		assert.equal(h.stderr.filter((l) => l.includes("not paced")).length, 1);
	});
});
