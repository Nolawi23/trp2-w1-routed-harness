/**
 * Strict loader for plugin/engines.config.yaml: the engines' own tuning, kept out of the policy and out
 * of the code, so each threshold and weight exists in one place.
 */
import { readFileSync } from "node:fs";
import { checkSpec, constant, deepFreeze, int, nullable, num, obj, oneOf, parseYamlText, type Problem, type Spec } from "../schema.ts";
import type { RulesEngineConfig, SwitchTestConfig } from "./rules.ts";
import type { ScoreEngineConfig, ScoredFeature } from "./score.ts";

export const ENGINES_CONFIG_VERSION = 1;

export interface EnginesConfig {
	version: typeof ENGINES_CONFIG_VERSION;
	rules: RulesEngineConfig;
	score: ScoreEngineConfig;
	/**
	 * Smoke runs only (plugin/engines.switchtest.yaml, chosen with ROUTER_ENGINE_CONFIG): the moves the
	 * rules engine advises, so a run shows a switch end to end, and when the plugin ends the session.
	 * null in the real config. The policy still decides: decide.ts applies its step rules, floors, locks
	 * and vetoes to this advice.
	 */
	switch_test: SwitchTestConfig | null;
}

export class EnginesConfigError extends Error {
	readonly problems: readonly Problem[];
	constructor(problems: Problem[]) {
		super(`engine config refused (${problems.length} problem(s)):\n${problems.map((p) => `- ${p.message}`).join("\n")}`);
		this.name = "EnginesConfigError";
		this.problems = problems;
	}
}

const SCORED: readonly ScoredFeature[] = [
	"failed_commands_in_a_row",
	"failing_test_runs_in_a_row",
	"same_region_edits",
	"turns_without_progress",
	"prefix_tokens",
	"files_touched",
];
const perFeature = (spec: Spec): Spec => obj(Object.fromEntries(SCORED.map((k) => [k, spec])));

const SCHEMA: Spec = obj({
	version: constant(ENGINES_CONFIG_VERSION),
	rules: obj({
		step_up: obj({
			failed_commands_in_a_row: int(1),
			failing_test_runs_in_a_row: int(1),
			same_region_edits: int(1),
			turns_without_progress: int(1),
		}),
		step_down_after_progress_turns: int(1),
	}),
	score: obj({
		weights: perFeature(num({ min: 0, max: 1 })),
		saturation: perFeature(num({ min: 0, minExclusive: true })),
	}),
	switch_test: nullable(
		obj({ advise: oneOf(["down", "up"]), after_switch: oneOf(["down", "up", "rules"]), end_after_calls: int(1) }),
	),
});

export function validateEnginesConfig(raw: unknown): EnginesConfig {
	const problems: Problem[] = [];
	checkSpec(SCHEMA, raw, "", problems, "the engine config");
	if (problems.length === 0) {
		const weights = (raw as EnginesConfig).score.weights;
		const total = SCORED.reduce((sum, k) => sum + weights[k], 0);
		if (Math.abs(total - 1) > 1e-9) {
			problems.push({ key: "score.weights", message: `"score.weights" must sum to 1, got ${total}` });
		}
	}
	if (problems.length > 0) throw new EnginesConfigError(problems);
	return deepFreeze(structuredClone(raw) as EnginesConfig);
}

export function loadEnginesConfigFile(file: string, parseYaml: (text: string) => unknown): EnginesConfig {
	let text: string;
	try {
		text = readFileSync(file, "utf8");
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		throw new EnginesConfigError([{ key: "", message: `cannot read engine config ${file}: ${reason}` }]);
	}
	const { raw, problem } = parseYamlText(text, parseYaml, "the engine config");
	if (problem) throw new EnginesConfigError([problem]);
	return validateEnginesConfig(raw);
}
