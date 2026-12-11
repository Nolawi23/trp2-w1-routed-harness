/**
 * The one interface every decision engine implements (R2).
 *
 * An engine sees run signals and the tier range, never the policy. Its answer is advice: decide.ts
 * applies the policy to it (R1), so swapping engines changes nothing in the policy code.
 */

/** A subset of Pi's ThinkingLevel (pi-agent-core dist/types.d.ts:300). */
export type Effort = "low" | "medium" | "high";

/** What the plugin measures about the run so far. Counts are non-negative integers. */
export interface RunSignals {
	turn_index: number;
	/** Consecutive bash calls that exited non-zero, reset by a zero exit. */
	failed_commands_in_a_row: number;
	/** Consecutive test runs that failed, reset by a passing run. */
	failing_test_runs_in_a_row: number;
	/** Edits so far that overlap the latest edit's region (signals.ts). */
	same_region_edits: number;
	/** Consecutive turns that made no progress. */
	turns_without_progress: number;
	/** Consecutive turns that made progress. */
	progress_turns_in_a_row: number;
	/** Size of the prompt the next call will send. */
	prefix_tokens: number;
	/** Distinct files edited or written so far. */
	files_touched: number;
}

/** Engine input: the run signals plus where the run stands in the tier range. */
export interface Features extends RunSignals {
	current_tier: number;
	/** Tiers run from 1 (cheapest) to max_tier. */
	max_tier: number;
}

export interface Suggestion {
	tier: number;
	effort: Effort;
	/** 0..1 */
	confidence: number;
	reasons: string[];
}

export interface Engine {
	readonly name: string;
	suggest(features: Readonly<Features>): Suggestion;
}
