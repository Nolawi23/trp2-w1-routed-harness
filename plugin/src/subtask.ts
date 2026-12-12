/**
 * The sub-task level (R4): a "subtask" tool that runs one piece of the work in a fresh-context child Pi,
 * from a written spec (goal, relevant files, what is known, what to return).
 *
 * Pattern: Pi 1.8.0's sub-agent example (pi-coding-agent examples/extensions/subagent/index.ts): one
 * separate `pi` process per call, started with `--mode json -p --no-session`, so the child has its own
 * context window; the parent reads the child's message_end events from stdout (index.ts:389, 438-475,
 * 498-502). What differs here:
 *   - The child's model is chosen by decide() (router.ts) in a new cache scope, which starts cold
 *     (estimator.ts startSubtask), with no tool calls in the child's session yet, so gemini_signature_lock
 *     has nothing to refuse. After a one-way step down, this is the only way a task gets back to a model
 *     that requires thought signatures (decide.ts 5b).
 *   - The model goes in as --provider <p> --model <id>, the form Harbor's Pi adapter uses
 *     (harbor/agents/installed/pi.py:521-525; Pi: dist/main.js:400-410, dist/core/model-resolver.js:307-335).
 *   - The routing plugin loads in the child too (--extension <this plugin's index.ts>), with its own trace
 *     folder under the parent's, the parent's remaining daily quota, and ROUTER_SUBTASK_INDEX set: a child
 *     neither offers the subtask tool nor registers /route (one level only).
 *   - The prompt goes in on stdin, not in argv, as Harbor does for the main run (Pi reads piped stdin in
 *     print mode: dist/main.js:54-71, 816-825).
 *   - One spec per call; no agent files, no parallel or chain modes. The tool is "sequential" (one child at
 *     a time: pi-agent-core dist/agent-loop.js:374), so children never share a provider's rpm limit.
 * The tool's parameters are plain JSON Schema: Pi validates any JSON Schema (pi-ai dist/utils/validation.js:
 * 40-55) and sends it to Gemini as parametersJsonSchema (pi-ai dist/api/google-shared.js:426-445).
 */
import { existsSync, readFileSync } from "node:fs";
import type { PiUsage, SubtaskModelUsage, SubtaskRecord, SubtaskSpec } from "./trace.ts";
import { promptTokens } from "./estimator.ts";
import { QUOTA_ENV } from "./quota.ts";
import type { ModelRef } from "./policy.ts";

export const SUBTASK_TOOL = "subtask";
/** Set in a child's environment (its sub-task number): the child registers neither the tool nor /route. */
export const SUBTASK_INDEX_ENV = "ROUTER_SUBTASK_INDEX";
/** Smoke runs only: "1" adds one message at the start of the session asking the model to use the tool once. */
export const SUBTASK_DEMO_ENV = "ROUTER_SUBTASK_DEMO";
/** Child trace folders live in <parent trace dir>/subtasks/<n>. */
export const SUBTASK_DIR = "subtasks";
/** The tool result keeps at most this many characters of the child's answer (it goes into the parent's prompt). */
export const SUBTASK_OUTPUT_CAP = 16_000;
/** After SIGTERM on abort, SIGKILL if the child is still running after this long. */
export const KILL_AFTER_MS = 5_000;

export const SUBTASK_PARAMETERS = {
	type: "object",
	properties: {
		goal: { type: "string", description: "What the sub-task must achieve, in one or two sentences." },
		relevant_files: {
			type: "array",
			items: { type: "string" },
			description: "Files the sub-task should read or change, relative to the working directory.",
		},
		known: {
			type: "string",
			description: "What is already known: findings, failed attempts, constraints. The sub-task sees nothing else from this session.",
		},
		to_return: { type: "string", description: "What the sub-task's final answer must contain." },
	},
	required: ["goal", "relevant_files", "known", "to_return"],
	additionalProperties: false,
} as const;

export const SUBTASK_DESCRIPTION = [
	"Run one self-contained piece of the work in a fresh session that has none of this conversation, and get its final answer back.",
	"Write a complete spec: the goal, the relevant files, what is already known, and what the answer must contain.",
	"The sub-task has the same tools and working directory and can edit files. The router chooses its model.",
].join(" ");

export const SUBTASK_SNIPPET = "subtask: run a self-contained piece of the work in a fresh session, from a written spec";

export const DEMO_MESSAGE =
	"Before you start on the task, call the subtask tool exactly once: ask it to find the code this task is about " +
	"and to return the relevant file paths and function names, without editing anything. Then continue with the task.";

