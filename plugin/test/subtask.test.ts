import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { loadPolicyFile } from "../src/policy.ts";
import { costAt } from "../src/receipt.ts";
import { RECEIPT_JSON, ROUTE_TXT, TRACE_FILE } from "../src/router.ts";
import {
	capOutput,
	childArgs,
	childEnv,
	childQuota,
	DEMO_MESSAGE,
	parseChildLine,
	piInvocation,
	runChild,
	type SpawnLike,
	SUBTASK_OUTPUT_CAP,
	SUBTASK_PARAMETERS,
	subtaskPrompt,
	summarizeUsage,
} from "../src/subtask.ts";
import { fillTrace, traceProblems } from "../src/trace.ts";
import { bash, call, edit, harness, type Harness, usageOf } from "./fake-pi.ts";
import { POLICY, parseYaml } from "./helpers.ts";

const SWITCHTEST = join(dirname(fileURLToPath(import.meta.url)), "..", "engines.switchtest.yaml");
const EXTENSION = "/opt/trp2-router/plugin/src/index.ts";
const LIGHTNING = { provider: "openrouter", id: "nvidia/nemotron-3.5-lightning:free" };
const FLASH_LITE = { provider: "google", id: "gemini-3.5-flash-lite" };
const LIGHTNING_KEY = "openrouter/nvidia/nemotron-3.5-lightning:free";
const FLASH_LITE_KEY = "google/gemini-3.5-flash-lite";
const runPolicy = loadPolicyFile(POLICY, parseYaml);
const QUOTA_40 = { ROUTER_QUOTA_REMAINING: '{"openrouter_free":40}' };
const SPEC = {
	goal: "Find why Parser.tables drops quoted names.",
	relevant_files: ["sql_metadata/parser.py"],
	known: "The bug shows with backticks only.",
	to_return: "The function name and the line to change.",
};
const decisions = (lines: Record<string, any>[]) => lines.filter((l) => l.type === "decision");
/** The one line of `type` that `where` picks; fails the test when there is none. */
const lineOf = (lines: Record<string, any>[], type: string, where: (l: Record<string, any>) => boolean = () => true): Record<string, any> => {
	const found = lines.filter((l) => l.type === type && where(l)).at(-1);
	assert.ok(found, `a ${type} line`);
	return found;
};

// ---------------------------------------------------------------------------------------------
// A fake child process
// ---------------------------------------------------------------------------------------------

class FakeChild extends EventEmitter {
	stdout = new EventEmitter();
	stderr = new EventEmitter();
	input: string | null = null;
	kills: string[] = [];
	stdin = {
		on: () => this.stdin,
		end: (text: string) => {
			this.input = text;
		},
	};
	kill(signal: string): boolean {
		this.kills.push(signal);
		return true;
	}
}

interface Spawned {
	command: string;
	args: string[];
	options: { cwd: string; env: Record<string, string> };
	child: FakeChild;
}

/** A spawn that runs `script` on the next tick with the child it returned. */
function fakeSpawn(script: (child: FakeChild, spawned: Spawned) => void): { spawn: SpawnLike; calls: Spawned[] } {
	const calls: Spawned[] = [];
	const spawn: SpawnLike = (command, args, options) => {
		const child = new FakeChild();
		const spawned = { command, args, options, child };
		calls.push(spawned);
		setImmediate(() => script(child, spawned));
		return child;
	};
	return { spawn, calls };
}

const messageEnd = (model: { provider: string; id: string }, opts: { input?: number; output?: number; cacheRead?: number; stopReason?: string; text?: string; errorMessage?: string } = {}) =>
	JSON.stringify({
		type: "message_end",
		message: {
			role: "assistant",
			provider: model.provider,
			model: model.id,
			usage: {
				input: opts.input ?? 1_000,
				output: opts.output ?? 200,
				cacheRead: opts.cacheRead ?? 0,
				cacheWrite: 0,
				totalTokens: (opts.input ?? 1_000) + (opts.output ?? 200) + (opts.cacheRead ?? 0),
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.0001 },
			},
			stopReason: opts.stopReason ?? "stop",
			...(opts.errorMessage ? { errorMessage: opts.errorMessage } : {}),
			content: opts.text === undefined ? [{ type: "toolCall" }] : [{ type: "text", text: opts.text }],
		},
	});

/** A child that prints `lines` (split mid-line, as a pipe may deliver them) and exits with `code`. */
const printsAndExits =
	(lines: string[], code = 0, stderr = "") =>
	(child: FakeChild) => {
		const text = `${[JSON.stringify({ type: "agent_start" }), ...lines].join("\n")}\n`;
		const cut = Math.floor(text.length / 2);
		child.stdout.emit("data", Buffer.from(text.slice(0, cut)));
		child.stdout.emit("data", Buffer.from(text.slice(cut)));
		if (stderr) child.stderr.emit("data", Buffer.from(stderr));
		child.emit("close", code, null);
	};

