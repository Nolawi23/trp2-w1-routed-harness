/**
 * The router inside Pi: reads its settings from the environment, watches each call, and decides the
 * model for the next call. index.ts hands it Pi's API; tests hand it a fake one.
 *
 * Environment (set with Harbor's --ae; all four required):
 *   ROUTER_POLICY     policy YAML file
 *   ROUTER_ENGINE     rules | score
 *   ROUTER_TRACE_DIR  where trace.jsonl, receipt.json, receipt.txt and route.txt go; inside a Harbor
 *                     trial use a folder under /logs/agent so it is downloaded with the trial
 *   ROUTER_TASK_ID    task id written on every line
 *   ROUTER_OFF        optional: "1" records usage only and never changes the model
 *   ROUTER_ENGINE_CONFIG  optional, smoke runs only: another engines config (engines.switchtest.yaml);
 *                         its switch_test may end the session with ctx.abort() (switch_test_end line)
 *   ROUTER_QUOTA_REMAINING  requests left today per policy daily_quota group, a JSON object such as
 *                         {"openrouter_free":37} (scripts/run-config.sh). Missing or unreadable: every
 *                         group starts at 0, so quota_guard refuses every step down into it (fail closed);
 *                         the quota line records why, and with routing on stderr says so (quota.ts)
 *
 * plugin_loaded also records Pi's retry settings as Pi will read them: <agent dir>/settings.json, where
 * the agent dir is PI_CODING_AGENT_DIR or ~/.pi/agent (dist/config.js:492, 517-530;
 * dist/core/settings-manager.js:123, 707-752). null means "not set": Pi's default applies
 * (retry.maxRetries 3, baseDelayMs 2000, provider.maxRetries 0: dist/core/settings-defaults.js:17-25).
 *
 * Loading: ROUTER_TRACE_DIR missing -> error to stderr and throw. Anything else missing or invalid -> a
 * load_error line, then throw. Pi 1.8.0 turns a throw during load into a "Failed to load extension"
 * error and, outside interactive mode, exits with status 1 before the prompt runs (dist/main.js:721-728,
 * 801, 834-842). A throw inside a handler is different: Pi reports it on stderr and carries on
 * (dist/core/extensions/runner.js:828-853, dist/modes/print-mode.js:98-100), so the router also writes a
 * handler_error line before re-throwing.
 *
 * Per call:
 *   turn_start               make the call's decision if there is none yet (the first call); fallback
 *                            start time for the attempt
 *   before_provider_request  pacing: waits for this model's next slot under its rpm limit (pacer.ts),
 *                            also when routing is off, and writes a pace line for each wait; then
 *                            takes the attempt's start time, after the wait, and counts one request
 *                            against the model's daily quota group (observe only: returns nothing)
 *   after_provider_response  remembers an HTTP error status for the attempt; every response after the
 *                            attempt's first is a provider-level retry, one more request (quota.ts)
 *   message_end (assistant)  error -> provider_error line, Pi retries the same call;
 *                            otherwise usage, latency and stop reason into the cache tracker, the
 *                            latency log, the ledger and the trace
 *   tool_result              run signals; tool-result text for the next prompt estimate
 *   turn_end                 close the turn's signals; decide for the next call and apply it
 *   session_compact          reset the session's cache scope; compaction line
 *   session_shutdown         quota line (phase end), task_end line; receipt.json, receipt.txt, route.txt
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { decide } from "./decide.ts";
import { globMatches } from "./glob.ts";
import { loadEnginesConfigFile } from "./engines/config.ts";
import { createEngine, ENGINES, type EnginesConfig } from "./engines/index.ts";
import type { Engine } from "./engines/types.ts";
import { CacheTracker, promptTokens } from "./estimator.ts";
import { LatencyLog } from "./latency.ts";
import { Pacer } from "./pacer.ts";
import type { AssistantMessageLike, MessageLike, PiApiLike, PiContextLike, PiEventName, PiEvents } from "./pi-types.ts";
import { findModel, loadPolicyFile, type ModelRef, modelKey, type Policy, type YamlParser } from "./policy.ts";
import { parseQuotaRemaining, QUOTA_ENV, QuotaLedger } from "./quota.ts";
import { buildReceipt, Ledger, receiptText, routeText } from "./receipt.ts";
import { promptChars, SignalTracker } from "./signals.ts";
import {
	type Applied,
	appendLoadError,
	type DecisionRecord,
	NEXT_PROMPT_METHOD,
	type NextPromptEstimate,
	type PiRetrySettings,
	reportedUsageRecord,
	type TaskOutcome,
	TraceWriter,
} from "./trace.ts";

export const PLUGIN_VERSION = "0.5.0";
export const TRACE_FILE = "trace.jsonl";
export const RECEIPT_JSON = "receipt.json";
export const RECEIPT_TXT = "receipt.txt";
export const ROUTE_TXT = "route.txt";
/** Cache scope of the main session (sub-tasks will get their own). */
export const SESSION_SCOPE = "session";

