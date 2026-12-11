import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { decide } from "../src/decide.ts";
import { CacheTracker } from "../src/estimator.ts";
import { fillTrial, readReward, trialFiles } from "../src/postrun.ts";
import { TraceWriter } from "../src/trace.ts";
import { EXTRAS, fixedEngine, loadFixture, quietSignals, SMALL } from "./helpers.ts";

const POSTRUN = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "postrun.ts");
const policy = loadFixture();
const T0 = Date.parse("2026-12-11T12:00:00.000Z");
const sha = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");

/** A finished trial laid out as Harbor downloads it: agent/router/trace.jsonl and verifier/reward.txt. */
function makeTrial(reward: string | null): string {
	const trial = mkdtempSync(join(tmpdir(), "trial-"));
	const files = trialFiles(trial);
	mkdirSync(dirname(files.raw), { recursive: true });
	const writer = new TraceWriter({ file: files.raw, taskId: "task-a", now: () => T0 });
	writer.decision(
		0,
		decide({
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
			now_ms: T0,
			tool_call_models: [],
			quota_remaining: {},
		}),
		EXTRAS,
	);
	writer.callFinished(0, {
		usage: { input: 100, output: 50, cacheRead: 0, cacheWrite: 0, totalTokens: 150, cost: { total: 0.001 } },
		model: "test/small",
		stopReason: "stop",
		latencyMs: 800,
	});
	writer.endTask({ pi_status: "completed", calls: 1, total_cost_usd: 0.001 });
	if (reward !== null) {
		mkdirSync(dirname(files.reward), { recursive: true });
		writeFileSync(files.reward, reward);
	}
	return trial;
}

describe("post-run fill of a finished trial", () => {
	test("writes trace.filled.jsonl with the reward; the raw trace is byte-for-byte unchanged", () => {
		const trial = makeTrial("1.0\n");
		const files = trialFiles(trial);
		const before = { hash: sha(files.raw), mtime: statSync(files.raw).mtimeMs };
		const result = fillTrial(trial);
		assert.equal(result.reward, 1);
		assert.equal(result.lines, 2);
		assert.deepEqual({ hash: sha(files.raw), mtime: statSync(files.raw).mtimeMs }, before);
		const filled = readFileSync(files.filled, "utf8").trim().split("\n").map((l) => JSON.parse(l));
		assert.ok(filled.every((r) => r.reward === 1 && r.task_outcome.pi_status === "completed"));
	});

	test("running it again rewrites only the filled copy", () => {
		const trial = makeTrial("0");
		const files = trialFiles(trial);
		const raw = sha(files.raw);
		fillTrial(trial);
		const first = readFileSync(files.filled, "utf8");
		fillTrial(trial);
		assert.equal(readFileSync(files.filled, "utf8"), first);
		assert.equal(sha(files.raw), raw);
	});

	test("no reward.txt: reward null", () => {
		assert.equal(fillTrial(makeTrial(null)).reward, null);
	});

	test("refuses a reward.txt that is not one number, and a trial with no raw trace", () => {
		const trial = makeTrial("passed");
		assert.throws(() => fillTrial(trial), /expected one number, got "passed"/);
		assert.throws(() => readReward(join(makeTrial("1 2"), "verifier", "reward.txt")), /expected one number/);
		assert.throws(() => fillTrial(mkdtempSync(join(tmpdir(), "empty-trial-"))), /no raw trace/);
	});

	test("runs as a command with node", () => {
		const trial = makeTrial("0.5");
		const out = execFileSync(process.execPath, [POSTRUN, trial], { encoding: "utf8" });
		assert.match(out, /trace\.filled\.jsonl: 2 line\(s\), reward 0\.5/);
		const bad = spawnSync(process.execPath, [POSTRUN, mkdtempSync(join(tmpdir(), "empty-trial-"))], { encoding: "utf8" });
		assert.equal(bad.status, 1);
		assert.match(bad.stderr, /no raw trace/);
	});
});