/** A child that writes its own trace's quota end line, like the plugin in the child would. */
const writesChildQuota = (spawned: Spawned, requests: number) => {
	const dir = spawned.options.env.ROUTER_TRACE_DIR;
	mkdirSync(dir, { recursive: true });
	const groups = [{ group: "openrouter_free", limit: 50, reported: 37, start: 37, requests, remaining: 37 - requests }];
	writeFileSync(join(dir, TRACE_FILE), `${JSON.stringify({ type: "quota", phase: "end", groups })}\n`);
};

// ---------------------------------------------------------------------------------------------
// Helpers in subtask.ts
// ---------------------------------------------------------------------------------------------

describe("subtask.ts: spec, prompt, child arguments and environment", () => {
	test("the tool's parameters: the four spec fields, all required, nothing else", () => {
		assert.deepEqual(Object.keys(SUBTASK_PARAMETERS.properties), ["goal", "relevant_files", "known", "to_return"]);
		assert.deepEqual(SUBTASK_PARAMETERS.required, ["goal", "relevant_files", "known", "to_return"]);
		assert.equal(SUBTASK_PARAMETERS.additionalProperties, false);
	});

	test("the child's prompt is the written spec and nothing else", () => {
		const prompt = subtaskPrompt(SPEC);
		for (const part of ["Goal:\nFind why Parser.tables", "Relevant files:\n- sql_metadata/parser.py", "What is already known:\nThe bug", "What to return:\nThe function name"]) {
			assert.ok(prompt.includes(part), part);
		}
		const empty = subtaskPrompt({ goal: "", relevant_files: [], known: "", to_return: "" });
		assert.match(empty, /Relevant files:\n\(none given\)/);
		assert.match(empty, /What is already known:\n\(nothing\)/);
	});

	test("Pi is started like Harbor starts it: --provider and --model apart, JSON print mode, no session, the plugin loaded", () => {
		assert.deepEqual(childArgs(LIGHTNING, EXTENSION), [
			"--mode",
			"json",
			"-p",
			"--no-session",
			"--provider",
			"openrouter",
			"--model",
			"nvidia/nemotron-3.5-lightning:free",
			"--extension",
			EXTENSION,
		]);
		assert.deepEqual(piInvocation(["-p"], "/pi/cli.js", "/usr/bin/node", () => true), { command: "/usr/bin/node", args: ["/pi/cli.js", "-p"] });
		assert.deepEqual(piInvocation(["-p"], "/pi/cli.js", "/usr/bin/node", () => false), { command: "pi", args: ["-p"] });
		assert.deepEqual(piInvocation(["-p"], "", "/usr/bin/node", () => true), { command: "pi", args: ["-p"] });
	});

	test("the child's environment: its own trace folder, number and quota; routing on; no demo; the rest kept", () => {
		const parent = { ROUTER_TRACE_DIR: "/logs/agent/router", ROUTER_SUBTASK_DEMO: "1", ROUTER_OFF: "0", GEMINI_API_KEY: "k", UNSET: undefined };
		const env = childEnv(parent, { traceDir: "/logs/agent/router/subtasks/2", index: 2, quotaRemaining: { openrouter_free: 31 } });
		assert.equal(env.ROUTER_TRACE_DIR, "/logs/agent/router/subtasks/2");
		assert.equal(env.ROUTER_SUBTASK_INDEX, "2");
		assert.equal(env.ROUTER_QUOTA_REMAINING, '{"openrouter_free":31}');
		assert.equal(env.ROUTER_OFF, "0");
		assert.equal(env.GEMINI_API_KEY, "k");
		assert.ok(!("ROUTER_SUBTASK_DEMO" in env));
		assert.ok(!("UNSET" in env));
		assert.equal(parent.ROUTER_TRACE_DIR, "/logs/agent/router", "the parent's environment is not changed");
	});

	test("Pi's JSON stream: only assistant message_end lines count", () => {
		const m = parseChildLine(messageEnd(FLASH_LITE, { input: 10, output: 5, text: "done" }));
		assert.deepEqual([m?.provider, m?.model, m?.usage.input, m?.usage.output, m?.stopReason, m?.text], ["google", "gemini-3.5-flash-lite", 10, 5, "stop", "done"]);
		assert.equal(parseChildLine(JSON.stringify({ type: "message_end", message: { role: "user", content: "x" } })), null);
		assert.equal(parseChildLine(JSON.stringify({ type: "message_update" })), null);
		assert.equal(parseChildLine("not json"), null);
		assert.equal(parseChildLine(""), null);
	});

	test("usage per model: a failed attempt is counted but its tokens are not; a model outside the policy is unpriced", () => {
		const lines = [
			messageEnd(FLASH_LITE, { input: 1_000, output: 100 }),
			messageEnd(FLASH_LITE, { stopReason: "error", errorMessage: "429" }),
			messageEnd(FLASH_LITE, { input: 500, output: 50, cacheRead: 2_000, text: "answer" }),
			messageEnd({ provider: "other", id: "x" }, { input: 10, output: 1 }),
		].map((l) => parseChildLine(l)!);
		const price = (model: string, u: { input: number; output: number; cacheRead: number; cacheWrite: number }) =>
			model === FLASH_LITE_KEY ? costAt(runPolicy.models[1], u) : null;
		const usage = summarizeUsage(lines, price);
		const flash = usage.models.find((m) => m.model === FLASH_LITE_KEY)!;
		assert.deepEqual([flash.calls, flash.failed_attempts, flash.input_tokens, flash.output_tokens, flash.cache_read_tokens, flash.prompt_tokens], [2, 1, 1_500, 150, 2_000, 3_500]);
		const expected = costAt(runPolicy.models[1], { input: 1_500, output: 150, cacheRead: 2_000, cacheWrite: 0 });
		assert.ok(Math.abs((flash.cost_usd ?? 0) - expected) < 1e-12);
		assert.equal(usage.models.find((m) => m.model === "other/x")?.cost_usd, null);
		assert.deepEqual([usage.calls, usage.failed_attempts, usage.unpriced_calls], [3, 1, 1]);
		assert.ok(Math.abs(usage.cost_usd - expected) < 1e-12, "only priced models in cost_usd");
	});

	test("quota: the child's own quota end line, else one request per message (lower bound), else none", () => {
		const dir = mkdtempSync(join(tmpdir(), "subtask-quota-"));
		const file = join(dir, TRACE_FILE);
		const messages = [parseChildLine(messageEnd(LIGHTNING))!, parseChildLine(messageEnd(LIGHTNING, { stopReason: "error" }))!];
		const groupOf = (m: { provider: string; id: string }) => (m.provider === "openrouter" ? "openrouter_free" : null);
		assert.deepEqual(childQuota(file, messages, groupOf), { source: "child_messages", requests: [{ group: "openrouter_free", requests: 2 }] });
		assert.deepEqual(childQuota(file, [], groupOf), { source: "none", requests: [] });
		writeFileSync(
			file,
			`${JSON.stringify({ type: "quota", phase: "start", groups: [{ group: "openrouter_free", requests: 0 }] })}\nnot json\n` +
				`${JSON.stringify({ type: "quota", phase: "end", groups: [{ group: "openrouter_free", requests: 7 }] })}\n`,
		);
		assert.deepEqual(childQuota(file, messages, groupOf), { source: "child_trace", requests: [{ group: "openrouter_free", requests: 7 }] });
	});

	test("the answer is cut for the parent's prompt, and says so", () => {
		assert.deepEqual(capOutput("short"), { text: "short", truncated: false });
		const long = capOutput("x".repeat(SUBTASK_OUTPUT_CAP + 5));
		assert.equal(long.truncated, true);
		assert.match(long.text, new RegExp(`cut at ${SUBTASK_OUTPUT_CAP} of ${SUBTASK_OUTPUT_CAP + 5} characters`));
	});
});

