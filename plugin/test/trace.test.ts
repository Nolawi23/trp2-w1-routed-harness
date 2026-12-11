import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { type Decision, decide } from "../src/decide.ts";
import { CacheTracker } from "../src/estimator.ts";
import { fillTrace, filledTraceProblems, type PiUsage, TraceSchemaError, TraceWriter, traceProblems } from "../src/trace.ts";
import { EXTRAS, fixedEngine, loadFixture, quietSignals, SMALL } from "./helpers.ts";

const policy = loadFixture();
const T0 = Date.parse("2026-12-11T12:00:00.000Z");

const makeDecision = (tier: number, paths: string[] = []): Decision =>
	decide({
		policy,
		engine: fixedEngine({ tier }),
		signals: quietSignals(),
		current: SMALL,
		paths_touched: paths,
		spent_usd: 0,
		turns_since_last_switch: 10,
		recent_latencies_ms: [],
		expected_output_tokens: 500,
		cache: new CacheTracker(),
		scope: "s",
		now_ms: T0,
		tool_call_models: [],
		quota_remaining: {},
	});

const usage: PiUsage = { input: 1_200, output: 400, cacheRead: 18_000, cacheWrite: 0, totalTokens: 19_600, cost: { total: 0.0123 } };

const tempFile = () => join(mkdtempSync(join(tmpdir(), "trace-test-")), "trace.jsonl");
const lines = (file: string) =>
	readFileSync(file, "utf8")
		.split("\n")
		.filter((l) => l !== "");

/** A writer that has traced three decisions: calls 0 and 1 finished, call 2 never did. */
function writeTask(file: string, taskId = "task-1") {
	let clock = T0;
	const writer = new TraceWriter({ file, taskId, now: () => (clock += 1_000) });
	writer.decision(0, makeDecision(1), EXTRAS);
	writer.callFinished(0, { usage, model: "test/small", stopReason: "toolUse", latencyMs: 2_100 });
	writer.decision(1, makeDecision(1, ["src/payments/pay.py"]), EXTRAS);
	writer.callFinished(1, { usage, model: "test/large", stopReason: "stop", latencyMs: 5_400 });
	writer.decision(2, makeDecision(2), EXTRAS);
	writer.endTask({ pi_status: "error", calls: 3, total_cost_usd: 0.0246 });
	return writer;
}

describe("trace writer", () => {
	test("one line per decision, then one task_end line", () => {
		const file = tempFile();
		writeTask(file);
		const records = lines(file).map((l) => JSON.parse(l));
		assert.deepEqual(
			records.map((r) => [r.type, r.call_index ?? null]),
			[
				["decision", 0],
				["decision", 1],
				["decision", 2],
				["task_end", null],
			],
		);
		for (const record of records) assert.deepEqual(traceProblems(record), []);
		assert.equal(records[3].decisions, 3);
	});

	test("fills in reported usage and latency after the call; prompt = input + cacheRead + cacheWrite", () => {
		const file = tempFile();
		writeTask(file);
		const [first, second, unfinished] = lines(file).map((l) => JSON.parse(l));
		assert.deepEqual(first.reported_usage, {
			model: "test/small",
			stop_reason: "toolUse",
			input_tokens: 1_200,
			output_tokens: 400,
			cache_read_tokens: 18_000,
			cache_write_tokens: 0,
			total_tokens: 19_600,
			prompt_tokens: 19_200,
			cost_usd: 0.0123,
		});
		assert.equal(first.latency_ms, 2_100);
		assert.equal(second.rule, "floor");
		assert.equal(second.chosen.model, "test/large");
		assert.equal(unfinished.reported_usage, null);
		assert.equal(unfinished.latency_ms, null);
		assert.ok(!("task_outcome" in first) && !("reward" in first), "the raw trace never carries the outcome or reward");
	});

	test("appends: earlier lines in the file are kept", () => {
		const file = tempFile();
		writeTask(file, "task-1");
		const before = readFileSync(file, "utf8");
		writeTask(file, "task-2");
		const after = readFileSync(file, "utf8");
		assert.ok(after.startsWith(before));
		assert.equal(lines(file).length, 8);
	});

	test("refuses misuse", () => {
		const writer = new TraceWriter({ file: tempFile(), taskId: "t" });
		writer.decision(0, makeDecision(1), EXTRAS);
		assert.throws(() => writer.decision(0, makeDecision(1), EXTRAS), /already has a decision/);
		assert.throws(() => writer.callFinished(5, { usage, model: "x/y", stopReason: "stop", latencyMs: 1 }), /no pending decision/);
		writer.endTask({ pi_status: "completed", calls: 1, total_cost_usd: 0 });
		assert.throws(() => writer.decision(1, makeDecision(1), EXTRAS), /has ended/);
	});

	test("refuses a decision that does not fit the schema, writing nothing", () => {
		const file = tempFile();
		writeFileSync(file, "");
		const writer = new TraceWriter({ file, taskId: "t" });
		const bad = { ...makeDecision(1), rule: "made_up" } as unknown as Decision;
		assert.throws(() => writer.decision(0, bad, EXTRAS), TraceSchemaError);
		assert.equal(readFileSync(file, "utf8"), "");
	});
});

