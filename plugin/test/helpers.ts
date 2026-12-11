import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import { type EnginesConfig, loadEnginesConfigFile } from "../src/engines/config.ts";
import type { Engine, RunSignals, Suggestion } from "../src/engines/types.ts";
import { parsePolicy, type Policy } from "../src/policy.ts";
import { type DecisionExtras, NEXT_PROMPT_METHOD } from "../src/trace.ts";

export const FIXTURE = fileURLToPath(new URL("./fixtures/policy.test.yaml", import.meta.url));
export const BRIEF = fileURLToPath(new URL("./fixtures/policy.brief.yaml", import.meta.url));
export const ENGINES_CONFIG = fileURLToPath(new URL("../engines.config.yaml", import.meta.url));
export const EXAMPLE = fileURLToPath(new URL("../../policy/policy.example.yaml", import.meta.url));
export const POLICY = fileURLToPath(new URL("../../policy/policy.yaml", import.meta.url));

/** yaml 2.9.0's parse(), the same library and version Pi 1.8.0 bundles. */
export const parseYaml = (text: string): unknown => YAML.parse(text);

export const fixtureText = (): string => readFileSync(FIXTURE, "utf8");

/** Fixture policy as plain mutable data. */
export const fixtureData = (): Record<string, any> => YAML.parse(fixtureText());

export const loadFixture = (): Policy => parsePolicy(fixtureText(), parseYaml);

/** Load the fixture after changing its data. */
export const loadVariant = (change: (data: Record<string, any>) => void): Policy => {
	const data = fixtureData();
	change(data);
	return parsePolicy(YAML.stringify(data), parseYaml);
};

export const SMALL = { provider: "test", id: "small" } as const;
export const MEDIUM = { provider: "test", id: "medium" } as const;
export const LARGE = { provider: "test", id: "large" } as const;

export const quietSignals = (overrides: Partial<RunSignals> = {}): RunSignals => ({
	turn_index: 5,
	failed_commands_in_a_row: 0,
	failing_test_runs_in_a_row: 0,
	same_region_edits: 0,
	turns_without_progress: 0,
	progress_turns_in_a_row: 0,
	prefix_tokens: 20_000,
	files_touched: 1,
	...overrides,
});

/** An engine that always gives the same advice. */
export const fixedEngine = (advice: Partial<Suggestion> & { tier: number }): Engine => ({
	name: "fixed",
	suggest: () => ({ effort: "medium", confidence: 0.9, reasons: ["fixed advice"], ...advice }),
});

/** plugin/engines.config.yaml, the one place engine tuning lives. */
export const loadEngines = (): EnginesConfig => loadEnginesConfigFile(ENGINES_CONFIG, parseYaml);

/** Decision extras for trace tests: no previous call, no switch applied. */
export const EXTRAS: DecisionExtras = {
	next_prompt: { tokens: 0, last_prompt_tokens: 0, last_output_tokens: 0, tool_result_chars: 0, method: NEXT_PROMPT_METHOD },
	applied: { set_model: "not_needed", model: "test/small", effort: "not_applied" },
};
