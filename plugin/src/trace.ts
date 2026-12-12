/**
 * Append-only JSONL trace (R8): one line per routing decision, with a fixed, validated schema.
 *
 * Life of a decision record:
 *   1. decide() returns a Decision before the call: TraceWriter.decision() holds it in memory.
 *   2. The call finishes: TraceWriter.callFinished() fills in the reported usage and the call's latency
 *      and appends the line at once, so a run that is killed still leaves every finished call on disk.
 *   3. The task ends: TraceWriter.endTask() appends any decision whose call never finished (usage and
 *      latency null), then one "task_end" line with how Pi's run ended.
 *
 * The raw file is evidence: it is only ever appended to, and nothing rewrites it. The verifier's reward
 * exists only after Pi exits, so it never appears in the raw file. A post-run step (postrun.ts) reads a
 * finished trial and writes a separate filled copy: the same lines, each with two more keys,
 * "task_outcome" (from the task's task_end line, null if Pi never wrote one) and "reward".
 *
 * Besides decisions and task_end, the plugin appends one-off lines: plugin_loaded, load_error, routing_off,
 * usage (a call's usage when routing is off), provider_error (a failed attempt), pace (a wait before a
 * request, to stay under the model's rpm limit), compaction, handler_error, quota (daily request counts
 * per policy group, once at load and once at the end), the two lines written when the plugin ends
 * the session itself: switch_test_end (smoke runs) and floor_unmet_abort, and two lines that only a
 * routed session writes: subtask (level "subtask": the decision that chose a fresh-context child's model,
 * and the child's usage; subtask.ts) and route_off (the /route off command).
 *
 * Every line is validated against the schema before it is written; an invalid line is refused.
 */
import { appendFileSync } from "node:fs";
import type { Decision } from "./decide.ts";
import { RULE_IDS } from "./decide.ts";
import { promptTokens } from "./estimator.ts";
import { bool, checkSpec, constant, int, list, nullable, num, obj, oneOf, type Problem, type Spec, str, timestamp } from "./schema.ts";

export const TRACE_SCHEMA_VERSION = 1;

/** Pi's AssistantMessage.usage (pi-ai dist/types.d.ts:303-337), the fields the trace keeps. */
export interface PiUsage {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	totalTokens: number;
	cost: { total: number };
}

export interface ReportedUsageRecord {
	/** Physical model that answered, "provider/id" (AssistantMessage.provider / .model). */
	model: string;
	stop_reason: string;
	input_tokens: number;
	output_tokens: number;
	cache_read_tokens: number;
	cache_write_tokens: number;
	total_tokens: number;
	/** input + cacheRead + cacheWrite: Pi's `input` excludes cached tokens. */
	prompt_tokens: number;
	cost_usd: number;
}

export interface TaskOutcome {
	/** How Pi's run ended. */
	pi_status: "completed" | "aborted" | "error";
	calls: number;
	/** Parent spend plus sub-tasks' spend (same cost the ceiling uses). */
	total_cost_usd: number;
}

export interface DecisionRecord {
	type: "decision";
	schema_version: typeof TRACE_SCHEMA_VERSION;
	timestamp: string;
	task_id: string;
	call_index: number;
	engine: Decision["engine"];
	rule: Decision["rule"];
	rules_fired: Decision["rules_fired"];
	from: Decision["from"];
	chosen: Decision["to"];
	switched: boolean;
	floor: Decision["floor"];
	ceiling: Decision["ceiling"];
	latency_rule: Decision["latency"];
	estimate: Decision["estimate"];
	/** The prompt size decide() was given for this call: an estimate, made before the call. */
	next_prompt: NextPromptEstimate;
	/** What the plugin did with the decision in Pi. */
	applied: Applied;
	/** finished: the call answered; no_response: it was sent but never answered (every attempt failed or Pi
	 * stopped); not_sent: the agent stopped before making the call. */
	call_state: "finished" | "no_response" | "not_sent";
	reported_usage: ReportedUsageRecord | null;
	latency_ms: number | null;
}

export const NEXT_PROMPT_METHOD = "estimate: last prompt + last output + new tool-result chars / 4";

