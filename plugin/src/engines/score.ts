/**
 * Engine "score": a hand-weighted linear score over session features, mapped to a tier. No LLM.
 *
 * Weights and saturations come from plugin/engines.config.yaml.
 * Each feature is scaled to 0..1 (value / saturation, capped at 1) and weighted; the weights sum to 1,
 * so the score is in 0..1. The score range is cut into max_tier equal bands, lowest band = tier 1.
 * Unlike "rules", this engine ignores the current tier: it says where the run belongs, not which way
 * to move.
 *
 * Confidence is 0.5 at a band boundary and rises to 0.95 at the middle of a band (or at either end
 * of the range).
 */
import type { Effort, Engine, Features, Suggestion } from "./types.ts";

export type ScoredFeature =
	| "failed_commands_in_a_row"
	| "failing_test_runs_in_a_row"
	| "same_region_edits"
	| "turns_without_progress"
	| "prefix_tokens"
	| "files_touched";

export interface ScoreEngineConfig {
	weights: Record<ScoredFeature, number>;
	/** Feature value at which its contribution is full. */
	saturation: Record<ScoredFeature, number>;
}

export function createScoreEngine(config: Readonly<ScoreEngineConfig>): Engine {
	const keys = Object.keys(config.weights) as ScoredFeature[];
	const total = keys.reduce((sum, k) => sum + config.weights[k], 0);
	if (Math.abs(total - 1) > 1e-9) throw new Error(`score engine weights must sum to 1, got ${total}`);
	for (const k of keys) {
		if (!(config.saturation[k] > 0)) throw new Error(`score engine saturation for ${k} must be > 0`);
	}

	return {
		name: "score",
		suggest(f: Readonly<Features>): Suggestion {
			const parts = keys.map((k) => ({
				key: k,
				value: f[k],
				contribution: config.weights[k] * Math.min(Math.max(f[k], 0) / config.saturation[k], 1),
			}));
			const score = Math.min(
				parts.reduce((sum, p) => sum + p.contribution, 0),
				1,
			);

			const bands = Math.max(f.max_tier, 1);
			const band = Math.min(Math.floor(score * bands), bands - 1);
			const position = score * bands - band;
			const fromLow = band === 0 ? Number.POSITIVE_INFINITY : position;
			const fromHigh = band === bands - 1 ? Number.POSITIVE_INFINITY : 1 - position;
			const margin = Math.min(fromLow, fromHigh, 0.5) * 2;

			const effort: Effort = score >= 0.5 ? "high" : score >= 0.2 ? "medium" : "low";
			const drivers = parts
				.filter((p) => p.contribution > 0)
				.sort((a, b) => b.contribution - a.contribution)
				.map((p) => `${p.key}=${p.value} (+${p.contribution.toFixed(3)})`);

			return {
				tier: band + 1,
				effort,
				confidence: Number((0.5 + 0.45 * margin).toFixed(3)),
				reasons: [`score=${score.toFixed(3)} -> tier ${band + 1} of ${bands}`, ...drivers],
			};
		},
	};
}