describe("subtask.ts: runChild", () => {
	const run = (spawn: SpawnLike, signal?: AbortSignal) =>
		runChild({ spawn, command: "pi", args: ["-p"], cwd: "/testbed", env: { A: "1" }, input: "the spec", signal, now: Date.now, killAfterMs: 10 });

	test("feeds the prompt on stdin, reads lines split across chunks, completes with the last text as the answer", async () => {
		const { spawn, calls } = fakeSpawn(printsAndExits([messageEnd(FLASH_LITE), messageEnd(FLASH_LITE, { text: "the answer" })]));
		const result = await run(spawn);
		assert.equal(calls[0].child.input, "the spec");
		assert.deepEqual([calls[0].command, calls[0].args, calls[0].options.cwd, calls[0].options.env], ["pi", ["-p"], "/testbed", { A: "1" }]);
		assert.deepEqual([result.status, result.exit_code, result.error, result.output, result.messages.length], ["completed", 0, null, "the answer", 2]);
	});

	test("failures: a non-zero exit (with stderr), a last call that errored, a spawn that throws", async () => {
		const exited = await run(fakeSpawn(printsAndExits([], 1, "boom")).spawn);
		assert.deepEqual([exited.status, exited.exit_code], ["failed", 1]);
		assert.match(exited.error ?? "", /exited with code 1: boom/);
		const errored = await run(fakeSpawn(printsAndExits([messageEnd(FLASH_LITE, { stopReason: "error", errorMessage: "HTTP 429" })])).spawn);
		assert.deepEqual([errored.status, errored.error, errored.stop_reason], ["failed", "HTTP 429", "error"]);
		const thrown = await run(() => {
			throw new Error("ENOENT");
		});
		assert.deepEqual([thrown.status, thrown.error], ["not_started", "could not start the child: ENOENT"]);
	});

	test("an abort sends SIGTERM, then SIGKILL if the child stays; an abort before the start starts nothing", async () => {
		const controller = new AbortController();
		const { spawn, calls } = fakeSpawn((child) => {
			child.stdout.emit("data", `${messageEnd(LIGHTNING)}\n`);
			controller.abort();
			setTimeout(() => child.emit("close", null, "SIGKILL"), 30);
		});
		const result = await run(spawn, controller.signal);
		assert.deepEqual(calls[0].child.kills, ["SIGTERM", "SIGKILL"]);
		assert.deepEqual([result.status, result.messages.length], ["aborted", 1]);
		const before = new AbortController();
		before.abort();
		const never = fakeSpawn(() => assert.fail("spawned"));
		assert.equal((await run(never.spawn, before.signal)).status, "aborted");
		assert.equal(never.calls.length, 0);
	});
});

