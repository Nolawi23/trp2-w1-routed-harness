/**
 * Prices the next call before any switch (R3): stay on the current model vs switch to a candidate,
 * from the prefix size, each model's cache warmth and the policy's prices, including the cache-write
 * price.
 *
 * Cache state is kept per scope (a session) and per model:
 * - after a call, the model's cache holds that call's prompt, if the prompt reached the model's
 *   minimum cacheable size;
 * - the cache counts as warm while the time since that call is below the model's assumed lifetime;
 * - a compaction rewrites the prompt, so it clears every model in that session's scope;
 * - a sub-task runs in its own scope, which starts cold, and its calls leave the parent's cache state
 *   as it was (it can still expire by time while the child runs);
 * - a prompt below a model's minimum cacheable size counts as uncached.
 *
 * Prompt size is always input + cacheRead + cacheWrite as Pi reports them: Pi's `input` excludes cached
 * tokens (for Google, input = promptTokenCount - cachedContentTokenCount; pi-ai
 * dist/api/google-generative-ai.js:174-179).
 *
 * Warmth is an estimate. The provider's reported cached tokens (usage.cacheRead in Pi) are the check.
 */
import { modelKey, type PolicyModel } from "./policy.ts";

export interface CacheEntry {
	lastCallMs: number;
	cachedPrefixTokens: number;
}

export interface Warmth {
	warm: boolean;
	/** Seconds since the last call on this model in this scope; null if there was none. */
	age_s: number | null;
	cached_prefix_tokens: number;
}

export class CacheTracker {
	#scopes = new Map<string, Map<string, CacheEntry>>();