export interface NextPromptEstimate {
	tokens: number;
	last_prompt_tokens: number;
	last_output_tokens: number;
	tool_result_chars: number;
	method: typeof NEXT_PROMPT_METHOD;
}

export interface Applied {
	/** not_needed: no switch; ok: pi.setModel returned true; refused: it returned false; not_found: Pi's
	 * model registry has no such model. Only "ok" changes the model. */
	set_model: "not_needed" | "ok" | "refused" | "not_found";
	/** The model the session is on after applying, "provider/id". */
	model: string;
	/** The engine's effort is recorded in `chosen.effort` but not applied yet: Pi's default stays. */
	effort: "not_applied";
}

export interface TaskEndRecord {
	type: "task_end";
	schema_version: typeof TRACE_SCHEMA_VERSION;
	timestamp: string;
	task_id: string;
	decisions: number;
	outcome: TaskOutcome;
}

interface Header<T extends string> {
	type: T;
	schema_version: typeof TRACE_SCHEMA_VERSION;
	timestamp: string;
	task_id: string;
}

export interface PluginLoadedRecord extends Header<"plugin_loaded"> {
	plugin_version: string;
	policy_version: number;
	policy_file: string;
	engine: string;
	pi_version: string;
	routing: "on" | "off";
	/** The engines config in use; switch_test is true only for the smoke-run schedule. */
	engines_config_file: string;
	switch_test: boolean;
	pi_retry: PiRetrySettings;
	/** Pi's working directory when the plugin loaded (harbor_agents/routed_pi.py starts Pi in /testbed). */
	cwd: string;
}

/** Pi's retry settings as read from its settings file; null = not set there (Pi's default applies). */
export interface PiRetrySettings {
	settings_file: string;
	found: boolean;
	max_retries: number | null;
	base_delay_ms: number | null;
	provider_max_retries: number | null;
}

/** The plugin refused to start. task_id is null when ROUTER_TASK_ID itself was missing. */
export interface LoadErrorRecord extends Omit<Header<"load_error">, "task_id"> {
	task_id: string | null;
	problems: string[];
}

export interface RoutingOffRecord extends Header<"routing_off"> {
	reason: string;
}

/** A call's usage when routing is off (no decision line carries it). */
export interface UsageRecord extends Header<"usage"> {
	call_index: number;
	reported_usage: ReportedUsageRecord;
	latency_ms: number | null;
}

/** Switch test only (engines.switchtest.yaml end_after_calls): the plugin ended the session with ctx.abort(). */
export interface SwitchTestEndRecord extends Header<"switch_test_end"> {
	/** The next call, which was not made. */
	call_index: number;
	/** The model the session switched to. */
	model: string;
	calls_on_model: number;
}

/** Routing: a floor required a tier that gemini_signature_lock forbids, so the plugin ended the session
 * before the call (fail closed: no work runs below a floor). */
export interface FloorUnmetAbortRecord extends Header<"floor_unmet_abort"> {
	/** The call that was not made. */
	call_index: number;
	/** The model the session stays on, below the floor. */
	model: string;
	floor_tier: number;
	floor_globs: string[];
	/** Touched paths under those globs. */
	paths: string[];
	/** The gemini_signature_lock detail from the decision. */
	lock: string;
}

/** One failed attempt at a call. Pi's auto-retry makes the next attempt with retry + 1. */
export interface ProviderErrorRecord extends Header<"provider_error"> {
	call_index: number;
	/** 0 for the first attempt at this call. */
	retry: number;
	/** The last HTTP status Pi reported for the attempt (after_provider_response), null if none. */
	http_status: number | null;
	message: string;
	model: string | null;
	latency_ms: number | null;
}

/** The router held a request back to keep this model under its rpm limit (pacer.ts). */
export interface PaceRecord extends Header<"pace"> {
	call_index: number;
	/** 0 for the first attempt at this call. */
	retry: number;
	model: string;
	/** The policy's rpm limit for the model, and the rate the pacer keeps to. */
	rpm_limit: number;
	rpm_target: number;
	spacing_ms: number;
	wait_ms: number;
}

export interface CompactionRecord extends Header<"compaction"> {
	/** The call the reset cache applies to first. */
	call_index: number;
	reason: "manual" | "threshold" | "overflow";
	will_retry: boolean;
	scope: string;
}

