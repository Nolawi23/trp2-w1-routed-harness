/**
 * Applies the policy to an engine's advice (R1) and prices the outcome (R3).
 *
 * Order:
 *   1. engine advice (any engine: only the Engine interface is used here)
 *   2. policy step_up (signals at threshold force one tier up) / step_down (one tier at most, only
 *      when every step_down condition holds)
 *   3. floors, after the engine, from the paths touched so far
 *   4. latency_over_target: if the median latency of the current model's last 5 calls exceeds the
 *      policy's target, prefer the cheapest allowed tier (the floor tier), unless a step-up signal fired
 *   5. cost ceiling: spend so far in this task + the next call's estimate must fit under the ceiling;
 *      otherwise the highest allowed tier that fits
 *   5b. gemini_signature_lock: no step up to a model with requires_thought_signatures once the session
 *      holds tool calls made by another model. Pi 1.8.0 keeps a tool call's thought signature only for
 *      the provider and model that made it and adds none for the others (pi-ai dist/api/google-shared.js:
 *      159-162, 231-233, 271-281), and Gemini 3+ answers such a request with HTTP 400 ("Function call is
 *      missing a thought_signature"). A step up across providers needs a fresh-context sub-task instead.
 *   5c. quota_guard: no step down into a model whose daily_quota group has fewer than the policy's
 *      quota_guard_min_remaining requests left today (input.quota_remaining; a group with no count there
 *      counts as 0, so the guard fails closed). With 5b, a step down from a model that requires thought
 *      signatures cannot be undone in the same session, so the task must be able to finish on the cheaper
 *      model's remaining daily requests.
 *   6. no_switch rules: cooldown, low engine confidence
 *   7. switch-cost check: stay vs switch for the next call
 *
 * Floors are absolute: a run below its floor must switch up. Only step 5b can leave a decision below it (the
 * call could only fail); the router then ends the session before the call (floor_unmet_abort, router.ts). The
 * cost ceiling overrides everything but floors and quota_guard (a step down the guard refuses stays refused,
 * even when the ceiling asked for it: the ceiling is then recorded as exceeded). Steps 6 and 7 can only veto a switch that neither the
 * floor nor the ceiling requires.
 *
 * The result names the rule that settled the outcome and every rule that fired, so one JSON line per
 * decision carries what R8 asks for on the decision side.
 */
import type { Effort, Engine, Features, RunSignals, Suggestion } from "./engines/types.ts";
import { type CacheTracker, type CallEstimate, estimateCall, type StayVsSwitch, stayVsSwitch } from "./estimator.ts";
import { globMatches } from "./glob.ts";
import { LATENCY_WINDOW, median } from "./latency.ts";
import {
	type ModelRef,
	maxTier,
	modelKey,
	modelsInTier,
	type Policy,
	type PolicyModel,
	requireModel,
	type StepUpRule,
} from "./policy.ts";

export const RULE_IDS = [
	"engine",
	"engine_out_of_range",
	"step_up",
	"step_down",
	"step_down_blocked",
	"floor",
	"latency_over_target",
	"cost_ceiling",
	"gemini_signature_lock",
	"quota_guard",
	"no_switch_cooldown",
	"no_switch_low_confidence",
	"switch_cost_step_up_premium",
	"switch_cost_step_down_payback",
] as const;

export type RuleId = (typeof RULE_IDS)[number];

export interface FiredRule {
	rule: RuleId;
	/** Tier after this rule. */
	tier: number;
	detail: string;
}

export interface DecideInput {
	policy: Policy;
	engine: Engine;
	signals: RunSignals;
	/** The model the session is on now. Must be in the policy. */
	current: ModelRef;
	/** Paths edited or written so far, relative to the working directory (glob.repoRelative). */
	paths_touched: readonly string[];
	/** Cost of this task so far, as reported. */
	spent_usd: number;
	turns_since_last_switch: number;
	/** Latencies of the current model's recent calls in this task, oldest first (LatencyLog.recent). */
	recent_latencies_ms: readonly number[];
	expected_output_tokens: number;
	cache: CacheTracker;
	/** Cache scope of this session (see estimator.ts). */
	scope: string;
	now_ms: number;
	/** Every model ("provider/id") that has made a tool call in this session, in first-call order. */
	tool_call_models: readonly string[];
	/** Requests left today per daily_quota group (quota.ts). A group missing here counts as 0. */
	quota_remaining: Readonly<Record<string, number>>;
}

