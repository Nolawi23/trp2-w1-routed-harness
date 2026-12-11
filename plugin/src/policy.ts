/**
 * Routing policy: schema, strict loader and lookups.
 *
 * The policy is data, kept apart from the decision engines (R1). The loader fills in no defaults:
 * a missing, misspelled or unknown key, or a value of the wrong type, refuses the whole policy with
 * a message naming the key. There is no default tier: a model the policy does not list has no tier,
 * and requireModel() refuses it.
 *
 * Model names and prices live only in the policy file, never in this code.
 */
import { readFileSync } from "node:fs";
import { globProblem } from "./glob.ts";
import { bool, checkSpec, deepFreeze, int, list, nullable, num, obj, parseYamlText, type Problem, type Spec, str } from "./schema.ts";

/** The lowest policy version; a policy file raises its version whenever one of its values changes. */
export const POLICY_VERSION = 1;

/** USD per 1M tokens. */
export interface ModelPrices {
	input: number;
	cached_input: number;
	/** Price of prompt tokens written to the cache (equal to input when the provider has no write premium). */
	cache_write: number;
	output: number;
}

export interface PolicyModel {
	id: string;
	provider: string;
	/** 1 is the cheapest tier; tiers run 1..N without gaps. */
	tier: number;
	price_per_mtok_usd: ModelPrices;
	/** Prompts shorter than this are not cached by the provider. */
	min_cacheable_prompt_tokens: number;
	/** Assumed time a cached prefix stays usable after the last call. */
	assumed_cache_lifetime_s: number;
	/** The provider's requests-per-minute limit for this model; the plugin paces below it (pacer.ts). */
	rpm: number;
	/** The provider rejects a function call in the current turn that has no thought signature (Gemini 3
	 * and later: HTTP 400). Pi keeps a tool call's signature only for the model that made it, so a step up
	 * to such a model is refused once the session holds another model's tool calls (decide.ts,
	 * gemini_signature_lock). */
	requires_thought_signatures: boolean;
	/** The provider's per-day request cap that this model counts toward, or null when the plugin does not
	 * guard one. Models in one group share the cap (decide.ts, quota_guard; quota.ts counts requests). */
	daily_quota: DailyQuota | null;
}

export interface DailyQuota {
	/** Name of the shared cap, the key in ROUTER_QUOTA_REMAINING. */
	group: string;
	/** Requests per day the provider allows for the group. */
	limit: number;
}

export interface Floor {
	glob: string;
	min_tier: number;
}

/** Run signals that force at least one tier up once a value reaches its threshold. */
export interface StepUpRule {
	failed_commands_in_a_row: number;
	failing_test_runs_in_a_row: number;
	same_region_edits: number;
	turns_without_progress: number;
}

/** A step down (one tier at most) is allowed only when every condition holds. */
export interface StepDownRule {
	progress_turns_in_a_row: number;
	max_failed_commands_in_a_row: number;
	max_failing_test_runs_in_a_row: number;
}

/** Conditions under which an advised switch is refused. */
export interface NoSwitchRule {
	min_turns_between_switches: number;
	min_engine_confidence: number;
	/** Refuse an advised step up whose next call costs more than this above staying. */
	max_step_up_premium_usd: number;
	/** Refuse an advised step down unless its extra cost now is paid back within this many calls. */
	max_step_down_payback_calls: number;
}

export interface Policy {
	/** The policy file's own version (an integer >= POLICY_VERSION), raised whenever a value changes.
	 * Traces and receipts record it, so a run shows which prices and rules it used. */
	version: number;
	models: readonly PolicyModel[];
	cost_ceiling_per_task_usd: number;
	latency_target_ms: number;
	floors: readonly Floor[];
	step_up: StepUpRule;
	step_down: StepDownRule;
	no_switch: NoSwitchRule;
	/** quota_guard (decide.ts): refuse a step down into a model whose daily_quota group has fewer requests
	 * than this left today. */
	quota_guard_min_remaining: number;
}

export type PolicyProblem = Problem;