/** Daily request counts per policy daily_quota group (quota.ts): at load (requests 0) and at session end. */
export interface QuotaRecord extends Header<"quota"> {
	phase: "start" | "end";
	/** How ROUTER_QUOTA_REMAINING was read: env (a JSON object), missing, or unreadable. */
	source: "env" | "missing" | "unreadable";
	/** The policy's quota_guard_min_remaining. */
	min_remaining: number;
	groups: {
		group: string;
		limit: number;
		/** The count ROUTER_QUOTA_REMAINING gave, null if none could be read. */
		reported: number | null;
		/** The count the guard started from: reported, cut to the limit; 0 if none (fail closed). */
		start: number;
		/** Requests counted in this session so far. */
		requests: number;
		remaining: number;
	}[];
	/** Why a count is 0 or was cut; empty when the variable was read cleanly. */
	problems: string[];
}

/** A plugin handler failed. Pi logs the error and carries on (runner.js emitError; print-mode.js:98-100). */
export interface HandlerErrorRecord extends Header<"handler_error"> {
	event: string;
	message: string;
}

/** A sub-task's spec as the model wrote it (the subtask tool's parameters). */
export interface SubtaskSpec {
	goal: string;
	relevant_files: string[];
	known: string;
	to_return: string;
}

/** The decision that chose the child's starting model (decide() in a cold cache scope). */
export interface SubtaskDecision {
	engine: Decision["engine"];
	rule: Decision["rule"];
	rules_fired: Decision["rules_fired"];
	/** The parent session's model when the sub-task started. */
	from: Decision["from"];
	/** The child's starting model. */
	chosen: Decision["to"];
	switched: boolean;
	floor: Decision["floor"];
	ceiling: Decision["ceiling"];
	latency_rule: Decision["latency"];
	estimate: Decision["estimate"];
	/** The child's cache scope: new and empty, so every model is priced cold. */
	scope: string;
	/** Paths the floors were checked against: the parent's edits so far plus the spec's relevant files. */
	paths: string[];
}

/** Usage of one model in the child, from the child's assistant messages (Pi's JSON event stream). */
export interface SubtaskModelUsage {
	model: string;
	calls: number;
	failed_attempts: number;
	input_tokens: number;
	output_tokens: number;
	cache_read_tokens: number;
	cache_write_tokens: number;
	prompt_tokens: number;
	/** At the policy's prices; null when the policy does not list the model. */
	cost_usd: number | null;
	pi_cost_usd: number;
}

/** One sub-task, written to the parent trace when the child has exited (or could not start). */
export interface SubtaskRecord extends Header<"subtask"> {
	level: "subtask";
	/** 1 for the session's first sub-task. */
	subtask_index: number;
	/** The parent call whose tool call started the sub-task; null before the first call finished. */
	parent_call_index: number | null;
	/** The demo prompt (ROUTER_SUBTASK_DEMO=1, smoke runs only) was in the session. */
	demo: boolean;
	spec: SubtaskSpec;
	prompt_chars: number;
	decision: SubtaskDecision;
	child: {
		/** ROUTER_TRACE_DIR of the child: its own trace.jsonl, receipt and route.txt. */
		trace_dir: string;
		/** completed / failed / aborted as Pi ended; not_started when no process ran. */
		status: "completed" | "failed" | "aborted" | "not_started";
		exit_code: number | null;
		signal: string | null;
		stop_reason: string | null;
		error: string | null;
		/** Characters of the child's final answer, and whether the tool result cut it. */
		output_chars: number;
		output_truncated: boolean;
		/** Wall time from spawn to exit. */
		wall_ms: number;
		/** The parent waited this long for the chosen model's request slot before starting the child. */
		pace_wait_ms: number;
	};
	usage: {
		calls: number;
		failed_attempts: number;
		/** Sum at policy prices over models the policy lists. */
		cost_usd: number;
		pi_cost_usd: number;
		unpriced_calls: number;
		models: SubtaskModelUsage[];
	};
	/** Daily-quota requests the child made, added to the parent's count. child_trace: the child's own
	 * quota end line; child_messages: one per assistant message (a lower bound: provider retries are not
	 * seen); none: the child made no request. */
	quota: { source: "child_trace" | "child_messages" | "none"; requests: { group: string; requests: number }[] };
}