describe("trace schema", () => {
	const valid = () => {
		const file = tempFile();
		writeTask(file);
		return JSON.parse(lines(file)[0]);
	};
	const keysOf = (record: unknown) => traceProblems(record).map((p) => p.key);

	test("a written record is valid", () => {
		assert.deepEqual(traceProblems(valid()), []);
	});

	test("refuses a missing field", () => {
		const r = valid();
		delete r.rule;
		assert.deepEqual(keysOf(r), ["rule"]);
	});

	test("refuses an unknown field", () => {
		const r = valid();
		r.reported_usage.cached = 1;
		assert.deepEqual(keysOf(r), ["reported_usage.cached"]);
	});

	test("refuses wrong types and values", () => {
		const r = valid();
		r.call_index = -1;
		r.rule = "made_up";
		r.timestamp = "yesterday";
		r.estimate.stay.warm = "yes";
		assert.deepEqual(keysOf(r).sort(), ["call_index", "estimate.stay.warm", "rule", "timestamp"]);
	});

	test("refuses an unknown record type", () => {
		assert.deepEqual(keysOf({ type: "note" }), ["type"]);
	});
});

describe("fillTrace (the filled copy)", () => {
	test("every line, in order, plus task_outcome from its task's task_end line and the reward", () => {
		const file = tempFile();
		writeTask(file, "task-1");
		const raw = readFileSync(file, "utf8");
		const filled = fillTrace(raw, 1)
			.trim()
			.split("\n")
			.map((l) => JSON.parse(l));
		const rawRecords = lines(file).map((l) => JSON.parse(l));
		assert.equal(filled.length, rawRecords.length);
		filled.forEach((record, i) => {
			const { task_outcome, reward, ...rest } = record;
			assert.deepEqual(rest, rawRecords[i], "the raw line is kept as it was");
			assert.deepEqual(task_outcome, { pi_status: "error", calls: 3, total_cost_usd: 0.0246 });
			assert.equal(reward, 1);
			assert.deepEqual(filledTraceProblems(record), []);
		});
		assert.equal(readFileSync(file, "utf8"), raw, "the raw file is not touched");
	});

	test("a task with no task_end line (Pi killed) gets task_outcome null; no reward file gives reward null", () => {
		const file = tempFile();
		const writer = new TraceWriter({ file, taskId: "killed", now: () => T0 });
		writer.decision(0, makeDecision(1), EXTRAS);
		writer.callFinished(0, { usage, model: "test/small", stopReason: "toolUse", latencyMs: 900 });
		const [line] = fillTrace(readFileSync(file, "utf8"), null).trim().split("\n").map((l) => JSON.parse(l));
		assert.equal(line.task_outcome, null);
		assert.equal(line.reward, null);
	});

	test("refuses a raw trace with a bad line, naming the line", () => {
		const file = tempFile();
		writeTask(file);
		const raw = `${readFileSync(file, "utf8")}{"type":"note"}\nnot json\n`;
		assert.throws(() => fillTrace(raw, 0), (error: unknown) => {
			assert.ok(error instanceof TraceSchemaError);
			assert.match(error.message, /line 5: "type" must be one of/);
			assert.match(error.message, /line 6: not JSON/);
			return true;
		});
	});

	test("the filled schema refuses a raw line, and a raw line with an outcome is not raw", () => {
		const file = tempFile();
		writeTask(file);
		const raw = JSON.parse(lines(file)[0]);
		assert.deepEqual(
			filledTraceProblems(raw).map((p) => p.key).sort(),
			["reward", "task_outcome"],
		);
		assert.deepEqual(
			traceProblems({ ...raw, reward: 1 }).map((p) => p.key),
			["reward"],
		);
	});
});