/** The tool's parameters as a spec. Pi has already validated them against SUBTASK_PARAMETERS. */
export function parseSpec(params: unknown): SubtaskSpec {
	const p = (params ?? {}) as Record<string, unknown>;
	const text = (value: unknown): string => (typeof value === "string" ? value : "");
	const files = Array.isArray(p.relevant_files) ? p.relevant_files.filter((f): f is string => typeof f === "string") : [];
	return { goal: text(p.goal), relevant_files: files, known: text(p.known), to_return: text(p.to_return) };
}

/** The child's whole prompt: the spec, nothing from the parent's conversation. */
export function subtaskPrompt(spec: SubtaskSpec): string {
	const files = spec.relevant_files.length > 0 ? spec.relevant_files.map((f) => `- ${f}`).join("\n") : "(none given)";
	return [
		"You are running one sub-task of a larger coding task, in a fresh session. Do only this sub-task, then",
		"give your final answer as asked under \"What to return\".",
		"",
		"Goal:",
		spec.goal.trim() || "(none given)",
		"",
		"Relevant files:",
		files,
		"",
		"What is already known:",
		spec.known.trim() || "(nothing)",
		"",
		"What to return:",
		spec.to_return.trim() || "(not specified)",
		"",
	].join("\n");
}

/** Pi's arguments for the child (the prompt goes on stdin). */
export function childArgs(model: ModelRef, extensionFile: string): string[] {
	return ["--mode", "json", "-p", "--no-session", "--provider", model.provider, "--model", model.id, "--extension", extensionFile];
}

/**
 * How to start Pi again: the same Node and Pi entry script as this process when that script exists
 * (inside Pi, process.argv[1] is Pi's CLI), otherwise `pi` from PATH.
 */
export function piInvocation(
	args: string[],
	script: string | undefined = process.argv[1],
	execPath: string = process.execPath,
	exists: (file: string) => boolean = existsSync,
): { command: string; args: string[] } {
	if (script && exists(script)) return { command: execPath, args: [script, ...args] };
	return { command: "pi", args };
}

/** The child's environment: the parent's, plus its own trace folder, sub-task number and quota. */
export function childEnv(
	env: Readonly<Record<string, string | undefined>>,
	options: { traceDir: string; index: number; quotaRemaining: Readonly<Record<string, number>> },
): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [key, value] of Object.entries(env)) if (value !== undefined) out[key] = value;
	out.ROUTER_TRACE_DIR = options.traceDir;
	out[SUBTASK_INDEX_ENV] = String(options.index);
	out[QUOTA_ENV] = JSON.stringify(options.quotaRemaining);
	out.ROUTER_OFF = "0";
	delete out[SUBTASK_DEMO_ENV];
	return out;
}

// ---------------------------------------------------------------------------------------------
// Running the child
// ---------------------------------------------------------------------------------------------

/** The part of node's ChildProcess the runner uses (tests pass a fake). */
export interface ChildProcessLike {
	stdout: { on(event: "data", listener: (chunk: Buffer | string) => void): unknown } | null;
	stderr: { on(event: "data", listener: (chunk: Buffer | string) => void): unknown } | null;
	stdin: { on(event: "error", listener: (error: Error) => void): unknown; end(text: string): unknown } | null;
	on(event: "close", listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
	on(event: "error", listener: (error: Error) => void): unknown;
	kill(signal: NodeJS.Signals): boolean;
}

export type SpawnLike = (
	command: string,
	args: string[],
	options: { cwd: string; env: Record<string, string>; stdio: ["pipe", "pipe", "pipe"] },
) => ChildProcessLike;

/** One assistant message the child finished (a message_end event on its stdout). */
export interface ChildMessage {
	provider: string;
	model: string;
	usage: PiUsage;
	stopReason: string;
	errorMessage: string | null;
	/** The message's text parts, joined. */
	text: string;
}

export interface ChildRun {
	status: SubtaskRecord["child"]["status"];
	exit_code: number | null;
	signal: string | null;
	stop_reason: string | null;
	error: string | null;
	messages: ChildMessage[];
	/** The last assistant message with text: the child's answer. */
	output: string;
	wall_ms: number;
}

const STDERR_TAIL = 500;

/** An assistant message_end event from Pi's JSON stream, or null for any other line. */
export function parseChildLine(line: string): ChildMessage | null {
	if (!line.trim()) return null;
	let event: unknown;
	try {
		event = JSON.parse(line);
	} catch {
		return null;
	}
	const e = event as { type?: unknown; message?: Record<string, unknown> };
	if (e?.type !== "message_end" || e.message?.role !== "assistant") return null;
	const m = e.message;
	const u = (m.usage ?? {}) as Record<string, unknown>;
	const n = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0);
	const content = Array.isArray(m.content) ? (m.content as { type?: unknown; text?: unknown }[]) : [];
	return {
		provider: typeof m.provider === "string" ? m.provider : "unknown",
		model: typeof m.model === "string" ? m.model : "unknown",
		usage: {
			input: n(u.input),
			output: n(u.output),
			cacheRead: n(u.cacheRead),
			cacheWrite: n(u.cacheWrite),
			totalTokens: n(u.totalTokens),
			cost: { total: n((u.cost as { total?: unknown } | undefined)?.total) },
		},
		stopReason: typeof m.stopReason === "string" ? m.stopReason : "unknown",
		errorMessage: typeof m.errorMessage === "string" ? m.errorMessage : null,
		text: content
			.filter((part) => part?.type === "text" && typeof part.text === "string")
			.map((part) => part.text as string)
			.join("\n"),
	};
}