	#scope(scope: string): Map<string, CacheEntry> {
		let entries = this.#scopes.get(scope);
		if (!entries) {
			entries = new Map();
			this.#scopes.set(scope, entries);
		}
		return entries;
	}

	/** Record a finished call. promptTokens = input + cacheRead + cacheWrite as the provider reported them. */
	recordCall(scope: string, model: PolicyModel, atMs: number, promptTokens: number): void {
		const cached = promptTokens >= model.min_cacheable_prompt_tokens ? promptTokens : 0;
		this.#scope(scope).set(modelKey(model), { lastCallMs: atMs, cachedPrefixTokens: cached });
	}

	/** Record a finished call from Pi's reported usage: prompt size = input + cacheRead + cacheWrite. */
	recordUsage(scope: string, model: PolicyModel, atMs: number, usage: ReportedUsage): void {
		this.recordCall(scope, model, atMs, promptTokens(usage));
	}

	entry(scope: string, model: PolicyModel): Readonly<CacheEntry> | undefined {
		const found = this.#scopes.get(scope)?.get(modelKey(model));
		return found ? { ...found } : undefined;
	}

	warmth(scope: string, model: PolicyModel, nowMs: number): Warmth {
		const found = this.#scopes.get(scope)?.get(modelKey(model));
		if (!found) return { warm: false, age_s: null, cached_prefix_tokens: 0 };
		const age = Math.max(0, (nowMs - found.lastCallMs) / 1000);
		const warm = found.cachedPrefixTokens > 0 && age < model.assumed_cache_lifetime_s;
		return { warm, age_s: age, cached_prefix_tokens: warm ? found.cachedPrefixTokens : 0 };
	}

	/** A compaction in this session: every model's cache in the scope is gone. */
	resetSession(scope: string): void {
		this.#scopes.get(scope)?.clear();
	}

	/** Open a sub-task scope. It starts cold; the parent's entries are not touched. */
	startSubtask(parentScope: string, childScope: string): string {
		if (childScope === parentScope) throw new Error("a sub-task needs its own scope id");
		if ((this.#scopes.get(childScope)?.size ?? 0) > 0) throw new Error(`scope "${childScope}" is already in use`);
		this.#scopes.set(childScope, new Map());
		return childScope;
	}
}

export interface CallEstimate {
	model: string;
	warm: boolean;
	age_s: number | null;
	prefix_tokens: number;
	cached_tokens: number;
	/** Uncached prompt tokens, including those billed at the cache-write price. */
	uncached_tokens: number;
	cache_write_tokens: number;
	output_tokens: number;
	usd: number;
}

/** Cost of one call on `model` given its warmth. */
export function estimateCall(model: PolicyModel, warmth: Warmth, prefixTokens: number, outputTokens: number): CallEstimate {
	const prices = model.price_per_mtok_usd;
	// A prompt below the model's minimum cacheable size is uncached: nothing read, nothing written.
	const cacheable = prefixTokens >= model.min_cacheable_prompt_tokens && model.assumed_cache_lifetime_s > 0;
	const cached = cacheable && warmth.warm ? Math.min(warmth.cached_prefix_tokens, prefixTokens) : 0;
	const uncached = prefixTokens - cached;
	const written = cacheable ? uncached : 0;
	const plain = uncached - written;
	const usd =
		(cached * prices.cached_input + written * prices.cache_write + plain * prices.input + outputTokens * prices.output) /
		1_000_000;
	return {
		model: modelKey(model),
		warm: warmth.warm,
		age_s: warmth.age_s,
		prefix_tokens: prefixTokens,
		cached_tokens: cached,
		uncached_tokens: uncached,
		cache_write_tokens: written,
		output_tokens: outputTokens,
		usd,
	};
}

/** Cost of a call once `model`'s cache holds the whole prefix: the per-call cost after a switch settles. */
export function steadyStateCall(model: PolicyModel, prefixTokens: number, outputTokens: number): CallEstimate {
	const cacheable = prefixTokens >= model.min_cacheable_prompt_tokens && model.assumed_cache_lifetime_s > 0;
	return estimateCall(
		model,
		{ warm: cacheable, age_s: 0, cached_prefix_tokens: cacheable ? prefixTokens : 0 },
		prefixTokens,
		outputTokens,
	);
}

export interface StayVsSwitch {
	stay: CallEstimate;
	switch: CallEstimate;
	/** switch.usd - stay.usd for the next call. */
	delta_usd: number;
	/**
	 * Calls needed for the cheaper steady-state cost of the candidate to repay delta_usd.
	 * 0 if switching is no dearer now; null if it never pays back.
	 */
	payback_calls: number | null;
}

export interface StayVsSwitchInput {
	tracker: CacheTracker;
	scope: string;
	current: PolicyModel;
	candidate: PolicyModel;
	prefixTokens: number;
	expectedOutputTokens: number;
	nowMs: number;
}

export function stayVsSwitch(input: StayVsSwitchInput): StayVsSwitch {
	const { tracker, scope, current, candidate, prefixTokens, expectedOutputTokens, nowMs } = input;
	const stay = estimateCall(current, tracker.warmth(scope, current, nowMs), prefixTokens, expectedOutputTokens);
	const move = estimateCall(candidate, tracker.warmth(scope, candidate, nowMs), prefixTokens, expectedOutputTokens);
	const delta = move.usd - stay.usd;
	const saving = steadyStateCall(current, prefixTokens, expectedOutputTokens).usd - steadyStateCall(candidate, prefixTokens, expectedOutputTokens).usd;
	const payback = delta <= 0 ? 0 : saving > 0 ? delta / saving : null;
	return { stay, switch: move, delta_usd: delta, payback_calls: payback };
}

/** Pi's per-response usage fields (pi-ai dist/types.d.ts:303-337), only the ones used here. */
export interface ReportedUsage {
	input: number;
	cacheRead: number;
	cacheWrite: number;
	output: number;
}

/** The prompt size a response reports: Pi's `input` excludes cached and cache-written tokens. */
export const promptTokens = (usage: ReportedUsage): number => usage.input + usage.cacheRead + usage.cacheWrite;

/** What the provider reported, in the same terms as CallEstimate, for logging next to the estimate. */
export function reportedSplit(usage: ReportedUsage): { cached_tokens: number; uncached_tokens: number; cache_write_tokens: number; output_tokens: number } {
	return {
		cached_tokens: usage.cacheRead,
		uncached_tokens: usage.input + usage.cacheWrite,
		cache_write_tokens: usage.cacheWrite,
		output_tokens: usage.output,
	};
}

/** A cost in USD as the number of input tokens of `model` it would buy (the brief's "token-equivalents"). */
export const inputTokenEquivalents = (usd: number, model: PolicyModel): number =>
	(usd / model.price_per_mtok_usd.input) * 1_000_000;