// ---------------------------------------------------------------------------------------------
// The router: /route and /route off
// ---------------------------------------------------------------------------------------------

describe("router: /route and /route off", () => {
	test("registered only when routing is on and not in a child; the subtask tool also needs the plugin's entry file and no switch test", () => {
		const on = harness({}, { extensionFile: EXTENSION });
		assert.deepEqual([[...on.pi.commands.keys()], [...on.pi.tools.keys()]], [["route"], ["subtask"]]);
		const off = harness({ ROUTER_OFF: "1" }, { extensionFile: EXTENSION });
		assert.deepEqual([off.pi.commands.size, off.pi.tools.size, off.pi.beforeAgentStartHandlers.length], [0, 0, 0], "A and B: nothing new");
		const child = harness({ ROUTER_SUBTASK_INDEX: "1", ROUTER_SUBTASK_DEMO: "1" }, { extensionFile: EXTENSION });
		assert.deepEqual([child.pi.commands.size, child.pi.tools.size, child.pi.beforeAgentStartHandlers.length], [0, 0, 0]);
		const switchTest = harness({ ROUTER_ENGINE_CONFIG: SWITCHTEST }, { extensionFile: EXTENSION });
		assert.deepEqual([[...switchTest.pi.commands.keys()], switchTest.pi.tools.size], [["route"], 0]);
		assert.equal(harness().pi.tools.size, 0, "no entry file, no tool");
	});

	test("/route shows the text route.txt gets: on stderr without a UI, as a notice with one", async () => {
		const h = harness();
		await call(h);
		await call(h);
		await h.pi.command("route");
		assert.equal(h.stderr.at(-1), h.router.routeText().trimEnd());
		h.pi.ctx.hasUI = true;
		await h.pi.command("route");
		assert.deepEqual(h.pi.notices.at(-1), { text: h.router.routeText().trimEnd(), level: "info" });
		await h.pi.emit("session_shutdown", { reason: "quit" });
		assert.equal(readFileSync(join(h.dir, ROUTE_TXT), "utf8"), h.router.routeText());
		assert.match(h.router.routeText(), /^Task task-1: latest 3 of 3 decision\(s\), oldest first\ncall 0: /, "calls 0 and 1, and call 2's decision");
		await h.pi.command("route", "sideways");
		assert.equal(h.pi.notices.at(-1)?.level, "warning");
	});

	test("/route off after a step up: back to the starting model, a route_off line, no more decisions, usage still recorded", async () => {
		const h = harness();
		for (let i = 0; i < 3; i++) await call(h, { tools: [bash("make", 1)] });
		assert.deepEqual(h.pi.setModelCalls, ["test/medium"], "three failed commands: policy step_up for call 3");
		await h.pi.command("route", "off");
		assert.deepEqual(h.pi.setModelCalls, ["test/medium", "test/small"]);
		await call(h, { tools: [bash("make", 1)] });
		await call(h, { tools: [bash("make", 1)] });
		await h.pi.command("route", "off");
		assert.match(h.stderr.at(-1) ?? "", /already off/);
		await h.pi.emit("session_shutdown", { reason: "quit" });
		const lines = h.lines();
		const off = lines.filter((l) => l.type === "route_off");
		assert.equal(off.length, 1);
		assert.deepEqual([off[0].call_index, off[0].from_model, off[0].to_model, off[0].set_model, off[0].warning], [3, "test/medium", "test/small", "ok", null]);
		// Call 3's decision was made before the command (at turn_end of call 2); none after it.
		const d = decisions(lines);
		assert.deepEqual(d.map((x) => x.call_index), [0, 1, 2, 3]);
		assert.equal(d[3].reported_usage.model, "test/small", "call 3 ran on the starting model, not on its decision's");
		const usage = lines.filter((l) => l.type === "usage");
		assert.deepEqual(usage.map((u) => [u.call_index, u.reported_usage.model]), [[4, "test/small"]]);
		assert.ok(!lines.some((l) => l.type === "routing_off"), "no routing_off line: eval/results.py reads that as a pinned run");
		for (const l of lines) assert.deepEqual(traceProblems(l), [], `${l.type} line matches the trace schema`);
		assert.match(readFileSync(join(h.dir, ROUTE_TXT), "utf8"), /\/route off before call 3: routing is off for the rest of the session; Pi back from test\/medium to the starting model test\/small\.\n$/);
	});

	test("/route off when signature lock refuses Flash-Lite (policy/policy.yaml): refuses switch, stays on Lightning, turns routing off", async () => {
		const h = harness({ ROUTER_POLICY: POLICY, ...QUOTA_40 }, {}, FLASH_LITE);
		h.pi.ctx.modelRegistry = { find: (provider, id) => [LIGHTNING, FLASH_LITE].find((m) => m.provider === provider && m.id === id) };
		for (let i = 0; i < 5; i++) await call(h, { tools: [edit(`/work/f${i}.py`)] });
		assert.deepEqual(h.pi.setModelCalls, [LIGHTNING_KEY]);
		const decisionsBefore = decisions(h.lines()).length;
		h.pi.ctx.hasUI = true;
		await h.pi.command("route", "off");
		assert.deepEqual(h.pi.setModelCalls, [LIGHTNING_KEY], "switch back to Flash-Lite is refused: pi.setModel is not called");
		assert.equal(`${h.pi.ctx.model?.provider}/${h.pi.ctx.model?.id}`, LIGHTNING_KEY, "Pi stays on its current model");
		const off = h.lines().find((l) => l.type === "route_off");
		assert.deepEqual([off?.from_model, off?.to_model, off?.set_model], [LIGHTNING_KEY, FLASH_LITE_KEY, "refused_by_lock"]);
		assert.match(off?.warning ?? "", new RegExp(`gemini_signature_lock.*tool calls from ${LIGHTNING_KEY.replace(/[.:/]/g, "\\$&")}.*HTTP 400`));
		const notice = h.pi.notices.at(-1);
		assert.equal(notice?.level, "warning");
		assert.match(notice?.text ?? "", /stays on openrouter\/nvidia\/nemotron-3\.5-lightning:free.*gemini_signature_lock.*HTTP 400/);
		// Routing is off for the rest of the session: subsequent calls stay on Lightning and write usage lines, not new decisions.
		await call(h);
		await call(h);
		await h.pi.emit("session_shutdown", { reason: "quit" });
		const lines = h.lines();
		for (const l of lines) assert.deepEqual(traceProblems(l), [], `${l.type} line matches the trace schema`);
		assert.equal(decisions(lines).length, decisionsBefore + 1, "only call 5's pre-existing pending decision flushed; no new decisions after /route off");
		const usage = lines.filter((l) => l.type === "usage");
		assert.deepEqual(usage.map((u) => [u.call_index, u.reported_usage.model]), [[6, LIGHTNING_KEY]]);
		assert.match(readFileSync(join(h.dir, ROUTE_TXT), "utf8"), /switch refused by gemini_signature_lock.*HTTP 400/);
	});
});