export class PolicyError extends Error {
	readonly problems: readonly PolicyProblem[];
	constructor(problems: PolicyProblem[]) {
		const count = `${problems.length} problem${problems.length === 1 ? "" : "s"}`;
		super(`policy refused (${count}):\n${problems.map((p) => `- ${p.message}`).join("\n")}`);
		this.name = "PolicyError";
		this.problems = problems;
	}
}

// ---------------------------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------------------------

const price = num({ min: 0 });

const SCHEMA: Spec = obj({
	version: int(POLICY_VERSION),
	models: list(
		obj({
			id: str,
			provider: str,
			tier: int(1),
			price_per_mtok_usd: obj({ input: price, cached_input: price, cache_write: price, output: price }),
			min_cacheable_prompt_tokens: int(0),
			assumed_cache_lifetime_s: int(0),
			rpm: int(1),
			requires_thought_signatures: bool,
			daily_quota: nullable(obj({ group: str, limit: int(1) })),
		}),
		1,
	),
	cost_ceiling_per_task_usd: num({ min: 0, minExclusive: true }),
	latency_target_ms: int(1),
	floors: list(obj({ glob: str, min_tier: int(1) }), 0),
	step_up: obj({
		failed_commands_in_a_row: int(1),
		failing_test_runs_in_a_row: int(1),
		same_region_edits: int(1),
		turns_without_progress: int(1),
	}),
	step_down: obj({
		progress_turns_in_a_row: int(1),
		max_failed_commands_in_a_row: int(0),
		max_failing_test_runs_in_a_row: int(0),
	}),
	no_switch: obj({
		min_turns_between_switches: int(0),
		min_engine_confidence: num({ min: 0, max: 1 }),
		max_step_up_premium_usd: num({ min: 0 }),
		max_step_down_payback_calls: num({ min: 0 }),
	}),
	quota_guard_min_remaining: int(0),
});

// ---------------------------------------------------------------------------------------------
// Cross-field checks (run only on a structurally valid policy)
// ---------------------------------------------------------------------------------------------

function crossCheck(policy: Policy, out: PolicyProblem[]): void {
	const seen = new Map<string, number>();
	policy.models.forEach((model, index) => {
		const ref = modelKey(model);
		const first = seen.get(ref);
		if (first !== undefined) {
			out.push({ key: `models[${index}].id`, message: `"models[${index}]" repeats model "${ref}" (first listed as models[${first}])` });
		} else {
			seen.set(ref, index);
		}
	});

	const top = Math.max(...policy.models.map((m) => m.tier));
	for (let tier = 1; tier <= top; tier++) {
		if (!policy.models.some((m) => m.tier === tier)) {
			out.push({ key: "models", message: `"models" has no model in tier ${tier}; tiers must run from 1 to ${top} without gaps` });
		}
	}

	// Tiers are price-ordered: a model in a higher tier may not have a lower input or output price than any
	// model in a lower tier (equal prices are allowed). Every pair is reported, so one bad model shows all
	// the models it undercuts.
	policy.models.forEach((higher, hi) => {
		policy.models.forEach((lower, lo) => {
			if (higher.tier <= lower.tier) return;
			for (const field of ["input", "output"] as const) {
				const h = higher.price_per_mtok_usd[field];
				const l = lower.price_per_mtok_usd[field];
				if (h < l) {
					out.push({
						key: `models[${hi}].price_per_mtok_usd.${field}`,
						message:
							`"models[${hi}]" ("${modelKey(higher)}", tier ${higher.tier}) has ${field} price ${h}, ` +
							`below ${l} for "models[${lo}]" ("${modelKey(lower)}", tier ${lower.tier}); ` +
							`a higher tier may not be cheaper than a lower one`,
					});
				}
			}
		});
	});

	// Models in one daily_quota group share one cap, so they must agree on its size; and a guard minimum
	// above a group's whole cap would refuse every step down into it.
	const groups = new Map<string, { limit: number; index: number }>();
	policy.models.forEach((model, index) => {
		const quota = model.daily_quota;
		if (!quota) return;
		const first = groups.get(quota.group);
		if (!first) {
			groups.set(quota.group, { limit: quota.limit, index });
			if (policy.quota_guard_min_remaining > quota.limit) {
				out.push({
					key: "quota_guard_min_remaining",
					message: `"quota_guard_min_remaining" is ${policy.quota_guard_min_remaining}, above the daily limit ${quota.limit} of group "${quota.group}" (models[${index}]): every step down into it would be refused`,
				});
			}
		} else if (first.limit !== quota.limit) {
			out.push({
				key: `models[${index}].daily_quota.limit`,
				message: `"models[${index}].daily_quota.limit" is ${quota.limit}, but models[${first.index}] gives group "${quota.group}" limit ${first.limit}; one group has one limit`,
			});
		}
	});

	const globs = new Map<string, number>();
	policy.floors.forEach((floor, index) => {
		const problem = globProblem(floor.glob);
		if (problem) out.push({ key: `floors[${index}].glob`, message: `"floors[${index}].glob" ("${floor.glob}") ${problem}` });
		const first = globs.get(floor.glob);
		if (first !== undefined) {
			out.push({ key: `floors[${index}].glob`, message: `"floors[${index}].glob" repeats "${floor.glob}" (first in floors[${first}])` });
		} else {
			globs.set(floor.glob, index);
		}
		if (floor.min_tier > top) {
			out.push({
				key: `floors[${index}].min_tier`,
				message: `"floors[${index}].min_tier" is ${floor.min_tier}, but the highest model tier is ${top}`,
			});
		}
	});
}

