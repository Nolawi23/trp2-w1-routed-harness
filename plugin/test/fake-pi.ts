/**
 * A fake Pi for driving router.ts: it keeps the handlers the router registers, fires events in the order
 * Pi 1.8.0 does, and implements setModel / modelRegistry.find over a fixed model list.
 *
 * Event order of one call (pi-agent-core dist/agent-loop.js:56-185, pi-ai dist/api/google-generative-ai.js:42-46):
 *   turn_start -> before_provider_request -> [after_provider_response on an HTTP error] -> message_end
 *   (assistant) -> tool_result per tool -> turn_end.
 * Pi's auto-retry after a failed attempt (dist/core/agent-session.js:1626-1630, 3233-3267) runs the loop
 * again with agent.continue(), so turn_start and before_provider_request fire again for the retry
 * (pi-agent-core dist/agent-loop.js:74).
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
	AssistantMessageLike,
	BeforeAgentStartResultLike,
	CommandLike,
	PiApiLike,
	PiContextLike,
	PiEventName,
	PiEvents,
	PiModelLike,
	ToolLike,
	ToolResultOut,
} from "../src/pi-types.ts";
import { type Router, type RouterDeps, startRouter, TRACE_FILE } from "../src/router.ts";
import type { ToolResultLike } from "../src/signals.ts";
import type { PiUsage } from "../src/trace.ts";
import { ENGINES_CONFIG, FIXTURE, parseYaml } from "./helpers.ts";

type Handler = (event: unknown, ctx: PiContextLike) => Promise<undefined> | undefined;

export const REGISTRY: PiModelLike[] = [
	{ provider: "test", id: "small" },
	{ provider: "test", id: "medium" },
	{ provider: "test", id: "large" },
];

export class FakePi implements PiApiLike {
	handlers = new Map<string, Handler[]>();
	beforeAgentStartHandlers: ((event: { type: "before_agent_start" }, ctx: PiContextLike) => Promise<BeforeAgentStartResultLike | undefined>)[] = [];
	commands = new Map<string, CommandLike>();
	tools = new Map<string, ToolLike>();
	setModelCalls: string[] = [];
	setModelResult = true;
	aborts = 0;
	/** What the router showed with ctx.ui.notify (when hasUI is true). */
	notices: { text: string; level: string | undefined }[] = [];
	ctx: PiContextLike;

	constructor(start: PiModelLike = REGISTRY[0], cwd = "/work") {
		this.ctx = {
			cwd,
			model: start,
			modelRegistry: { find: (provider, id) => REGISTRY.find((m) => m.provider === provider && m.id === id) },
			abort: () => {
				this.aborts++;
			},
			hasUI: false,
			ui: { notify: (text, level) => this.notices.push({ text, level }) },
			getSystemPrompt: () => "system prompt",
		};
	}

	on(event: string, handler: (event: any, ctx: PiContextLike) => any): void {
		if (event === "before_agent_start") {
			this.beforeAgentStartHandlers.push(handler);
			return;
		}
		const list = this.handlers.get(event) ?? [];
		list.push(handler as Handler);
		this.handlers.set(event, list);
	}

	registerCommand(name: string, options: CommandLike): void {
		assert.ok(!this.commands.has(name), `command /${name} registered twice`);
		this.commands.set(name, options);
	}

	registerTool(tool: ToolLike): void {
		assert.ok(!this.tools.has(tool.name), `tool ${tool.name} registered twice`);
		this.tools.set(tool.name, tool);
	}

	/** Run a command as Pi does when the user types "/name args" (agent-session.js:1821-1833). */
	async command(name: string, args = ""): Promise<void> {
		const command = this.commands.get(name);
		assert.ok(command, `no /${name} command`);
		await command.handler(args, this.ctx);
	}

	/** Call a registered tool as the agent loop does. */
	async tool(name: string, params: unknown, signal?: AbortSignal): Promise<ToolResultOut> {
		const tool = this.tools.get(name);
		assert.ok(tool, `no ${name} tool`);
		return tool.execute("call-1", params, signal, undefined, this.ctx);
	}

	/** Fire before_agent_start and collect the messages handlers add (runner.js:1144-1177). */
	async beforeAgentStart(): Promise<BeforeAgentStartResultLike["message"][]> {
		const messages: BeforeAgentStartResultLike["message"][] = [];
		for (const handler of this.beforeAgentStartHandlers) {
			const result = await handler({ type: "before_agent_start" }, this.ctx);
			if (result?.message) messages.push(result.message);
		}
		return messages;
	}

	async setModel(model: PiModelLike): Promise<boolean> {
		this.setModelCalls.push(`${model.provider}/${model.id}`);
		if (this.setModelResult) this.ctx.model = model;
		return this.setModelResult;
	}

	/** Fire an event like Pi's runner: await each handler and check it returns nothing. */
	async emit<E extends PiEventName>(name: E, event: Omit<PiEvents[E], "type">): Promise<void> {
		for (const handler of this.handlers.get(name) ?? []) {
			const result = await handler({ type: name, ...event }, this.ctx);
			assert.equal(result, undefined, `${name} handler returned a value`);
		}
	}
}

