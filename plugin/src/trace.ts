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
	reported_usage: ReportedUsageRecord | null;
	latency_ms: number | null;
}

export interface TaskEndRecord {
	type: "task_end";
	schema_version: typeof TRACE_SCHEMA_VERSION;
	timestamp: string;
	task_id: string;
	decisions: number;
	outcome: TaskOutcome;
}

export type TraceRecord = DecisionRecord | TaskEndRecord;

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

const DECISION_SCHEMA: Spec = obj({
	type: constant("decision"),
	schema_version: constant(TRACE_SCHEMA_VERSION),
	timestamp,
	task_id: str,
	call_index: count,
	engine: obj({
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
	}),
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
	reported_usage: nullable(
		obj({
			model: str,
			stop_reason: str,
			input_tokens: count,
			output_tokens: count,
			cache_read_tokens: count,
			cache_write_tokens: count,
			total_tokens: count,
			prompt_tokens: count,
			cost_usd: usd,
		}),
	),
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
	latencyMs: number;
}

export interface TraceWriterOptions {
	file: string;
	taskId: string;
	/** Milliseconds since the epoch; Date.now by default. */
	now?: () => number;
}

export class TraceWriter {
	readonly file: string;
	readonly taskId: string;
	#now: () => number;
	#pending = new Map<number, DecisionRecord>();
	#seen = new Set<number>();
	#decisions = 0;
	#ended = false;

	constructor(options: TraceWriterOptions) {
		this.file = options.file;
		this.taskId = options.taskId;
		this.#now = options.now ?? Date.now;
	}

	#append(record: TraceRecord): void {
		appendFileSync(this.file, `${toTraceLine(record)}\n`, { encoding: "utf8", flag: "a" });
	}

	#open(): void {
		if (this.#ended) throw new Error(`trace for task "${this.taskId}" has ended`);
	}

	/** Hold a decision until its call finishes. */
	decision(callIndex: number, decision: Decision): DecisionRecord {
		this.#open();
		if (this.#seen.has(callIndex)) throw new Error(`call ${callIndex} already has a decision`);
		const record: DecisionRecord = {
			type: "decision",
			schema_version: TRACE_SCHEMA_VERSION,
			timestamp: new Date(this.#now()).toISOString(),
			task_id: this.taskId,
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
			reported_usage: null,
			latency_ms: null,
		};
		toTraceLine(record); // refuse a bad decision now, not when the call finishes
		this.#seen.add(callIndex);
		this.#pending.set(callIndex, record);
		return record;
	}

	/** Fill in what the provider reported and append the decision's line. */
	callFinished(callIndex: number, result: CallResult): DecisionRecord {
		this.#open();
		const record = this.#pending.get(callIndex);
		if (!record) throw new Error(`call ${callIndex} has no pending decision`);
		const u = result.usage;
		record.reported_usage = u
			? {
					model: result.model ?? "unknown",
					stop_reason: result.stopReason ?? "unknown",
					input_tokens: u.input,
					output_tokens: u.output,
					cache_read_tokens: u.cacheRead,
					cache_write_tokens: u.cacheWrite,
					total_tokens: u.totalTokens,
					prompt_tokens: promptTokens(u),
					cost_usd: u.cost.total,
				}
			: null;
		record.latency_ms = result.latencyMs;
		this.#append(record);
		this.#pending.delete(callIndex);
		this.#decisions++;
		return record;
	}

	/** Append decisions whose call never finished, then the task_end line. */
	endTask(outcome: TaskOutcome): TaskEndRecord {
		this.#open();
		for (const [callIndex, record] of [...this.#pending].sort((a, b) => a[0] - b[0])) {
			this.#append(record);
			this.#pending.delete(callIndex);
			this.#decisions++;
		}
		const end: TaskEndRecord = {
			type: "task_end",
			schema_version: TRACE_SCHEMA_VERSION,
			timestamp: new Date(this.#now()).toISOString(),
			task_id: this.taskId,
			decisions: this.#decisions,
			outcome,
		};
		this.#append(end);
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
		const filled: FilledRecord = { ...record, task_outcome: outcomes.get(record.task_id) ?? null, reward };
		const line = JSON.stringify(filled);
		const problems = filledTraceProblems(JSON.parse(line));
		if (problems.length > 0) throw new TraceSchemaError(problems);
		return line;
	});
	return lines.length === 0 ? "" : `${lines.join("\n")}\n`;
}