// ---------------------------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------------------------

/** Parses YAML text into plain data; throws on a syntax error or a repeated key. */
export type YamlParser = (text: string) => unknown;

/** Validate parsed policy data. Returns a deep-frozen Policy or throws PolicyError. */
export function validatePolicy(raw: unknown): Policy {
	const problems: PolicyProblem[] = [];
	checkSpec(SCHEMA, raw, "", problems, "the policy");
	if (problems.length === 0) crossCheck(raw as Policy, problems);
	if (problems.length > 0) throw new PolicyError(problems);
	return deepFreeze(structuredClone(raw) as Policy);
}

export function parsePolicy(text: string, parseYaml: YamlParser): Policy {
	const { raw, problem } = parseYamlText(text, parseYaml, "the policy");
	if (problem) throw new PolicyError([problem]);
	return validatePolicy(raw);
}

export function loadPolicyFile(file: string, parseYaml: YamlParser): Policy {
	let text: string;
	try {
		text = readFileSync(file, "utf8");
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		throw new PolicyError([{ key: "", message: `cannot read policy file ${file}: ${reason}` }]);
	}
	return parsePolicy(text, parseYaml);
}

// ---------------------------------------------------------------------------------------------
// Lookups
// ---------------------------------------------------------------------------------------------

export interface ModelRef {
	provider: string;
	id: string;
}

export const modelKey = (model: ModelRef): string => `${model.provider}/${model.id}`;

export const maxTier = (policy: Policy): number => Math.max(...policy.models.map((m) => m.tier));

export const modelsInTier = (policy: Policy, tier: number): readonly PolicyModel[] =>
	policy.models.filter((m) => m.tier === tier);

/** Every daily_quota group in the policy and its limit, in first-listed order. */
export function quotaGroups(policy: Policy): Map<string, number> {
	const groups = new Map<string, number>();
	for (const model of policy.models) {
		if (model.daily_quota && !groups.has(model.daily_quota.group)) groups.set(model.daily_quota.group, model.daily_quota.limit);
	}
	return groups;
}

export const findModel = (policy: Policy, ref: ModelRef): PolicyModel | undefined =>
	policy.models.find((m) => m.provider === ref.provider && m.id === ref.id);

/** The policy's entry for a model. A model the policy does not list is refused: there is no default tier. */
export function requireModel(policy: Policy, ref: ModelRef): PolicyModel {
	const model = findModel(policy, ref);
	if (!model) {
		throw new Error(`model "${modelKey(ref)}" is not in the policy, and the policy has no default tier`);
	}
	return model;
}
