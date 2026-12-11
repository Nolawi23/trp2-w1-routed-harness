/**
 * Engine "rules": thresholds on run signals, relative to the current tier. No LLM.
 *
 * - Any step-up signal at or over its threshold: advise one tier up, high effort.
 * - Enough progress turns in a row with no failures: advise one tier down, low effort.
 * - Otherwise: advise staying, medium effort.
 *
 * The thresholds come from plugin/engines.config.yaml (engine tuning, not policy). The policy's
 * step_up / step_down rules are enforced separately in decide.ts whatever engine is plugged in.
 *
 * Switch test (smoke runs only, engines.switchtest.yaml): until the session's tier first changes, the
 * engine advises one tier in the `advise` direction at every decision, with confidence 1, whatever the
 * signals say; after that, one tier in the `after_switch` direction ("rules": its normal advice). The
 * policy still decides whether a move happens (decide.ts). The router ends the session after
 * `end_after_calls` calls on the new model (router.ts).
 */
import type { Engine, Features, Suggestion } from "./types.ts";

export interface RulesEngineConfig {
	step_up: {
		failed_commands_in_a_row: number;
		failing_test_runs_in_a_row: number;
		same_region_edits: number;
		turns_without_progress: number;
	};
	step_down_after_progress_turns: number;
}

export interface SwitchTestConfig {
	/** Advised at every decision until the first switch. */
	advise: "down" | "up";
	/** Advised at every decision after the first switch; "rules" = the engine's normal advice. */
	after_switch: "down" | "up" | "rules";
	/** The router ends the session (ctx.abort) after this many calls on the switched-to model. */
	end_after_calls: number;
}

type StepUpSignal = keyof RulesEngineConfig["step_up"];

export function createRulesEngine(config: Readonly<RulesEngineConfig>, switchTest: Readonly<SwitchTestConfig> | null = null): Engine {
	let startTier: number | null = null;
	return {
		name: switchTest ? "rules+switch_test" : "rules",
		suggest(f: Readonly<Features>): Suggestion {
			if (switchTest) {
				startTier ??= f.current_tier;
				const switched = f.current_tier !== startTier;
				const move = switched ? switchTest.after_switch : switchTest.advise;
				if (move !== "rules") {
					const wanted = move === "down" ? f.current_tier - 1 : f.current_tier + 1;
					const tier = Math.min(Math.max(wanted, 1), f.max_tier);
					return {
						tier,
						effort: "medium",
						confidence: 1,
						reasons: [
							`switch test: advise ${move} ${switched ? "after the switch" : "until the first switch"}`,
							tier === wanted ? `advise tier ${tier}` : `already at tier ${f.current_tier}; tiers run 1..${f.max_tier}`,
						],
					};
				}
			}
			const crossed = (Object.keys(config.step_up) as StepUpSignal[]).filter((k) => f[k] >= config.step_up[k]);
			if (crossed.length > 0) {
				const atTop = f.current_tier >= f.max_tier;
				return {
					tier: Math.min(f.current_tier + 1, f.max_tier),
					effort: "high",
					confidence: Math.min(0.6 + 0.1 * crossed.length, 0.9),
					reasons: [
						...crossed.map((k) => `${k}=${f[k]} >= ${config.step_up[k]}`),
						atTop ? `already at the top tier ${f.max_tier}` : `step up to tier ${f.current_tier + 1}`,
					],
				};
			}
			const calm =
				f.progress_turns_in_a_row >= config.step_down_after_progress_turns &&
				f.failed_commands_in_a_row === 0 &&
				f.failing_test_runs_in_a_row === 0;
			if (calm && f.current_tier > 1) {
				return {
					tier: f.current_tier - 1,
					effort: "low",
					confidence: 0.6,
					reasons: [
						`progress_turns_in_a_row=${f.progress_turns_in_a_row} >= ${config.step_down_after_progress_turns} with no failures`,
						`step down to tier ${f.current_tier - 1}`,
					],
				};
			}
			return {
				tier: f.current_tier,
				effort: "medium",
				confidence: 0.5,
				reasons: ["no threshold crossed; stay"],
			};
		},
	};
}