export interface Decision {
	engine: { name: string; input: Features; output: Suggestion };
	from: { model: string; tier: number };
	to: { model: string; tier: number; effort: Effort };
	switched: boolean;
	/** The rule that settled the outcome; "engine" when the advice stood unchanged. */
	rule: RuleId;
	rules_fired: FiredRule[];
	floor: { tier: number; globs: string[] };
	ceiling: { limit_usd: number; spent_usd: number; projected_usd: number; exceeded: boolean };
	latency: {
		target_ms: number;
		/** The current model's last LATENCY_WINDOW call latencies, oldest first. */
		recent_ms: number[];
		/** Median of recent_ms once the window is full, else null. */
		median_ms: number | null;
		over_target: boolean;
	};
	estimate: {
		/** Next call if the session stays on the current model. */
		stay: CallEstimate;
		/** Stay vs switch for the switch the pipeline proposed before steps 5-6, null if none. */
		proposed: StayVsSwitch | null;
	};
}

/** The highest floor any touched path falls under, and the globs that set it. Tier 1 if none. */
export function floorFor(policy: Policy, pathsTouched: readonly string[]): { tier: number; globs: string[] } {
	let tier = 1;
	let globs: string[] = [];
	for (const floor of policy.floors) {
		if (!pathsTouched.some((p) => globMatches(floor.glob, p))) continue;
		if (floor.min_tier > tier) {
			tier = floor.min_tier;
			globs = [floor.glob];
		} else if (floor.min_tier === tier) {
			globs.push(floor.glob);
		}
	}
	return { tier, globs };
}

const usd = (n: number): string => `$${n.toFixed(6)}`;

