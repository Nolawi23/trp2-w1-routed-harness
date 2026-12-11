/**
 * Engine registry. Which engine runs is chosen by name outside the policy, and each engine's tuning
 * comes from plugin/engines.config.yaml, so swapping engines touches neither the policy file nor the
 * policy code.
 */
import type { EnginesConfig } from "./config.ts";
import { createRulesEngine } from "./rules.ts";
import { createScoreEngine } from "./score.ts";
import type { Engine } from "./types.ts";

export const ENGINES: Readonly<Record<string, (config: EnginesConfig) => Engine>> = Object.freeze({
	rules: (config: EnginesConfig) => createRulesEngine(config.rules, config.switch_test),
	score: (config: EnginesConfig) => {
		if (config.switch_test) throw new Error('"switch_test" is for the rules engine only');
		return createScoreEngine(config.score);
	},
});

export function createEngine(name: string, config: EnginesConfig): Engine {
	const make = Object.hasOwn(ENGINES, name) ? ENGINES[name] : undefined;
	if (!make) throw new Error(`unknown engine "${name}"; known engines: ${Object.keys(ENGINES).join(", ")}`);
	return make(config);
}

export type { EnginesConfig } from "./config.ts";
export type { Effort, Engine, Features, RunSignals, Suggestion } from "./types.ts";
