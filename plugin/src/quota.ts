/**
 * Daily request quotas: how many requests each policy daily_quota group has left today, for quota_guard
 * (decide.ts).
 *
 * The starting counts come from ROUTER_QUOTA_REMAINING, a JSON object of group -> requests left, e.g.
 * {"openrouter_free":37}. scripts/run-config.sh reads OpenRouter's count just before Harbor starts and
 * passes it with --ae. It holds numbers only: no key, no model name.
 *
 * Fail closed: a group whose count is missing or unreadable starts at 0, so quota_guard refuses every step
 * down into it. A count above the policy's limit for the group is cut to the limit. Every such case is a
 * problem in the quota trace line (router.ts).
 *
 * Counting: one request per attempt Pi makes (before_provider_request), and one more for each further HTTP
 * response within the same attempt, because Pi's provider-level retries are new HTTP requests that fire
 * after_provider_response but not before_provider_request again (pi-ai dist/utils/provider-retry.js:77-99,
 * dist/api/openai-completions.js:127-142). Failed attempts count: OpenRouter counts them toward the free
 * daily cap. Not counted: a provider-level retry after an error with no HTTP status (provider-retry.js:88
 * reports only errors that carry a status).
 */
import { modelKey, type ModelRef, type Policy, quotaGroups } from "./policy.ts";

export const QUOTA_ENV = "ROUTER_QUOTA_REMAINING";

export type QuotaSource = "env" | "missing" | "unreadable";

export interface QuotaStart {
	/** env: the variable parsed as a JSON object (single groups may still have problems); missing: not set
	 * or empty; unreadable: not a JSON object. */
	source: QuotaSource;
	/** Per policy group: the count read from the variable (null if none) and the count used. */
	groups: Map<string, { limit: number; reported: number | null; start: number }>;
	problems: string[];
}

/** Parse ROUTER_QUOTA_REMAINING against the policy's daily_quota groups. Never throws. */
export function parseQuotaRemaining(text: string | undefined, policy: Policy): QuotaStart {
	const limits = quotaGroups(policy);
	const groups: QuotaStart["groups"] = new Map();
	const problems: string[] = [];
	for (const [group, limit] of limits) groups.set(group, { limit, reported: null, start: 0 });

	const trimmed = text?.trim() ?? "";
	if (trimmed === "") {
		if (limits.size > 0) problems.push(`${QUOTA_ENV} is not set; every daily_quota group starts at 0 (no step down into it)`);
		return { source: "missing", groups, problems };
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(trimmed);
	} catch {
		parsed = undefined;
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		problems.push(`${QUOTA_ENV} is not a JSON object of group -> requests left; every daily_quota group starts at 0`);
		return { source: "unreadable", groups, problems };
	}
	const values = parsed as Record<string, unknown>;
	for (const key of Object.keys(values)) {
		if (!limits.has(key)) problems.push(`${QUOTA_ENV} names "${key}", which no policy model's daily_quota uses; ignored`);
	}
	for (const [group, state] of groups) {
		if (!Object.hasOwn(values, group)) {
			problems.push(`${QUOTA_ENV} has no count for group "${group}"; it starts at 0`);
			continue;
		}
		const value = values[group];
		if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
			problems.push(`${QUOTA_ENV} count for group "${group}" is ${JSON.stringify(value)}, not an integer >= 0; it starts at 0`);
			continue;
		}
		state.reported = value;
		state.start = Math.min(value, state.limit);
		if (value > state.limit) problems.push(`${QUOTA_ENV} count for group "${group}" is ${value}, above the policy limit ${state.limit}; cut to ${state.limit}`);
	}
	return { source: "env", groups, problems };
}

/** Requests left per daily_quota group, counted down as the session makes requests. */
export class QuotaLedger {
	readonly start: QuotaStart;
	#used = new Map<string, number>();
	#groupOf = new Map<string, string>();

	constructor(policy: Policy, start: QuotaStart) {
		this.start = start;
		for (const model of policy.models) {
			if (model.daily_quota) this.#groupOf.set(modelKey(model), model.daily_quota.group);
		}
		for (const group of start.groups.keys()) this.#used.set(group, 0);
	}

	/** The daily_quota group of a model, or null when it has none (or is not in the policy). */
	groupOf(model: ModelRef): string | null {
		return this.#groupOf.get(modelKey(model)) ?? null;
	}

	/** Count one request to `model` against its group, if it has one. */
	count(model: ModelRef): void {
		const group = this.groupOf(model);
		if (group !== null) this.#used.set(group, (this.#used.get(group) ?? 0) + 1);
	}

	/** Count `requests` more against `group`: a sub-task's requests, made in the child's own process. */
	add(group: string, requests: number): void {
		if (!this.#used.has(group) || !Number.isInteger(requests) || requests <= 0) return;
		this.#used.set(group, (this.#used.get(group) ?? 0) + requests);
	}

	/** Requests counted so far, per group. */
	used(group: string): number {
		return this.#used.get(group) ?? 0;
	}

	/** Requests left per group (never below 0), for decide(). */
	remaining(): Record<string, number> {
		const out: Record<string, number> = {};
		for (const [group, state] of this.start.groups) out[group] = Math.max(0, state.start - this.used(group));
		return out;
	}
}