/** The /route off command: routing stops for the rest of the session and Pi goes back to its starting model
 * unless gemini_signature_lock refuses that switch (in which case Pi stays on its current model). */
export interface RouteOffRecord extends Header<"route_off"> {
	/** The next call, the first one routing no longer decides. */
	call_index: number;
	/** The model when the command ran, and the session's starting model; null when Pi had no model. */
	from_model: string | null;
	to_model: string | null;
	/** refused_by_lock: gemini_signature_lock refused switching back to the starting model; Pi stayed on from_model. */
	set_model: Applied["set_model"] | "refused_by_lock";
	/** Set when gemini_signature_lock refused switching back to the starting model (expected HTTP 400). */
	warning: string | null;
}

export type TraceRecord =
	| DecisionRecord
	| TaskEndRecord
	| PluginLoadedRecord
	| LoadErrorRecord
	| RoutingOffRecord
	| UsageRecord
	| ProviderErrorRecord
	| PaceRecord
	| CompactionRecord
	| SwitchTestEndRecord
	| FloorUnmetAbortRecord
	| QuotaRecord
	| HandlerErrorRecord
	| SubtaskRecord
	| RouteOffRecord;

/** A line of the filled copy: the raw line plus what is only known after the trial. */
export type FilledRecord = TraceRecord & {
	/** The task's task_end outcome; null when the raw trace has no task_end line for the task. */
	task_outcome: TaskOutcome | null;
	/** The verifier's reward; null when the trial has no reward file. */
	reward: number | null;
};

// ---------------------------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------------------------

const count = int(0);
const usd = num({ min: 0 });

const CALL_ESTIMATE = obj({
	model: str,
	warm: bool,
	age_s: nullable(num({ min: 0 })),
	prefix_tokens: count,
	cached_tokens: count,
	uncached_tokens: count,
	cache_write_tokens: count,
	output_tokens: count,
	usd,
});

const TASK_OUTCOME = obj({
	pi_status: oneOf(["completed", "aborted", "error"]),
	calls: count,
	total_cost_usd: usd,
});

const REPORTED_USAGE = obj({
	model: str,
	stop_reason: str,
	input_tokens: count,
	output_tokens: count,
	cache_read_tokens: count,
	cache_write_tokens: count,
	total_tokens: count,
	prompt_tokens: count,
	cost_usd: usd,
});

const header = (type: string, taskId: Spec = str) => ({
	type: constant(type),
	schema_version: constant(TRACE_SCHEMA_VERSION),
	timestamp,
	task_id: taskId,
});

const ENGINE_SPEC = obj({
	name: str,
	input: obj({
		turn_index: count,
		failed_commands_in_a_row: count,
		failing_test_runs_in_a_row: count,
		same_region_edits: count,
		turns_without_progress: count,
		progress_turns_in_a_row: count,
		prefix_tokens: count,
		files_touched: count,
		current_tier: int(1),
		max_tier: int(1),
	}),
	output: obj({
		tier: num(),
		effort: oneOf(["low", "medium", "high"]),
		confidence: num({ min: 0, max: 1 }),
		reasons: list(str),
	}),
});

/** The fields a decision record and a sub-task's decision share. */
const DECISION_CORE = {
	engine: ENGINE_SPEC,
	rule: oneOf(RULE_IDS),
	rules_fired: list(obj({ rule: oneOf(RULE_IDS), tier: int(1), detail: str })),
	from: obj({ model: str, tier: int(1) }),
	chosen: obj({ model: str, tier: int(1), effort: oneOf(["low", "medium", "high"]) }),
	switched: bool,
	floor: obj({ tier: int(1), globs: list(str) }),
	ceiling: obj({ limit_usd: usd, spent_usd: usd, projected_usd: usd, exceeded: bool }),
	latency_rule: obj({
		target_ms: int(1),
		recent_ms: list(num({ min: 0 })),
		median_ms: nullable(num({ min: 0 })),
		over_target: bool,
	}),
	estimate: obj({
		stay: CALL_ESTIMATE,
		proposed: nullable(
			obj({ stay: CALL_ESTIMATE, switch: CALL_ESTIMATE, delta_usd: num(), payback_calls: nullable(num({ min: 0 })) }),
		),
	}),
};