export interface RouterDeps {
	env: Readonly<Record<string, string | undefined>>;
	parseYaml: YamlParser;
	piVersion: string;
	enginesConfigFile: string;
	now?: () => number;
	stderr?: (text: string) => void;
	/** Wait this many ms (pacing); setTimeout by default. */
	sleep?: (ms: number) => Promise<void>;
	/** Pi's working directory (process.cwd() by default: the extension runs in Pi's process). */
	cwd?: () => string;
}

export interface Router {
	readonly writer: TraceWriter;
	readonly traceDir: string;
	readonly routing: "on" | "off";
	/** The latest decisions in plain words (route.txt; /route will show the same). */
	routeText(): string;
}

interface Settings {
	traceDir: string;
	taskId: string;
	policyFile: string;
	policy: Policy;
	engineName: string;
	engine: Engine;
	enginesConfigFile: string;
	switchTest: boolean;
	/** Switch test only: end the session after this many calls on the switched-to model. */
	switchTestEndAfter: number | null;
	off: boolean;
}

/** Pi's retry settings from <agent dir>/settings.json, as Pi reads them (see the header). */
export function readPiRetrySettings(env: Readonly<Record<string, string | undefined>>): PiRetrySettings {
	const agentDir = env.PI_CODING_AGENT_DIR?.trim() || join(homedir(), ".pi", "agent");
	const file = join(agentDir, "settings.json");
	const none: PiRetrySettings = { settings_file: file, found: false, max_retries: null, base_delay_ms: null, provider_max_retries: null };
	if (!existsSync(file)) return none;
	let retry: Record<string, unknown> = {};
	try {
		const parsed = JSON.parse(readFileSync(file, "utf8")) as { retry?: unknown };
		if (parsed && typeof parsed.retry === "object" && parsed.retry !== null) retry = parsed.retry as Record<string, unknown>;
	} catch {
		return { ...none, found: true };
	}
	const int = (value: unknown) => (typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null);
	const provider = typeof retry.provider === "object" && retry.provider !== null ? (retry.provider as Record<string, unknown>) : {};
	return {
		settings_file: file,
		found: true,
		max_retries: int(retry.maxRetries),
		base_delay_ms: int(retry.baseDelayMs),
		provider_max_retries: int(provider.maxRetries),
	};
}