/** Start the child, feed it the prompt on stdin, collect its assistant messages until it exits. Never rejects. */
export function runChild(options: {
	spawn: SpawnLike;
	command: string;
	args: string[];
	cwd: string;
	env: Record<string, string>;
	input: string;
	signal?: AbortSignal;
	now: () => number;
	killAfterMs?: number;
}): Promise<ChildRun> {
	const started = options.now();
	const messages: ChildMessage[] = [];
	let stderr = "";
	let buffer = "";
	let aborted = false;

	const finish = (outcome: { code: number | null; signal: string | null; spawnError?: string }): ChildRun => {
		if (buffer.trim()) {
			const message = parseChildLine(buffer);
			if (message) messages.push(message);
			buffer = "";
		}
		const last = messages.at(-1) ?? null;
		const stop = last?.stopReason ?? null;
		const tail = stderr.trim().slice(-STDERR_TAIL);
		let status: ChildRun["status"] = "completed";
		let error: string | null = null;
		if (outcome.spawnError !== undefined) {
			status = "not_started";
			error = `could not start the child: ${outcome.spawnError}`;
		} else if (aborted) {
			status = "aborted";
			error = "the parent's tool call was aborted";
		} else if (outcome.signal) {
			status = "failed";
			error = `the child was ended by signal ${outcome.signal}`;
		} else if (outcome.code !== 0) {
			status = "failed";
			error = `the child exited with code ${outcome.code}${tail ? `: ${tail}` : ""}`;
		} else if (stop === "aborted") {
			status = "aborted";
			error = last?.errorMessage ?? "the child's last call was aborted";
		} else if (stop === "error") {
			status = "failed";
			error = last?.errorMessage ?? "the child's last call failed";
		}
		const answer = [...messages].reverse().find((m) => m.text.trim() !== "");
		return {
			status,
			exit_code: outcome.code,
			signal: outcome.signal,
			stop_reason: stop,
			error,
			messages,
			output: answer?.text ?? "",
			wall_ms: Math.max(0, options.now() - started),
		};
	};

	return new Promise<ChildRun>((resolve) => {
		let settled = false;
		let killTimer: ReturnType<typeof setTimeout> | undefined;
		const settle = (outcome: { code: number | null; signal: string | null; spawnError?: string }) => {
			if (settled) return;
			settled = true;
			if (killTimer) clearTimeout(killTimer);
			options.signal?.removeEventListener("abort", onAbort);
			resolve(finish(outcome));
		};
		let child: ChildProcessLike;
		const onAbort = () => {
			if (settled || aborted) return;
			aborted = true;
			child.kill("SIGTERM");
			killTimer = setTimeout(() => {
				if (!settled) child.kill("SIGKILL");
			}, options.killAfterMs ?? KILL_AFTER_MS);
		};
		if (options.signal?.aborted) {
			aborted = true;
			settle({ code: null, signal: null });
			return;
		}
		try {
			child = options.spawn(options.command, options.args, { cwd: options.cwd, env: options.env, stdio: ["pipe", "pipe", "pipe"] });
		} catch (error) {
			settle({ code: null, signal: null, spawnError: error instanceof Error ? error.message : String(error) });
			return;
		}
		child.stdout?.on("data", (chunk) => {
			const lines = (buffer + chunk.toString()).split("\n");
			buffer = lines.pop() ?? "";
			for (const line of lines) {
				const message = parseChildLine(line);
				if (message) messages.push(message);
			}
		});
		child.stderr?.on("data", (chunk) => {
			stderr = (stderr + chunk.toString()).slice(-4 * STDERR_TAIL);
		});
		child.on("error", (error) => settle({ code: null, signal: null, spawnError: error.message }));
		child.on("close", (code, signal) => settle({ code, signal }));
		child.stdin?.on("error", () => {
			// the child exited before reading its prompt; "close" reports how it ended
		});
		child.stdin?.end(options.input);
		options.signal?.addEventListener("abort", onAbort, { once: true });
	});
}