const SET_MODEL = oneOf(["not_needed", "ok", "refused", "not_found"]);

const DECISION_SCHEMA: Spec = obj({
	type: constant("decision"),
	schema_version: constant(TRACE_SCHEMA_VERSION),
	timestamp,
	task_id: str,
	call_index: count,
	...DECISION_CORE,
	next_prompt: obj({
		tokens: count,
		last_prompt_tokens: count,
		last_output_tokens: count,
		tool_result_chars: count,
		method: constant(NEXT_PROMPT_METHOD),
	}),
	applied: obj({
		set_model: SET_MODEL,
		model: str,
		effort: constant("not_applied"),
	}),
	call_state: oneOf(["finished", "no_response", "not_sent"]),
	reported_usage: nullable(REPORTED_USAGE),
	latency_ms: nullable(num({ min: 0 })),
});

const TASK_END_SCHEMA: Spec = obj({
	type: constant("task_end"),
	schema_version: constant(TRACE_SCHEMA_VERSION),
	timestamp,
	task_id: str,
	decisions: count,
	outcome: TASK_OUTCOME,
});

export class TraceSchemaError extends Error {
	readonly problems: readonly Problem[];
	constructor(problems: Problem[]) {
		super(`trace record refused (${problems.length} problem(s)):\n${problems.map((p) => `- ${p.message}`).join("\n")}`);
		this.name = "TraceSchemaError";
		this.problems = problems;
	}
}

const RAW_SCHEMAS: Readonly<Record<TraceRecord["type"], Spec>> = {
	decision: DECISION_SCHEMA,
	task_end: TASK_END_SCHEMA,
	plugin_loaded: obj({
		...header("plugin_loaded"),
		plugin_version: str,
		policy_version: int(1),
		policy_file: str,
		engine: str,
		pi_version: str,
		routing: oneOf(["on", "off"]),
		engines_config_file: str,
		switch_test: bool,
		pi_retry: obj({
			settings_file: str,
			found: bool,
			max_retries: nullable(count),
			base_delay_ms: nullable(count),
			provider_max_retries: nullable(count),
		}),
		cwd: str,
	}),
	load_error: obj({ ...header("load_error", nullable(str)), problems: list(str, 1) }),
	routing_off: obj({ ...header("routing_off"), reason: str }),
	usage: obj({ ...header("usage"), call_index: count, reported_usage: REPORTED_USAGE, latency_ms: nullable(num({ min: 0 })) }),
	provider_error: obj({
		...header("provider_error"),
		call_index: count,
		retry: count,
		http_status: nullable(int(100, 599)),
		message: str,
		model: nullable(str),
		latency_ms: nullable(num({ min: 0 })),
	}),
	pace: obj({
		...header("pace"),
		call_index: count,
		retry: count,
		model: str,
		rpm_limit: int(1),
		rpm_target: int(1),
		spacing_ms: num({ min: 0 }),
		wait_ms: num({ min: 0 }),
	}),
	compaction: obj({
		...header("compaction"),
		call_index: count,
		reason: oneOf(["manual", "threshold", "overflow"]),
		will_retry: bool,
		scope: str,
	}),
	handler_error: obj({ ...header("handler_error"), event: str, message: str }),
	quota: obj({
		...header("quota"),
		phase: oneOf(["start", "end"]),
		source: oneOf(["env", "missing", "unreadable"]),
		min_remaining: count,
		groups: list(obj({ group: str, limit: int(1), reported: nullable(count), start: count, requests: count, remaining: count })),
		problems: list(str),
	}),
	switch_test_end: obj({ ...header("switch_test_end"), call_index: count, model: str, calls_on_model: int(1) }),
	floor_unmet_abort: obj({
		...header("floor_unmet_abort"),
		call_index: count,
		model: str,
		floor_tier: int(1),
		floor_globs: list(str, 1),
		paths: list(str, 1),
		lock: str,
	}),
	subtask: obj({
		...header("subtask"),
		level: constant("subtask"),
		subtask_index: int(1),
		parent_call_index: nullable(count),
		demo: bool,
		spec: obj({ goal: str, relevant_files: list(str), known: str, to_return: str }),
		prompt_chars: count,
		decision: obj({ ...DECISION_CORE, scope: str, paths: list(str) }),
		child: obj({
			trace_dir: str,
			status: oneOf(["completed", "failed", "aborted", "not_started"]),
			exit_code: nullable(count),
			signal: nullable(str),
			stop_reason: nullable(str),
			error: nullable(str),
			output_chars: count,
			output_truncated: bool,
			wall_ms: num({ min: 0 }),
			pace_wait_ms: num({ min: 0 }),
		}),
		usage: obj({
			calls: count,
			failed_attempts: count,
			cost_usd: usd,
			pi_cost_usd: usd,
			unpriced_calls: count,
			models: list(
				obj({
					model: str,
					calls: count,
					failed_attempts: count,
					input_tokens: count,
					output_tokens: count,
					cache_read_tokens: count,
					cache_write_tokens: count,
					prompt_tokens: count,
					cost_usd: nullable(usd),
					pi_cost_usd: usd,
				}),
			),
		}),
		quota: obj({
			source: oneOf(["child_trace", "child_messages", "none"]),
			requests: list(obj({ group: str, requests: count })),
		}),
	}),
	route_off: obj({
		...header("route_off"),
		call_index: count,
		from_model: nullable(str),
		to_model: nullable(str),
		set_model: oneOf(["not_needed", "ok", "refused", "not_found", "refused_by_lock"]),
		warning: nullable(str),
	}),
};
const RECORD_TYPES = Object.keys(RAW_SCHEMAS);

