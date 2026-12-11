/**
 * What the task cost, written at session_shutdown: receipt.json, a short receipt.txt, and route.txt (the
 * latest decisions in plain words, the same text /route will show).
 *
 * Costs are at the policy's prices, from the tokens Pi reported per call:
 *   input x input + cacheRead x cached_input + cacheWrite x cache_write + output x output (per million).
 * Pi's `input` excludes cached and cache-written tokens, so the four never overlap.
 *
 * "Pinned to configuration A" is an estimate: the same reported tokens of every call, priced at the
 * policy's highest-tier model. A real pinned run would make different calls (count, sizes, cache hits).
 */
import { findModel, maxTier, modelKey, modelsInTier, type Policy, type PolicyModel } from "./policy.ts";
import type { DecisionRecord } from "./trace.ts";

export const RECEIPT_SCHEMA_VERSION = 1;
/** How many of the latest decisions route.txt shows. */
export const ROUTE_LINES = 10;

export interface TokenUsage {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
}

export interface LedgerCall {
	call_index: number;
	/** "provider/id" of the model that answered. */
	model: string;
	usage: TokenUsage;
	/** Pi's own cost figure (its model catalogue's prices). */
	pi_cost_usd: number;
}

/** Cost of `usage` at `model`'s policy prices. */
export function costAt(model: PolicyModel, usage: TokenUsage): number {
	const p = model.price_per_mtok_usd;
	return (usage.input * p.input + usage.cacheRead * p.cached_input + usage.cacheWrite * p.cache_write + usage.output * p.output) / 1_000_000;
}

const splitKey = (key: string): { provider: string; id: string } => {
	const slash = key.indexOf("/");
	return slash < 0 ? { provider: "", id: key } : { provider: key.slice(0, slash), id: key.slice(slash + 1) };
};

/** The model a pinned configuration A would use: the first-listed model of the policy's highest tier. */
export const pinnedModel = (policy: Policy): PolicyModel => modelsInTier(policy, maxTier(policy))[0];

export class Ledger {
	readonly calls: LedgerCall[] = [];
	failedAttempts = 0;
	#policy: Policy;

	constructor(policy: Policy) {
		this.#policy = policy;
	}