// ---------------------------------------------------------------------------------------------
// What the child used
// ---------------------------------------------------------------------------------------------

/** Usage per model from the child's assistant messages; a failed attempt counts, its tokens do not. */
export function summarizeUsage(messages: readonly ChildMessage[], costAtPolicy: (model: string, usage: PiUsage) => number | null): SubtaskRecord["usage"] {
	const byModel = new Map<string, SubtaskModelUsage>();
	for (const message of messages) {
		const key = `${message.provider}/${message.model}`;
		let entry = byModel.get(key);
		if (!entry) {
			entry = {
				model: key,
				calls: 0,
				failed_attempts: 0,
				input_tokens: 0,
				output_tokens: 0,
				cache_read_tokens: 0,
				cache_write_tokens: 0,
				prompt_tokens: 0,
				cost_usd: 0,
				pi_cost_usd: 0,
			};
			byModel.set(key, entry);
		}
		if (message.stopReason === "error") {
			entry.failed_attempts++;
			continue;
		}
		const u = message.usage;
		entry.calls++;
		entry.input_tokens += u.input;
		entry.output_tokens += u.output;
		entry.cache_read_tokens += u.cacheRead;
		entry.cache_write_tokens += u.cacheWrite;
		entry.prompt_tokens += promptTokens(u);
		entry.pi_cost_usd += u.cost.total;
		const cost = costAtPolicy(key, u);
		entry.cost_usd = cost === null || entry.cost_usd === null ? null : entry.cost_usd + cost;
	}
	const models = [...byModel.values()];
	const priced = models.filter((m) => m.cost_usd !== null);
	return {
		calls: models.reduce((sum, m) => sum + m.calls, 0),
		failed_attempts: models.reduce((sum, m) => sum + m.failed_attempts, 0),
		cost_usd: priced.reduce((sum, m) => sum + (m.cost_usd ?? 0), 0),
		pi_cost_usd: models.reduce((sum, m) => sum + m.pi_cost_usd, 0),
		unpriced_calls: models.filter((m) => m.cost_usd === null).reduce((sum, m) => sum + m.calls, 0),
		models,
	};
}

/**
 * Daily-quota requests the child made. Best source: the child's own quota end line (it counts every
 * attempt and provider retry: quota.ts). Without one: one request per assistant message, a lower bound.
 */
export function childQuota(
	traceFile: string,
	messages: readonly ChildMessage[],
	groupOf: (model: ModelRef) => string | null,
): SubtaskRecord["quota"] {
	try {
		const lines = readFileSync(traceFile, "utf8").split("\n").filter((l) => l.trim() !== "");
		for (let i = lines.length - 1; i >= 0; i--) {
			let record: { type?: unknown; phase?: unknown; groups?: unknown };
			try {
				record = JSON.parse(lines[i]);
			} catch {
				continue;
			}
			if (record.type !== "quota" || record.phase !== "end" || !Array.isArray(record.groups)) continue;
			const requests = (record.groups as { group?: unknown; requests?: unknown }[])
				.filter((g) => typeof g.group === "string" && typeof g.requests === "number" && Number.isInteger(g.requests) && g.requests >= 0)
				.map((g) => ({ group: g.group as string, requests: g.requests as number }));
			return { source: "child_trace", requests };
		}
	} catch {
		// no child trace: fall back to the messages
	}
	if (messages.length === 0) return { source: "none", requests: [] };
	const counts = new Map<string, number>();
	for (const message of messages) {
		const group = groupOf({ provider: message.provider, id: message.model });
		if (group !== null) counts.set(group, (counts.get(group) ?? 0) + 1);
	}
	return { source: "child_messages", requests: [...counts].map(([group, requests]) => ({ group, requests })) };
}

/** The child's answer, cut to `cap` characters for the parent's prompt. */
export function capOutput(text: string, cap = SUBTASK_OUTPUT_CAP): { text: string; truncated: boolean } {
	if (text.length <= cap) return { text, truncated: false };
	return { text: `${text.slice(0, cap)}\n[sub-task answer cut at ${cap} of ${text.length} characters]`, truncated: true };
}