/** Problems with one parsed raw trace line; empty if it fits the schema. */
export function traceProblems(record: unknown): Problem[] {
	const problems: Problem[] = [];
	const type = (record as { type?: unknown } | null)?.type;
	const spec = typeof type === "string" && Object.hasOwn(RAW_SCHEMAS, type) ? RAW_SCHEMAS[type as TraceRecord["type"]] : undefined;
	if (spec) checkSpec(spec, record, "", problems, "the record");
	else problems.push({ key: "type", message: `"type" must be one of ${RECORD_TYPES.map((t) => `"${t}"`).join(", ")}, got ${JSON.stringify(type)}` });
	return problems;
}

const FILLED_KEYS = obj({ task_outcome: nullable(TASK_OUTCOME), reward: nullable(num()) });

/** Problems with one parsed line of the filled copy: the raw schema plus task_outcome and reward. */
export function filledTraceProblems(record: unknown): Problem[] {
	if (record === null || typeof record !== "object" || Array.isArray(record)) return traceProblems(record);
	const { task_outcome, reward, ...raw } = record as Record<string, unknown>;
	const problems: Problem[] = [];
	checkSpec(FILLED_KEYS, { task_outcome, reward }, "", problems, "the record");
	return [...problems, ...traceProblems(raw)];
}

/** Serialise a record to one JSONL line, refusing it unless it fits the schema as it will be read back. */
export function toTraceLine(record: TraceRecord): string {
	const line = JSON.stringify(record);
	const problems = traceProblems(JSON.parse(line));
	if (problems.length > 0) throw new TraceSchemaError(problems);
	return line;
}

// ---------------------------------------------------------------------------------------------
// Writer
// ---------------------------------------------------------------------------------------------

export interface CallResult {
	/** null when the call produced no usable response. */
	usage: PiUsage | null;
	/** "provider/id" of the model that answered. */
	model: string | null;
	stopReason: string | null;
	latencyMs: number | null;
}

export interface TraceWriterOptions {
	file: string;
	taskId: string;
	/** Milliseconds since the epoch; Date.now by default. */
	now?: () => number;
}

/** What the plugin adds to a decision before the call: the prompt estimate and what it did in Pi. */
export interface DecisionExtras {
	next_prompt: NextPromptEstimate;
	applied: Applied;
}

type Fields<R extends { type: string }> = Omit<R, "type" | "schema_version" | "timestamp" | "task_id">;

const append = (file: string, record: TraceRecord): void => {
	appendFileSync(file, `${toTraceLine(record)}\n`, { encoding: "utf8", flag: "a" });
};