// ---------------------------------------------------------------------------------------------
// The router: the subtask tool
// ---------------------------------------------------------------------------------------------

describe("router: the subtask tool", () => {
	const realPolicy = (env: Record<string, string>, start: typeof FLASH_LITE, spawn: SpawnLike): Harness => {
		const h = harness({ ROUTER_POLICY: POLICY, ...QUOTA_40, ...env }, { extensionFile: EXTENSION, spawn, piInvocation: (args) => ({ command: "pi", args }) }, start);
		h.pi.ctx.modelRegistry = { find: (provider, id) => [LIGHTNING, FLASH_LITE].find((m) => m.provider === provider && m.id === id) };
		return h;
	};

	test("after the step down to Lightning the lock refuses Flash-Lite; a sub-task's decision, cold and with no tool calls, gets it", async () => {
		const { spawn, calls } = fakeSpawn(printsAndExits([messageEnd(FLASH_LITE), messageEnd(FLASH_LITE, { text: "parser.py:42 in _tables" })]));
		const h = realPolicy({}, FLASH_LITE, spawn);
		for (let i = 0; i < 4; i++) await call(h, { tools: [edit(`/work/f${i}.py`)] });
		for (let i = 0; i < 3; i++) await call(h, { tools: [bash("pytest", 1, "1 failed")] });
		const main = decisions(h.lines());
		assert.equal(main[3].reported_usage.model, LIGHTNING_KEY, "stepped down at call 3");
		assert.equal(main.at(-1)?.rule, "gemini_signature_lock", "the main session can't go back up");

		const result = await h.pi.tool("subtask", SPEC);
		assert.equal(result.isError, undefined);
		assert.match(result.content[0].text, /^Sub-task 1 ran on google\/gemini-3\.5-flash-lite \(completed, 2 call\(s\)\)\.\n\nparser\.py:42 in _tables$/);

		// How the child was started
		const spawned = calls[0];
		assert.deepEqual(spawned.args, childArgs(FLASH_LITE, EXTENSION));
		assert.equal(spawned.options.cwd, "/work");
		assert.equal(spawned.options.env.ROUTER_TRACE_DIR, join(h.dir, "subtasks", "1"));
		assert.equal(spawned.options.env.ROUTER_SUBTASK_INDEX, "1");
		assert.equal(spawned.options.env.ROUTER_POLICY, POLICY);
		assert.equal(spawned.options.env.ROUTER_QUOTA_REMAINING, '{"openrouter_free":36}', "40 minus the parent's 4 Lightning requests (calls 3-6)");
		assert.equal(spawned.child.input, subtaskPrompt(SPEC));

		await call(h, { tools: [bash("pytest", 1, "1 failed")] });
		await h.pi.emit("session_shutdown", { reason: "quit" });
		const lines = h.lines();
		for (const l of lines) assert.deepEqual(traceProblems(l), [], `${l.type} line matches the trace schema`);
		assert.doesNotThrow(() => fillTrace(readFileSync(join(h.dir, TRACE_FILE), "utf8"), 1), "postrun can fill it");
		const sub = lineOf(lines, "subtask");
		assert.equal(sub.level, "subtask");
		assert.deepEqual([sub.subtask_index, sub.parent_call_index, sub.demo], [1, 6, false]);
		assert.deepEqual(sub.spec, SPEC);
		const d = sub.decision;
		assert.deepEqual([d.from.model, d.from.tier, d.chosen.model, d.chosen.tier, d.switched], [LIGHTNING_KEY, 1, FLASH_LITE_KEY, 2, true]);
		assert.ok(!d.rules_fired.some((f: any) => f.rule === "gemini_signature_lock"));
		assert.equal(d.scope, "subtask-1");
		assert.equal(d.estimate.stay.warm, false, "cold scope");
		assert.equal(d.estimate.proposed.switch.warm, false, "cold scope");
		assert.deepEqual(d.paths, ["f0.py", "f1.py", "f2.py", "f3.py", "sql_metadata/parser.py"]);
		assert.deepEqual([sub.child.status, sub.child.exit_code, sub.child.output_chars, sub.child.trace_dir], ["completed", 0, 23, join(h.dir, "subtasks", "1")]);
		assert.deepEqual([sub.usage.calls, sub.usage.models[0].model, sub.usage.models[0].input_tokens], [2, FLASH_LITE_KEY, 2_000]);
		assert.deepEqual(sub.quota, { source: "child_messages", requests: [] }, "no child trace in this fake; Flash-Lite is in no daily_quota group");
		// The parent stays where it was: the lock still holds there.
		const after = decisions(lines).at(-1);
		assert.equal(after?.from.model, LIGHTNING_KEY);
		assert.match(readFileSync(join(h.dir, ROUTE_TXT), "utf8"), /sub-task 1 after call 6: child on google\/gemini-3\.5-flash-lite \(tier 2\), not the parent's openrouter/);
	});

	test("the child's requests count against the parent's daily quota, and its cost against the task's ceiling", async () => {
		const usage = { input: 3_000, output: 400 };
		const { spawn } = fakeSpawn((child, spawned) => {
			writesChildQuota(spawned, 5);
			printsAndExits([messageEnd(LIGHTNING, usage), messageEnd(LIGHTNING, { ...usage, text: "ok" })])(child);
		});
		const h = realPolicy({}, LIGHTNING, spawn);
		await call(h);
		await h.pi.tool("subtask", SPEC);
		await call(h);
		await h.pi.emit("session_shutdown", { reason: "quit" });
		const lines = h.lines();
		const sub = lineOf(lines, "subtask");
		assert.deepEqual([sub.decision.chosen.model, sub.decision.switched], [LIGHTNING_KEY, false], "quiet signals: the child stays on the parent's model");
		assert.deepEqual(sub.quota, { source: "child_trace", requests: [{ group: "openrouter_free", requests: 5 }] });
		const end = lineOf(lines, "quota");
		assert.deepEqual([end.groups[0].requests, end.groups[0].remaining], [2 + 5, 40 - 7]);
		const childCost = 2 * costAt(runPolicy.models[0], { ...usage, cacheRead: 0, cacheWrite: 0 });
		assert.ok(Math.abs(sub.usage.cost_usd - childCost) < 1e-12);
		// Call 1's decision came before the sub-task; call 2's, after it.
		const parentCall = costAt(runPolicy.models[0], { input: 2_000, output: 300, cacheRead: 0, cacheWrite: 0 });
		const byCall = (i: number) => lineOf(lines, "decision", (x) => x.call_index === i);
		assert.ok(Math.abs(byCall(1).ceiling.spent_usd - parentCall) < 1e-12);
		assert.ok(Math.abs(byCall(2).ceiling.spent_usd - (2 * parentCall + childCost)) < 1e-12, "the spend after it includes the child's");
		assert.match(readFileSync(join(h.dir, "receipt.txt"), "utf8"), /\nSub-tasks: 1, \$\d+\.\d{4} at policy prices, not in the figures above; total with sub-tasks \$\d+\.\d{4}/);
	});

	test("subtask cost appears in receipt.json and task_end, matching the ceiling's total spend", async () => {
		const childUsage = { input: 4_000, output: 1_000 };
		const { spawn } = fakeSpawn(printsAndExits([messageEnd(FLASH_LITE, childUsage), messageEnd(FLASH_LITE, { ...childUsage, text: "done" })]));
		const h = realPolicy({}, LIGHTNING, spawn);
		await call(h);
		await h.pi.tool("subtask", SPEC);
		await call(h);
		await h.pi.emit("session_shutdown", { reason: "quit" });
		const lines = h.lines();
		for (const l of lines) assert.deepEqual(traceProblems(l), [], `${l.type} line matches the trace schema`);
		const parentCall = costAt(runPolicy.models[0], { input: 2_000, output: 300, cacheRead: 0, cacheWrite: 0 });
		const childCost = 2 * costAt(runPolicy.models[1], { ...childUsage, cacheRead: 0, cacheWrite: 0 });
		const expectedTotal = 2 * parentCall + childCost;
		const ceilingSpent = lineOf(lines, "decision", (x) => x.call_index === 2).ceiling.spent_usd;
		const taskEnd = lineOf(lines, "task_end");
		const receipt = JSON.parse(readFileSync(join(h.dir, RECEIPT_JSON), "utf8"));
		assert.ok(Math.abs(ceilingSpent - expectedTotal) < 1e-12);
		assert.ok(Math.abs(taskEnd.outcome.total_cost_usd - expectedTotal) < 1e-12, "task_end matches the ceiling cost");
		assert.equal(receipt.subtasks, 1);
		assert.ok(Math.abs(receipt.cost_usd.at_policy_prices - 2 * parentCall) < 1e-12);
		assert.ok(Math.abs(receipt.cost_usd.subtasks - childCost) < 1e-12);
		assert.ok(Math.abs(receipt.cost_usd.total_with_subtasks - expectedTotal) < 1e-12, "receipt.json total matches task_end and ceiling");
	});

	test("with no subtasks, task_end.outcome.total_cost_usd and receipt.json cost equal best-heldout-v5 (policy/policy.yaml)", async () => {
		const { spawn } = fakeSpawn(() => assert.fail("no subtask should spawn"));
		for (const env of [{}, { ROUTER_OFF: "1" }] as Record<string, string>[]) {
			const h = realPolicy(env, FLASH_LITE, spawn);
			const u0 = usageOf(2_000, 300, 0, 0, 0.0011);
			const u1 = usageOf(1_000, 400, 5_000, 0, 0.0022);
			await call(h, { usage: u0 });
			await call(h, { usage: u1 });
			await h.pi.emit("session_shutdown", { reason: "quit" });
			const expectedPolicyCost = costAt(runPolicy.models[1], u0) + costAt(runPolicy.models[1], u1);
			const expectedPiCost = u0.cost.total + u1.cost.total;
			const taskEnd = lineOf(h.lines(), "task_end");
			const receipt = JSON.parse(readFileSync(join(h.dir, RECEIPT_JSON), "utf8"));
			assert.ok(Math.abs(taskEnd.outcome.total_cost_usd - expectedPolicyCost) < 1e-12);
			assert.equal(receipt.subtasks, 0);
			assert.ok(Math.abs(receipt.cost_usd.at_policy_prices - expectedPolicyCost) < 1e-12);
			assert.equal(receipt.cost_usd.subtasks, 0);
			assert.ok(Math.abs(receipt.cost_usd.total_with_subtasks - expectedPolicyCost) < 1e-12);
			assert.ok(Math.abs(receipt.cost_usd.reported_by_pi - expectedPiCost) < 1e-12);
			assert.doesNotMatch(readFileSync(join(h.dir, "receipt.txt"), "utf8"), /Sub-tasks:/);
		}
	});

	test("a failed child: an error result for the model, the subtask line says why", async () => {
		const h = realPolicy({}, FLASH_LITE, fakeSpawn(printsAndExits([messageEnd(FLASH_LITE, { stopReason: "error", errorMessage: "HTTP 429 TPM" })])).spawn);
		await call(h);
		const result = await h.pi.tool("subtask", SPEC);
		assert.equal(result.isError, true);
		assert.match(result.content[0].text, /^Sub-task 1 ran on google\/gemini-3\.5-flash-lite \(failed, 0 call\(s\)\)\. HTTP 429 TPM$/);
		const sub = lineOf(h.lines(), "subtask");
		assert.deepEqual([sub.child.status, sub.child.error, sub.usage.failed_attempts], ["failed", "HTTP 429 TPM", 1]);
	});

	test("not started: the chosen model is not in Pi's registry; nothing is spawned", async () => {
		const { spawn, calls } = fakeSpawn(() => assert.fail("spawned"));
		const h = realPolicy({}, FLASH_LITE, spawn);
		h.pi.ctx.modelRegistry = { find: () => undefined };
		const result = await h.pi.tool("subtask", SPEC);
		assert.equal(result.isError, true);
		assert.equal(calls.length, 0);
		const sub = lineOf(h.lines(), "subtask");
		assert.deepEqual([sub.child.status, sub.parent_call_index], ["not_started", null]);
		assert.match(sub.child.error, /registry has no "google\/gemini-3\.5-flash-lite"/);
	});

	test("after /route off the tool refuses: no decision, no child, no subtask line", async () => {
		const { spawn, calls } = fakeSpawn(() => assert.fail("spawned"));
		const h = realPolicy({}, FLASH_LITE, spawn);
		await call(h);
		await h.pi.command("route", "off");
		const result = await h.pi.tool("subtask", SPEC);
		assert.equal(result.isError, true);
		assert.match(result.content[0].text, /Routing is off/);
		assert.equal(calls.length, 0);
		assert.ok(!h.lines().some((l) => l.type === "subtask"));
	});

	test("demo (ROUTER_SUBTASK_DEMO=1): one message at the first agent start; the subtask line says demo", async () => {
		const { spawn, calls } = fakeSpawn(printsAndExits([messageEnd(FLASH_LITE, { text: "found it" })]));
		const h = realPolicy({ ROUTER_SUBTASK_DEMO: "1" }, FLASH_LITE, spawn);
		assert.deepEqual(await h.pi.beforeAgentStart(), [{ customType: "router-subtask-demo", content: DEMO_MESSAGE, display: true }]);
		assert.deepEqual(await h.pi.beforeAgentStart(), [], "once per session");
		await h.pi.tool("subtask", SPEC);
		assert.equal(lineOf(h.lines(), "subtask").demo, true);
		assert.ok(!("ROUTER_SUBTASK_DEMO" in calls[0].options.env), "the child gets no demo message");
		assert.equal(realPolicy({}, FLASH_LITE, spawn).pi.beforeAgentStartHandlers.length, 0, "no demo without the variable");
	});

	test("the parent's abort ends the child", async () => {
		const controller = new AbortController();
		const { spawn, calls } = fakeSpawn((child) => {
			controller.abort();
			child.emit("close", null, "SIGTERM");
		});
		const h = realPolicy({}, FLASH_LITE, spawn);
		const result = await h.pi.tool("subtask", SPEC, controller.signal);
		assert.deepEqual(calls[0].child.kills, ["SIGTERM"]);
		assert.equal(result.isError, true);
		assert.equal(lineOf(h.lines(), "subtask").child.status, "aborted");
	});
});