export const usageOf = (input: number, output: number, cacheRead = 0, cacheWrite = 0, cost = 0.001): PiUsage => ({
	input,
	output,
	cacheRead,
	cacheWrite,
	totalTokens: input + output + cacheRead + cacheWrite,
	cost: { total: cost },
});

export const assistant = (
	pi: FakePi,
	usage: PiUsage,
	stopReason = "toolUse",
	errorMessage?: string,
	toolCalls = 0,
): AssistantMessageLike => ({
	role: "assistant",
	provider: pi.ctx.model?.provider ?? "none",
	model: pi.ctx.model?.id ?? "none",
	usage,
	stopReason,
	...(errorMessage === undefined ? {} : { errorMessage }),
	content: [{ type: "text" }, ...Array.from({ length: toolCalls }, () => ({ type: "toolCall" }))],
});

export const bash = (command: string, exitCode: number, output = ""): ToolResultLike => ({
	toolName: "bash",
	input: { command },
	content: [{ type: "text", text: exitCode === 0 ? output : `${output}\nCommand exited with code ${exitCode}` }],
	structuredContent: { output, truncated: false, exit_code: exitCode, wall_time_seconds: 0.1 },
	isError: exitCode !== 0,
});

export const edit = (path: string, patch = "@@ -10,3 +10,4 @@\n-a\n+b\n"): ToolResultLike => ({
	toolName: "edit",
	input: { path, edits: [] },
	content: [{ type: "text", text: `Edited ${path}` }],
	details: { diff: "", patch, firstChangedLine: 10 },
	isError: false,
});

/** A clock the router reads; tests move it. */
export class Clock {
	ms = Date.parse("2026-12-11T12:00:00.000Z");
	now = () => this.ms;
	tick(ms: number) {
		this.ms += ms;
	}
}

export interface Harness {
	pi: FakePi;
	router: Router;
	clock: Clock;
	dir: string;
	stderr: string[];
	/** Every pacing wait the router asked for, in ms (the fake sleep moves the clock instead). */
	sleeps: number[];
	lines(): Record<string, any>[];
}

export function harness(env: Partial<Record<string, string>> = {}, deps: Partial<RouterDeps> = {}, start?: PiModelLike): Harness {
	const dir = mkdtempSync(join(tmpdir(), "router-test-"));
	const pi = new FakePi(start);
	const clock = new Clock();
	const stderr: string[] = [];
	const sleeps: number[] = [];
	const router = startRouter(pi, {
		// PI_CODING_AGENT_DIR: an empty folder, so tests never read this machine's ~/.pi/agent
		env: { ROUTER_POLICY: FIXTURE, ROUTER_ENGINE: "rules", ROUTER_TRACE_DIR: dir, ROUTER_TASK_ID: "task-1", PI_CODING_AGENT_DIR: join(dir, "pi-agent"), ...env },
		parseYaml,
		piVersion: "1.8.0",
		enginesConfigFile: ENGINES_CONFIG,
		now: clock.now,
		stderr: (text) => stderr.push(text),
		sleep: async (ms) => {
			sleeps.push(ms);
			clock.tick(ms);
		},
		cwd: () => "/work",
		...deps,
	});
	return { pi, router, clock, dir, stderr, sleeps, lines: () => readTrace(dir) };
}

export const readTrace = (dir: string): Record<string, any>[] =>
	readFileSync(join(dir, TRACE_FILE), "utf8")
		.split("\n")
		.filter((l) => l !== "")
		.map((l) => JSON.parse(l));

export interface CallSpec {
	usage?: PiUsage;
	stopReason?: string;
	latencyMs?: number;
	tools?: ToolResultLike[];
}

/** One successful call: turn_start, before_provider_request, message_end, tool results, turn_end. */
export async function call(h: Harness, spec: CallSpec = {}): Promise<void> {
	const { pi, clock } = h;
	await pi.emit("turn_start", { turnIndex: 0, timestamp: clock.ms });
	clock.tick(50); // turn_start -> request
	await pi.emit("before_provider_request", { payload: {} });
	clock.tick(spec.latencyMs ?? 1_000);
	const message = assistant(pi, spec.usage ?? usageOf(2_000, 300), spec.stopReason ?? "toolUse", undefined, spec.tools?.length ?? 0);
	await pi.emit("message_end", { message });
	for (const tool of spec.tools ?? []) await pi.emit("tool_result", tool);
	await pi.emit("turn_end", { turnIndex: 0, message });
}