/** Append a load_error line. Used before a TraceWriter exists; taskId is null when it is unknown. */
export function appendLoadError(file: string, taskId: string | null, problems: string[], now: () => number = Date.now): LoadErrorRecord {
	const record: LoadErrorRecord = {
		type: "load_error",
		schema_version: TRACE_SCHEMA_VERSION,
		timestamp: new Date(now()).toISOString(),
		task_id: taskId,
		problems,
	};
	append(file, record);
	return record;
}

export const reportedUsageRecord = (usage: PiUsage, model: string | null, stopReason: string | null): ReportedUsageRecord => ({
	model: model ?? "unknown",
	stop_reason: stopReason ?? "unknown",
	input_tokens: usage.input,
	output_tokens: usage.output,
	cache_read_tokens: usage.cacheRead,
	cache_write_tokens: usage.cacheWrite,
	total_tokens: usage.totalTokens,
	prompt_tokens: promptTokens(usage),
	cost_usd: usage.cost.total,
});

export class TraceWriter {
	readonly file: string;
	readonly taskId: string;
	#now: () => number;
	#pending = new Map<number, DecisionRecord>();
	#started = new Set<number>();
	#seen = new Set<number>();
	#decisions = 0;
	#ended = false;

	constructor(options: TraceWriterOptions) {
		this.file = options.file;
		this.taskId = options.taskId;
		this.#now = options.now ?? Date.now;
	}

	get ended(): boolean {
		return this.#ended;
	}

	#open(): void {
		if (this.#ended) throw new Error(`trace for task "${this.taskId}" has ended`);
	}