	/** Cost of a call at policy prices; null if the policy does not list the model. */
	callCost(model: string, usage: TokenUsage): number | null {
		const found = findModel(this.#policy, splitKey(model));
		return found ? costAt(found, usage) : null;
	}

	record(call: LedgerCall): void {
		this.calls.push(call);
	}

	/** Spend so far at policy prices (calls on models outside the policy count at Pi's figure). */
	spentUsd(): number {
		return this.calls.reduce((sum, call) => sum + (this.callCost(call.model, call.usage) ?? call.pi_cost_usd), 0);
	}
}

export interface ModelMixEntry {
	model: string;
	tier: number | null;
	calls: number;
	share: number;
	prompt_tokens: number;
	cache_read_tokens: number;
	output_tokens: number;
	/** null when the policy does not list the model. */
	cost_usd: number | null;
}

export interface Receipt {
	schema_version: typeof RECEIPT_SCHEMA_VERSION;
	task_id: string;
	engine: string;
	routing: "on" | "off";
	policy_version: number;
	calls: number;
	failed_attempts: number;
	switches: number;
	model_mix: ModelMixEntry[];
	cost_usd: {
		at_policy_prices: number;
		/** Calls on a model the policy does not list are left out of at_policy_prices. */
		unpriced_calls: number;
		reported_by_pi: number;
	};
	cache: {
		cache_read_tokens: number;
		prompt_tokens: number;
		/** cache_read_tokens / prompt_tokens; null with no prompt tokens. */
		hit_rate: number | null;
	};
	pinned_a: {
		label: "estimate";
		model: string;
		cost_usd: number;
		method: string;
		/** pinned_a.cost_usd - cost_usd.at_policy_prices */
		difference_usd: number;
	};
}

export interface ReceiptMeta {
	task_id: string;
	engine: string;
	routing: "on" | "off";
	switches: number;
}

export function buildReceipt(policy: Policy, ledger: Ledger, meta: ReceiptMeta): Receipt {
	const byModel = new Map<string, ModelMixEntry>();
	let atPolicy = 0;
	let unpriced = 0;
	let reported = 0;
	let cacheRead = 0;
	let prompt = 0;
	const pinned = pinnedModel(policy);
	let pinnedCost = 0;
	for (const call of ledger.calls) {
		const promptTokens = call.usage.input + call.usage.cacheRead + call.usage.cacheWrite;
		const cost = ledger.callCost(call.model, call.usage);
		const found = findModel(policy, splitKey(call.model));
		const entry = byModel.get(call.model) ?? {
			model: call.model,
			tier: found?.tier ?? null,
			calls: 0,
			share: 0,
			prompt_tokens: 0,
			cache_read_tokens: 0,
			output_tokens: 0,
			cost_usd: found ? 0 : null,
		};
		entry.calls++;
		entry.prompt_tokens += promptTokens;
		entry.cache_read_tokens += call.usage.cacheRead;
		entry.output_tokens += call.usage.output;
		if (cost === null) unpriced++;
		else {
			entry.cost_usd = (entry.cost_usd ?? 0) + cost;
			atPolicy += cost;
		}
		byModel.set(call.model, entry);
		reported += call.pi_cost_usd;
		cacheRead += call.usage.cacheRead;
		prompt += promptTokens;
		pinnedCost += costAt(pinned, call.usage);
	}
	const total = ledger.calls.length;
	const mix = [...byModel.values()]
		.map((entry) => ({ ...entry, share: total === 0 ? 0 : entry.calls / total }))
		.sort((a, b) => b.calls - a.calls || a.model.localeCompare(b.model));
	return {
		schema_version: RECEIPT_SCHEMA_VERSION,
		task_id: meta.task_id,
		engine: meta.engine,
		routing: meta.routing,
		policy_version: policy.version,
		calls: total,
		failed_attempts: ledger.failedAttempts,
		switches: meta.switches,
		model_mix: mix,
		cost_usd: { at_policy_prices: atPolicy, unpriced_calls: unpriced, reported_by_pi: reported },
		cache: { cache_read_tokens: cacheRead, prompt_tokens: prompt, hit_rate: prompt === 0 ? null : cacheRead / prompt },
		pinned_a: {
			label: "estimate",
			model: modelKey(pinned),
			cost_usd: pinnedCost,
			method:
				"each call's reported tokens (input, cacheRead, cacheWrite, output) priced at this model's policy prices; " +
				"a real pinned run would make different calls, so this is not a measurement",
			difference_usd: pinnedCost - atPolicy,
		},
	};
}

const usd = (value: number): string => `$${value.toFixed(4)}`;
const pct = (value: number): string => `${(value * 100).toFixed(1)}%`;

export function receiptText(receipt: Receipt): string {
	const lines = [
		`Task ${receipt.task_id}: engine ${receipt.engine}, routing ${receipt.routing}, policy v${receipt.policy_version}`,
		`Calls: ${receipt.calls} (${receipt.failed_attempts} failed attempt(s), ${receipt.switches} switch(es))`,
		"Model mix:",
		...receipt.model_mix.map(
			(m) =>
				`  ${m.model} (tier ${m.tier ?? "?"}): ${m.calls} call(s), ${pct(m.share)}, ${m.cost_usd === null ? "not in policy" : usd(m.cost_usd)}`,
		),
		`Cost at policy prices: ${usd(receipt.cost_usd.at_policy_prices)}` +
			(receipt.cost_usd.unpriced_calls > 0 ? ` (${receipt.cost_usd.unpriced_calls} call(s) on models not in the policy left out)` : "") +
			` (Pi reported ${usd(receipt.cost_usd.reported_by_pi)})`,
		`Cache hit rate: ${receipt.cache.hit_rate === null ? "n/a" : pct(receipt.cache.hit_rate)} (cacheRead / prompt tokens = ${receipt.cache.cache_read_tokens} / ${receipt.cache.prompt_tokens})`,
		`Pinned to ${receipt.pinned_a.model} (estimate): ${usd(receipt.pinned_a.cost_usd)}, ${receipt.pinned_a.difference_usd >= 0 ? "routing saved" : "routing cost"} ${usd(Math.abs(receipt.pinned_a.difference_usd))}`,
		`  method: ${receipt.pinned_a.method}`,
	];
	return `${lines.join("\n")}\n`;
}

/** One decision in plain words. */
export function describeDecision(record: DecisionRecord): string {
	const move = record.switched
		? `switch ${record.from.model} (tier ${record.from.tier}) -> ${record.chosen.model} (tier ${record.chosen.tier})`
		: `stay on ${record.from.model} (tier ${record.from.tier})`;
	const applied =
		record.applied.set_model === "ok" || record.applied.set_model === "not_needed"
			? ""
			: ` [setModel ${record.applied.set_model}: stayed on ${record.applied.model}]`;
	const why = record.rules_fired.length > 0 ? record.rules_fired.map((r) => `${r.rule}: ${r.detail}`).join("; ") : "no rule fired";
	const engine = `engine ${record.engine.name} advised tier ${record.engine.output.tier} (confidence ${record.engine.output.confidence.toFixed(2)})`;
	return (
		`call ${record.call_index}: ${move}${applied}. Settled by ${record.rule}. ${why}. ${engine}; ` +
		`effort ${record.chosen.effort} (not applied). Floor tier ${record.floor.tier}. ` +
		`Spent ${usd(record.ceiling.spent_usd)} of ${usd(record.ceiling.limit_usd)}. ` +
		`Next prompt ~${record.next_prompt.tokens} tokens (estimate).`
	);
}

export function routeText(taskId: string, routing: "on" | "off", decisions: readonly DecisionRecord[]): string {
	if (routing === "off") return `Task ${taskId}: routing is off (ROUTER_OFF=1); the model was never changed.\n`;
	if (decisions.length === 0) return `Task ${taskId}: no routing decisions yet.\n`;
	const latest = decisions.slice(-ROUTE_LINES);
	const header = `Task ${taskId}: latest ${latest.length} of ${decisions.length} decision(s), oldest first`;
	return `${[header, ...latest.map(describeDecision)].join("\n")}\n`;
}