const isAssistant = (message: MessageLike | undefined): message is AssistantMessageLike => message?.role === "assistant";

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Read and check the environment. Throws after writing a load_error line (or, without a trace dir, after stderr). */
function loadSettings(deps: RouterDeps, stderr: (text: string) => void, now: () => number): Settings {
	const env = deps.env;
	const traceDir = env.ROUTER_TRACE_DIR?.trim();
	if (!traceDir) {
		const message = "router: ROUTER_TRACE_DIR is not set; refusing to load (nowhere to write the trace)";
		stderr(message);
		throw new Error(message);
	}
	try {
		mkdirSync(traceDir, { recursive: true });
	} catch (error) {
		const message = `router: cannot create ROUTER_TRACE_DIR "${traceDir}": ${errorText(error)}`;
		stderr(message);
		throw new Error(message);
	}

	const problems: string[] = [];
	const taskId = env.ROUTER_TASK_ID?.trim() || null;
	if (!taskId) problems.push("ROUTER_TASK_ID is not set");

	const engineName = env.ROUTER_ENGINE?.trim() ?? "";
	const engineNames = Object.keys(ENGINES);
	if (!engineName) problems.push(`ROUTER_ENGINE is not set (one of ${engineNames.join(", ")})`);
	else if (!Object.hasOwn(ENGINES, engineName)) problems.push(`ROUTER_ENGINE must be one of ${engineNames.join(", ")}, got "${engineName}"`);

	const off = env.ROUTER_OFF?.trim() ?? "";
	if (!["", "0", "1"].includes(off)) problems.push(`ROUTER_OFF must be "1", "0" or unset, got "${off}"`);

	const policyFile = env.ROUTER_POLICY?.trim() ?? "";
	let policy: Policy | undefined;
	if (!policyFile) problems.push("ROUTER_POLICY is not set");
	else {
		try {
			policy = loadPolicyFile(policyFile, deps.parseYaml);
		} catch (error) {
			problems.push(`ROUTER_POLICY "${policyFile}": ${errorText(error)}`);
		}
	}

	const enginesConfigFile = env.ROUTER_ENGINE_CONFIG?.trim() || deps.enginesConfigFile;
	let enginesConfig: EnginesConfig | undefined;
	try {
		enginesConfig = loadEnginesConfigFile(enginesConfigFile, deps.parseYaml);
	} catch (error) {
		problems.push(`engines config "${enginesConfigFile}": ${errorText(error)}`);
	}

	let engine: Engine | undefined;
	if (problems.length === 0 && enginesConfig) {
		try {
			engine = createEngine(engineName, enginesConfig);
		} catch (error) {
			problems.push(`engine "${engineName}": ${errorText(error)}`);
		}
	}

	if (problems.length > 0 || !taskId || !policy || !engine) {
		const file = join(traceDir, TRACE_FILE);
		appendLoadError(file, taskId, problems, now);
		const message = `router: refused to load (${problems.length} problem(s), see ${file}):\n${problems.map((p) => `- ${p}`).join("\n")}`;
		stderr(message);
		throw new Error(message);
	}
	return {
		traceDir,
		taskId,
		policyFile,
		policy,
		engineName,
		engine,
		enginesConfigFile,
		switchTest: (enginesConfig?.switch_test ?? null) !== null,
		switchTestEndAfter: enginesConfig?.switch_test?.end_after_calls ?? null,
		off: off === "1",
	};
}