	#header<T extends TraceRecord["type"]>(type: T) {
		return { type, schema_version: TRACE_SCHEMA_VERSION, timestamp: new Date(this.#now()).toISOString(), task_id: this.taskId } as const;
	}

	/** Append a one-off line (anything but decision, task_end and load_error). */
	#line<R extends Exclude<TraceRecord, DecisionRecord | TaskEndRecord | LoadErrorRecord>>(type: R["type"], fields: Fields<R>): R {
		this.#open();
		const record = { ...this.#header(type), ...fields } as unknown as R;
		append(this.file, record);
		return record;
	}

	pluginLoaded(fields: Fields<PluginLoadedRecord>): PluginLoadedRecord {
		return this.#line<PluginLoadedRecord>("plugin_loaded", fields);
	}
	routingOff(fields: Fields<RoutingOffRecord>): RoutingOffRecord {
		return this.#line<RoutingOffRecord>("routing_off", fields);
	}
	usage(fields: Fields<UsageRecord>): UsageRecord {
		return this.#line<UsageRecord>("usage", fields);
	}
	providerError(fields: Fields<ProviderErrorRecord>): ProviderErrorRecord {
		return this.#line<ProviderErrorRecord>("provider_error", fields);
	}
	pace(fields: Fields<PaceRecord>): PaceRecord {
		return this.#line<PaceRecord>("pace", fields);
	}
	compaction(fields: Fields<CompactionRecord>): CompactionRecord {
		return this.#line<CompactionRecord>("compaction", fields);
	}
	switchTestEnd(fields: Fields<SwitchTestEndRecord>): SwitchTestEndRecord {
		return this.#line<SwitchTestEndRecord>("switch_test_end", fields);
	}
	floorUnmetAbort(fields: Fields<FloorUnmetAbortRecord>): FloorUnmetAbortRecord {
		return this.#line<FloorUnmetAbortRecord>("floor_unmet_abort", fields);
	}
	quota(fields: Fields<QuotaRecord>): QuotaRecord {
		return this.#line<QuotaRecord>("quota", fields);
	}
	handlerError(fields: Fields<HandlerErrorRecord>): HandlerErrorRecord {
		return this.#line<HandlerErrorRecord>("handler_error", fields);
	}
	subtask(fields: Fields<SubtaskRecord>): SubtaskRecord {
		return this.#line<SubtaskRecord>("subtask", fields);
	}
	routeOff(fields: Fields<RouteOffRecord>): RouteOffRecord {
		return this.#line<RouteOffRecord>("route_off", fields);
	}

	/** Hold a decision until its call finishes. */
	decision(callIndex: number, decision: Decision, extras: DecisionExtras): DecisionRecord {
		this.#open();
		if (this.#seen.has(callIndex)) throw new Error(`call ${callIndex} already has a decision`);
		const record: DecisionRecord = {
			...this.#header("decision"),
			call_index: callIndex,
			engine: decision.engine,
			rule: decision.rule,
			rules_fired: decision.rules_fired,
			from: decision.from,
			chosen: decision.to,
			switched: decision.switched,
			floor: decision.floor,
			ceiling: decision.ceiling,
			latency_rule: decision.latency,
			estimate: decision.estimate,
			next_prompt: extras.next_prompt,
			applied: extras.applied,
			call_state: "not_sent",
			reported_usage: null,
			latency_ms: null,
		};
		toTraceLine(record); // refuse a bad decision now, not when the call finishes
		this.#seen.add(callIndex);
		this.#pending.set(callIndex, record);
		return record;
	}

	hasPending(callIndex: number): boolean {
		return this.#pending.has(callIndex);
	}

	/** The call's request went out (its first attempt started). */
	callStarted(callIndex: number): void {
		if (this.#pending.has(callIndex)) this.#started.add(callIndex);
	}

	/** Fill in what the provider reported and append the decision's line. */
	callFinished(callIndex: number, result: CallResult): DecisionRecord {
		this.#open();
		const record = this.#pending.get(callIndex);
		if (!record) throw new Error(`call ${callIndex} has no pending decision`);
		record.call_state = "finished";
		record.reported_usage = result.usage ? reportedUsageRecord(result.usage, result.model, result.stopReason) : null;
		record.latency_ms = result.latencyMs;
		append(this.file, record);
		this.#pending.delete(callIndex);
		this.#decisions++;
		return record;
	}

	/** Append decisions whose call never finished, then the task_end line. */
	endTask(outcome: TaskOutcome): TaskEndRecord {
		this.#open();
		for (const [callIndex, record] of [...this.#pending].sort((a, b) => a[0] - b[0])) {
			record.call_state = this.#started.has(callIndex) ? "no_response" : "not_sent";
			append(this.file, record);
			this.#pending.delete(callIndex);
			this.#decisions++;
		}
		const end: TaskEndRecord = { ...this.#header("task_end"), decisions: this.#decisions, outcome };
		append(this.file, end);
		this.#ended = true;
		return end;
	}
}

/** Parse raw JSONL, refusing any line that does not fit the schema (line numbers in the message). */
export function parseRawTrace(jsonl: string): TraceRecord[] {
	const problems: Problem[] = [];
	const records: TraceRecord[] = [];
	jsonl.split("\n").forEach((line, index) => {
		if (line.trim() === "") return;
		let record: unknown;
		try {
			record = JSON.parse(line);
		} catch (error) {
			problems.push({ key: `line ${index + 1}`, message: `line ${index + 1}: not JSON (${(error as Error).message})` });
			return;
		}
		const found = traceProblems(record);
		problems.push(...found.map((p) => ({ ...p, message: `line ${index + 1}: ${p.message}` })));
		if (found.length === 0) records.push(record as TraceRecord);
	});
	if (problems.length > 0) throw new TraceSchemaError(problems);
	return records;
}

/**
 * The filled copy of a raw trace: every line, in order, with "task_outcome" (from the task_end line of
 * the same task, or null) and "reward" added. A pure function: the raw text is not changed.
 */
export function fillTrace(rawJsonl: string, reward: number | null): string {
	const records = parseRawTrace(rawJsonl);
	const outcomes = new Map<string, TaskOutcome>();
	for (const record of records) if (record.type === "task_end") outcomes.set(record.task_id, record.outcome);
	const lines = records.map((record) => {
		const outcome = record.task_id === null ? undefined : outcomes.get(record.task_id);
		const filled: FilledRecord = { ...record, task_outcome: outcome ?? null, reward };
		const line = JSON.stringify(filled);
		const problems = filledTraceProblems(JSON.parse(line));
		if (problems.length > 0) throw new TraceSchemaError(problems);
		return line;
	});
	return lines.length === 0 ? "" : `${lines.join("\n")}\n`;
}