export function decide(input: DecideInput): Decision {
	const { policy, engine, signals, cache, scope, now_ms } = input;
	const top = maxTier(policy);
	const currentModel = requireModel(policy, input.current);
	const currentTier = currentModel.tier;
	const estimate = (model: PolicyModel): CallEstimate =>
		estimateCall(model, cache.warmth(scope, model, now_ms), signals.prefix_tokens, input.expected_output_tokens);
	/** The model for a tier: the current model if it is in that tier, else the tier's cheapest next call. */
	const modelFor = (tier: number): PolicyModel => {
		if (tier === currentTier) return currentModel;
		let best: { model: PolicyModel; usd: number } | undefined;
		for (const model of modelsInTier(policy, tier)) {
			const cost = estimate(model).usd;
			if (!best || cost < best.usd) best = { model, usd: cost };
		}
		if (!best) throw new Error(`policy has no model in tier ${tier}`);
		return best.model;
	};

	const features: Features = { ...signals, current_tier: currentTier, max_tier: top };
	const advice = engine.suggest(Object.freeze({ ...features }));
	const fired: FiredRule[] = [];
	// `as` keeps TypeScript from narrowing these to their first value: settle() reassigns them.
	let rule = "engine" as RuleId;
	let tier = advice.tier as number;
	const settle = (id: RuleId, to: number, detail: string): void => {
		fired.push({ rule: id, tier: to, detail });
		rule = id;
		tier = to;
	};

	if (!Number.isInteger(tier) || tier < 1 || tier > top) {
		const clamped = Number.isFinite(tier) ? Math.min(Math.max(Math.round(tier), 1), top) : currentTier;
		settle("engine_out_of_range", clamped, `engine advised tier ${advice.tier}; tiers run from 1 to ${top}`);
	}

	// 2. Policy step rules.
	const stepUpSignals = (Object.keys(policy.step_up) as (keyof StepUpRule)[]).filter((k) => signals[k] >= policy.step_up[k]);
	if (stepUpSignals.length > 0 && currentTier < top && tier < currentTier + 1) {
		const why = stepUpSignals.map((k) => `${k}=${signals[k]} >= ${policy.step_up[k]}`).join(", ");
		settle("step_up", currentTier + 1, `${why}; engine advised tier ${advice.tier}`);
	} else if (tier < currentTier) {
		const sd = policy.step_down;
		const unmet: string[] = [];
		if (signals.progress_turns_in_a_row < sd.progress_turns_in_a_row) {
			unmet.push(`progress_turns_in_a_row=${signals.progress_turns_in_a_row} < ${sd.progress_turns_in_a_row}`);
		}
		if (signals.failed_commands_in_a_row > sd.max_failed_commands_in_a_row) {
			unmet.push(`failed_commands_in_a_row=${signals.failed_commands_in_a_row} > ${sd.max_failed_commands_in_a_row}`);
		}
		if (signals.failing_test_runs_in_a_row > sd.max_failing_test_runs_in_a_row) {
			unmet.push(`failing_test_runs_in_a_row=${signals.failing_test_runs_in_a_row} > ${sd.max_failing_test_runs_in_a_row}`);
		}
		if (unmet.length > 0) {
			settle("step_down_blocked", currentTier, `engine advised tier ${tier}; ${unmet.join(", ")}`);
		} else {
			settle("step_down", Math.max(tier, currentTier - 1), `engine advised tier ${tier}; at most one tier down per decision`);
		}
	}
	let adviceDriven = rule === "engine" || rule === "engine_out_of_range" || rule === "step_down";

	// 3. Floors, after the engine.
	const floor = floorFor(policy, input.paths_touched);
	let forced = false;
	if (tier < floor.tier) {
		settle("floor", floor.tier, `touched paths under ${floor.globs.join(", ")} -> minimum tier ${floor.tier}`);
		forced = true;
	}
	if (currentTier < floor.tier) forced = true; // staying would break the floor

	// 4. Latency: a slow current model sends the run to the cheapest allowed tier, unless it must step up.
	const recentMs = input.recent_latencies_ms.slice(-LATENCY_WINDOW);
	const medianMs = recentMs.length === LATENCY_WINDOW ? median(recentMs) : null;
	const overTarget = medianMs !== null && medianMs > policy.latency_target_ms;
	if (overTarget && stepUpSignals.length === 0) {
		settle(
			"latency_over_target",
			floor.tier,
			`median of the last ${LATENCY_WINDOW} calls on ${modelKey(currentModel)} is ${medianMs} ms > target ${policy.latency_target_ms} ms; cheapest allowed tier (at or above the floor): ${floor.tier}`,
		);
		adviceDriven = false;
	}

	// 5. Cost ceiling (spend so far in this task + the next call): overrides everything but the floor.
	const limit = policy.cost_ceiling_per_task_usd;
	const nextCost = estimate(modelFor(tier)).usd;
	if (input.spent_usd + nextCost > limit) {
		let chosen: { tier: number; usd: number } | undefined;
		for (let t = tier - 1; t >= floor.tier; t--) {
			const cost = estimate(modelFor(t)).usd;
			if (input.spent_usd + cost <= limit) {
				chosen = { tier: t, usd: cost };
				break;
			}
		}
		let fits = true;
		if (!chosen) {
			fits = false;
			chosen = { tier, usd: nextCost };
			for (let t = floor.tier; t < tier; t++) {
				const cost = estimate(modelFor(t)).usd;
				if (cost < chosen.usd) chosen = { tier: t, usd: cost };
			}
		}
		const why = `spent ${usd(input.spent_usd)} + next call ${usd(nextCost)} on tier ${tier} > ceiling ${usd(limit)}`;
		settle(
			"cost_ceiling",
			chosen.tier,
			fits
				? `${why}; highest tier at or above the floor that fits: ${chosen.tier}`
				: `${why}; no tier at or above the floor fits; cheapest allowed: ${chosen.tier}`,
		);
		if (chosen.tier !== currentTier) forced = true;
	}

	// 5b. A step up must not send another model's tool calls to a model that requires thought signatures.
	if (tier > currentTier) {
		const lockedBy = (model: PolicyModel): string[] =>
			model.requires_thought_signatures ? input.tool_call_models.filter((m) => m !== modelKey(model)) : [];
		const target = modelFor(tier);
		const others = lockedBy(target);
		if (others.length > 0) {
			let allowed = currentTier;
			for (let t = tier - 1; t > currentTier; t--) {
				if (lockedBy(modelFor(t)).length === 0) {
					allowed = t;
					break;
				}
			}
			settle(
				"gemini_signature_lock",
				allowed,
				`${modelKey(target)} requires thought signatures and the session holds tool calls from ${others.join(", ")}, which Pi sends without one (HTTP 400); a step up across providers needs a fresh-context sub-task`,
			);
		}
	}

	// 5c. A step down must not strand the task on a model whose daily quota is nearly spent.
	if (tier < currentTier) {
		const min = policy.quota_guard_min_remaining;
		const short = (model: PolicyModel): { group: string; left: number } | null => {
			const quota = model.daily_quota;
			if (!quota) return null;
			const left = Object.hasOwn(input.quota_remaining, quota.group) ? input.quota_remaining[quota.group] : 0;
			return left < min ? { group: quota.group, left } : null;
		};
		const target = modelFor(tier);
		const blocked = short(target);
		if (blocked) {
			let allowed = currentTier;
			for (let t = tier + 1; t < currentTier; t++) {
				if (!short(modelFor(t))) {
					allowed = t;
					break;
				}
			}
			settle(
				"quota_guard",
				allowed,
				`${modelKey(target)} counts toward daily quota group ${blocked.group}, which has ${blocked.left} request(s) left today < quota_guard_min_remaining ${min}; step down refused`,
			);
		}
	}

	// Price the proposed switch before anything can veto it (R3).
	const proposedModel = modelFor(tier);
	const priced =
		proposedModel === currentModel
			? null
			: stayVsSwitch({
					tracker: cache,
					scope,
					current: currentModel,
					candidate: proposedModel,
					prefixTokens: signals.prefix_tokens,
					expectedOutputTokens: input.expected_output_tokens,
					nowMs: now_ms,
				});

	// 6-7. Vetoes, only for switches neither the floor nor the ceiling requires.
	if (tier !== currentTier && !forced) {
		const ns = policy.no_switch;
		if (input.turns_since_last_switch < ns.min_turns_between_switches) {
			settle(
				"no_switch_cooldown",
				currentTier,
				`${input.turns_since_last_switch} turn(s) since the last switch < ${ns.min_turns_between_switches}`,
			);
		} else if (adviceDriven && advice.confidence < ns.min_engine_confidence) {
			settle("no_switch_low_confidence", currentTier, `engine confidence ${advice.confidence} < ${ns.min_engine_confidence}`);
		} else if (priced && tier > currentTier && priced.delta_usd > ns.max_step_up_premium_usd) {
			settle(
				"switch_cost_step_up_premium",
				currentTier,
				`next call costs ${usd(priced.delta_usd)} more than staying (> ${usd(ns.max_step_up_premium_usd)})`,
			);
		} else if (
			priced &&
			tier < currentTier &&
			(priced.payback_calls === null || priced.payback_calls > ns.max_step_down_payback_calls)
		) {
			const payback = priced.payback_calls === null ? "never" : `after ${priced.payback_calls.toFixed(2)} calls`;
			settle(
				"switch_cost_step_down_payback",
				currentTier,
				`switching costs ${usd(priced.delta_usd)} more now and pays back ${payback} (> ${ns.max_step_down_payback_calls})`,
			);
		}
	}

	const finalModel = tier === currentTier ? currentModel : modelFor(tier);
	const projected = input.spent_usd + estimate(finalModel).usd;
	return {
		engine: { name: engine.name, input: features, output: advice },
		from: { model: modelKey(currentModel), tier: currentTier },
		to: { model: modelKey(finalModel), tier, effort: advice.effort },
		switched: finalModel !== currentModel,
		rule,
		rules_fired: fired,
		floor,
		ceiling: { limit_usd: limit, spent_usd: input.spent_usd, projected_usd: projected, exceeded: projected > limit },
		latency: { target_ms: policy.latency_target_ms, recent_ms: recentMs, median_ms: medianMs, over_target: overTarget },
		estimate: { stay: estimate(currentModel), proposed: priced },
	};
}