/** Start the router: check the settings, write plugin_loaded, register the handlers. Throws on a load error. */
export function startRouter(pi: PiApiLike, deps: RouterDeps): Router {
	const now = deps.now ?? Date.now;
	const stderr = deps.stderr ?? ((text: string) => process.stderr.write(`${text}\n`));
	const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
	const settings = loadSettings(deps, stderr, now);
	const { policy, engine, taskId, traceDir } = settings;
	const routing = settings.off ? "off" : "on";

	const writer = new TraceWriter({ file: join(traceDir, TRACE_FILE), taskId, now });
	writer.pluginLoaded({
		plugin_version: PLUGIN_VERSION,
		policy_version: policy.version,
		policy_file: settings.policyFile,
		engine: settings.engineName,
		pi_version: deps.piVersion,
		routing,
		engines_config_file: settings.enginesConfigFile,
		switch_test: settings.switchTest,
		pi_retry: readPiRetrySettings(deps.env),
		cwd: (deps.cwd ?? process.cwd)(),
	});
	if (settings.off) writer.routingOff({ reason: "ROUTER_OFF=1: usage is recorded, the model is never changed" });

	const quota = new QuotaLedger(policy, parseQuotaRemaining(deps.env[QUOTA_ENV], policy));
	const writeQuota = (phase: "start" | "end"): void => {
		const remaining = quota.remaining();
		writer.quota({
			phase,
			source: quota.start.source,
			min_remaining: policy.quota_guard_min_remaining,
			groups: [...quota.start.groups].map(([group, g]) => ({
				group,
				limit: g.limit,
				reported: g.reported,
				start: g.start,
				requests: quota.used(group),
				remaining: remaining[group],
			})),
			problems: quota.start.problems,
		});
	};
	writeQuota("start");
	if (!settings.off && quota.start.problems.length > 0) {
		stderr(`router: ${QUOTA_ENV}: ${quota.start.problems.join("; ")}`);
	}
	/** The model of the attempt in flight and the HTTP responses seen for it (provider-level retries). */
	let attemptModel: ModelRef | null = null;
	let attemptResponses = 0;

	const cache = new CacheTracker();
	const latency = new LatencyLog();
	const ledger = new Ledger(policy);
	const pacer = new Pacer();
	const unpaced = new Set<string>();
	const decisions: DecisionRecord[] = [];
	let signals: SignalTracker | undefined;
	const signalsFor = (ctx: PiContextLike) => (signals ??= new SignalTracker(ctx.cwd));

	let callIndex = 0;
	let retry = 0;
	let attemptStart: number | null = null;
	let httpStatus: number | null = null;
	let lastPrompt = 0;
	let lastOutput = 0;
	let toolChars = 0;
	let lastStop: string | null = null;
	let switches = 0;
	let turnsSinceSwitch = Number.MAX_SAFE_INTEGER;
	/** The plugin ended the session itself (switch_test_end or floor_unmet_abort). */
	let endedByPlugin = false;
	const endSession = (ctx: PiContextLike): void => {
		endedByPlugin = true;
		ctx.abort();
	};
	/** Models ("provider/id") whose tool calls are in the session, in first-call order (decide.ts 5b). */
	const toolCallModels: string[] = [];

	const nextPrompt = (): NextPromptEstimate => ({
		tokens: lastPrompt + lastOutput + Math.ceil(toolChars / 4),
		last_prompt_tokens: lastPrompt,
		last_output_tokens: lastOutput,
		tool_result_chars: toolChars,
		method: NEXT_PROMPT_METHOD,
	});

	/** Decide the model for call `callIndex` and apply it with pi.setModel. Once per call. */
	async function decideNext(ctx: PiContextLike): Promise<void> {
		if (settings.off || writer.hasPending(callIndex)) return;
		const current = ctx.model;
		if (!current) throw new Error("Pi has no current model to route from");
		const estimate = nextPrompt();
		const decision = decide({
			policy,
			engine,
			signals: signalsFor(ctx).snapshot(estimate.tokens),
			current: { provider: current.provider, id: current.id },
			paths_touched: signalsFor(ctx).pathsTouched,
			spent_usd: ledger.spentUsd(),
			turns_since_last_switch: turnsSinceSwitch,
			recent_latencies_ms: latency.recent(modelKey(current)),
			expected_output_tokens: lastOutput,
			cache,
			scope: SESSION_SCOPE,
			now_ms: now(),
			tool_call_models: toolCallModels,
			quota_remaining: quota.remaining(),
		});
		let applied: Applied = { set_model: "not_needed", model: modelKey(current), effort: "not_applied" };
		if (decision.to.tier < decision.floor.tier) {
			// Only gemini_signature_lock leaves a decision below its floor (decide.ts 5b). Fail closed: record
			// the decision and why, and end the session before the call, so no work runs below the floor.
			const lock = decision.rules_fired.find((f) => f.rule === "gemini_signature_lock");
			const paths = signalsFor(ctx).pathsTouched.filter((p) => decision.floor.globs.some((g) => globMatches(g, p)));
			decisions.push(writer.decision(callIndex, decision, { next_prompt: estimate, applied }));
			writer.floorUnmetAbort({
				call_index: callIndex,
				model: modelKey(current),
				floor_tier: decision.floor.tier,
				floor_globs: decision.floor.globs,
				paths,
				lock: lock?.detail ?? `rule ${decision.rule} left the decision below the floor`,
			});
			stderr(`router: call ${callIndex}: floor tier ${decision.floor.tier} (${decision.floor.globs.join(", ")}) can't be met; ending the session`);
			endSession(ctx);
			return;
		}
		if (decision.switched) {
			const slash = decision.to.model.indexOf("/");
			const target = ctx.modelRegistry.find(decision.to.model.slice(0, slash), decision.to.model.slice(slash + 1));
			if (!target) {
				applied = { ...applied, set_model: "not_found" };
				stderr(`router: call ${callIndex}: Pi's model registry has no "${decision.to.model}"; staying on ${modelKey(current)}`);
			} else if (await pi.setModel(target)) {
				applied = { ...applied, set_model: "ok", model: decision.to.model };
			} else {
				applied = { ...applied, set_model: "refused" };
				stderr(`router: call ${callIndex}: pi.setModel("${decision.to.model}") returned false (no auth?); staying on ${modelKey(current)}`);
			}
		}
		if (applied.set_model === "ok") {
			switches++;
			turnsSinceSwitch = 0; // counts the turns that end on the new model (turn_end below)
		}
		decisions.push(writer.decision(callIndex, decision, { next_prompt: estimate, applied }));
	}

	/** Wait for the current model's next request slot; one pace line per wait. */
	async function pace(ctx: PiContextLike): Promise<void> {
		const current = ctx.model;
		if (!current) return;
		const key = modelKey(current);
		const model = findModel(policy, current);
		if (!model) {
			if (!unpaced.has(key)) stderr(`router: "${key}" is not in the policy, so its requests are not paced`);
			unpaced.add(key);
			return;
		}
		const slot = pacer.reserve(key, model.rpm, now());
		if (slot.wait_ms <= 0) return;
		await sleep(slot.wait_ms);
		writer.pace({
			call_index: callIndex,
			retry,
			model: key,
			rpm_limit: model.rpm,
			rpm_target: slot.rpm_target,
			spacing_ms: slot.spacing_ms,
			wait_ms: slot.wait_ms,
		});
	}

	const startAttempt = () => {
		attemptStart = now();
		writer.callStarted(callIndex);
	};

	function onAssistantEnd(message: AssistantMessageLike): void {
		const latencyMs = attemptStart === null ? null : Math.max(0, now() - attemptStart);
		const model = `${message.provider}/${message.model}`;
		// Counted even for a failed attempt: whatever Pi keeps in the session can lock a later step up.
		if (message.content?.some((block) => block.type === "toolCall") && !toolCallModels.includes(model)) {
			toolCallModels.push(model);
		}
		attemptStart = null;
		lastStop = message.stopReason;
		if (message.stopReason === "error") {
			writer.providerError({
				call_index: callIndex,
				retry,
				http_status: httpStatus,
				message: message.errorMessage ?? "error (no message)",
				model,
				latency_ms: latencyMs,
			});
			ledger.failedAttempts++;
			retry++;
			httpStatus = null;
			return;
		}
		const usage = message.usage;
		ledger.record({ call_index: callIndex, model, usage, pi_cost_usd: usage.cost.total });
		const slash = model.indexOf("/");
		const policyModel = findModel(policy, { provider: model.slice(0, slash), id: model.slice(slash + 1) });
		if (policyModel) cache.recordUsage(SESSION_SCOPE, policyModel, now(), usage);
		if (latencyMs !== null) latency.record(model, latencyMs);
		if (writer.hasPending(callIndex)) {
			writer.callFinished(callIndex, { usage, model, stopReason: message.stopReason, latencyMs });
		} else {
			writer.usage({ call_index: callIndex, reported_usage: reportedUsageRecord(usage, model, message.stopReason), latency_ms: latencyMs });
		}
		lastPrompt = promptTokens(usage);
		lastOutput = usage.output;
		toolChars = 0;
		callIndex++;
		retry = 0;
		httpStatus = null;
	}

	function finish(): void {
		if (writer.ended) return;
		writeQuota("end");
		const status: TaskOutcome["pi_status"] =
			lastStop === "error" ? "error" : lastStop === "aborted" || endedByPlugin ? "aborted" : "completed";
		writer.endTask({ pi_status: status, calls: ledger.calls.length, total_cost_usd: ledger.spentUsd() });
		const receipt = buildReceipt(policy, ledger, { task_id: taskId, engine: settings.engineName, routing, switches });
		writeFileSync(join(traceDir, RECEIPT_JSON), `${JSON.stringify(receipt, null, 2)}\n`);
		writeFileSync(join(traceDir, RECEIPT_TXT), receiptText(receipt));
		writeFileSync(join(traceDir, ROUTE_TXT), routeText(taskId, routing, decisions));
	}

	/** Register a handler that never returns a value to Pi, and records its own failure before re-throwing. */
	function on<E extends PiEventName>(name: E, handler: (event: PiEvents[E], ctx: PiContextLike) => void | Promise<void>): void {
		pi.on(name, async (event, ctx) => {
			try {
				await handler(event, ctx);
			} catch (error) {
				const message = errorText(error);
				stderr(`router: ${name} handler failed: ${message}`);
				try {
					if (!writer.ended) writer.handlerError({ event: name, message });
				} catch {
					// the trace itself failed; stderr has the error
				}
				throw error;
			}
			return undefined;
		});
	}

	on("turn_start", async (_event, ctx) => {
		startAttempt(); // fallback; before_provider_request moves it closer to the request
		await decideNext(ctx);
	});
	on("before_provider_request", async (_event, ctx) => {
		await pace(ctx);
		startAttempt(); // after the wait: latency is the provider's, not the pacer's
		attemptModel = ctx.model ? { provider: ctx.model.provider, id: ctx.model.id } : null;
		attemptResponses = 0;
		if (attemptModel) quota.count(attemptModel); // failed attempts count too (OpenRouter counts them)
	});
	on("after_provider_response", (event) => {
		if (event.status >= 400) httpStatus = event.status;
		attemptResponses++;
		// A second response in one attempt is a provider-level retry: another HTTP request (quota.ts).
		if (attemptResponses > 1 && attemptModel) quota.count(attemptModel);
	});
	on("message_end", (event) => {
		if (isAssistant(event.message)) onAssistantEnd(event.message);
	});
	on("tool_result", (event, ctx) => {
		signalsFor(ctx).onToolResult(event);
		toolChars += promptChars(event);
	});
	on("turn_end", async (event, ctx) => {
		// A failed attempt: Pi's auto-retry repeats the same call, which keeps its decision.
		if (isAssistant(event.message) && event.message.stopReason === "error") return;
		signalsFor(ctx).endTurn();
		if (turnsSinceSwitch < Number.MAX_SAFE_INTEGER) turnsSinceSwitch++;
		const endAfter = settings.switchTestEndAfter;
		if (endAfter !== null && switches > 0 && turnsSinceSwitch >= endAfter && ctx.model) {
			// Switch test only: enough calls on the new model; stop before the next call (fewer free requests).
			writer.switchTestEnd({ call_index: callIndex, model: modelKey(ctx.model), calls_on_model: turnsSinceSwitch });
			endSession(ctx);
			return;
		}
		await decideNext(ctx);
	});
	on("session_compact", (event) => {
		cache.resetSession(SESSION_SCOPE);
		writer.compaction({ call_index: callIndex, reason: event.reason, will_retry: event.willRetry, scope: SESSION_SCOPE });
	});
	on("session_shutdown", () => {
		finish();
	});

	return {
		writer,
		traceDir,
		routing,
		routeText: () => routeText(taskId, routing, decisions),
	};
}
