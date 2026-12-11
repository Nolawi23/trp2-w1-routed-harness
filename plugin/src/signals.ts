/**
 * Run signals from Pi's tool results (the engine's input, engines/types.ts RunSignals).
 *
 * What Pi gives a tool_result handler (pi-coding-agent 1.8.0 dist/core/extensions/types.d.ts:1013-1060):
 * toolName, input, content (text parts), structuredContent, isError, details.
 * - bash: structuredContent.exit_code (dist/core/tools/bash.js:40-47, 321-341); a non-zero exit sets
 *   isError. A timeout or abort throws, so it arrives with isError and no structuredContent.
 * - edit: input.path; details.patch is a standard unified patch (dist/core/tools/edit.d.ts:17-24).
 * - write: input.path (dist/core/tools/write.js:9).
 *
 * Definitions:
 * - failed command: a bash result with isError or a non-zero exit_code. failed_commands_in_a_row resets on
 *   a bash result that succeeded.
 * - test run: a bash command that runs pytest, python -m pytest, tox or unittest. It fails when the
 *   command fails or its output reports failures or errors. failing_test_runs_in_a_row resets on a
 *   passing run. Its "result" is pass/fail plus the summary line (pytest's "== 1 failed, 3 passed in
 *   0.2s ==", unittest's "Ran 4 tests" + "FAILED (failures=1)"/"OK"), timings removed.
 * - region: the new-file line range of one patch hunk ("@@ -a,b +c,d @@" covers c..c+d-1), widened by
 *   REGION_SLACK lines; a write covers the whole file. same_region_edits is, for the latest edit, how
 *   many successful edits so far (including it) overlap its region in the same file. It falls back to 1
 *   when an edit lands somewhere new.
 * - progress: a turn with a successful edit or write, or a test run whose result differs from the
 *   previous test run's. turns_without_progress / progress_turns_in_a_row count consecutive turns.
 */
import { repoRelative } from "./glob.ts";
import type { RunSignals } from "./engines/types.ts";

/** Lines of slack around a hunk when deciding whether two edits hit the same region. */
export const REGION_SLACK = 3;

/** The part of Pi's ToolResultEvent this module reads. */
export interface ToolResultLike {
	toolName: string;
	input: Record<string, unknown>;
	content: ReadonlyArray<{ type: string; text?: string }>;
	structuredContent?: unknown;
	isError: boolean;
	details?: unknown;
}

interface Region {
	path: string;
	start: number;
	end: number;
}

const TEST_COMMAND = /(?:^|[\s;&|(`])(?:pytest|py\.test|tox)(?=$|[\s;&|)`])|\bpython(?:3(?:\.\d+)?)?\s+-m\s+(?:pytest|unittest)\b|\bunittest\b/;
const FAILURE_IN_OUTPUT = /\b\d+ (?:failed|errors?)\b|^FAILED\b|\bFAILED \(|^ERROR[: ]/m;
const PYTEST_SUMMARY = /^=+ (.+?) =+$/gm;
const UNITTEST_RAN = /^Ran \d+ tests?/m;
const UNITTEST_RESULT = /^(?:OK|FAILED)(?: \(.*\))?$/m;
const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm;

export const isTestCommand = (command: string): boolean => TEST_COMMAND.test(command);

/** Text of a tool result: bash's full structured output when there is one, else the content text parts. */
export function toolResultText(result: ToolResultLike): string {
	const structured = result.structuredContent as { output?: unknown } | undefined;
	if (structured && typeof structured.output === "string") return structured.output;
	return result.content.map((part) => (part.type === "text" && typeof part.text === "string" ? part.text : "")).join("\n");
}

/** The characters a tool result adds to the next prompt (its content text parts, which the model sees). */
export const promptChars = (result: ToolResultLike): number =>
	result.content.reduce((sum, part) => sum + (part.type === "text" && typeof part.text === "string" ? part.text.length : 0), 0);

/** A test run's result: pass/fail plus its summary line with timings removed. */
export function testResult(output: string, failed: boolean): string {
	const summaries = [...output.matchAll(PYTEST_SUMMARY)].map((m) => m[1]).filter((line) => /\b(?:passed|failed|error|errors|skipped|no tests ran)\b/.test(line));
	const pytest = summaries.at(-1);
	const unittest = [output.match(UNITTEST_RAN)?.[0], output.match(UNITTEST_RESULT)?.[0]].filter(Boolean).join(" ");
	const summary = (pytest ?? unittest).replace(/\s+in\s+[\d.]+s(?:\s*\([^)]*\))?/g, "").trim();
	return `${failed ? "fail" : "pass"}: ${summary || "(no summary)"}`;
}

/** New-file regions of a unified patch's hunks. */
export function patchRegions(path: string, patch: string): Region[] {
	const regions: Region[] = [];
	for (const match of patch.matchAll(HUNK)) {
		const start = Number(match[1]);
		const length = match[2] === undefined ? 1 : Number(match[2]);
		regions.push({ path, start, end: start + Math.max(length, 1) - 1 });
	}
	return regions;
}

const overlaps = (a: Region, b: Region): boolean =>
	a.path === b.path && a.start - REGION_SLACK <= b.end && b.start - REGION_SLACK <= a.end;

export class SignalTracker {
	#cwd: string;
	#turnIndex = 0;
	#failedCommands = 0;
	#failingTests = 0;
	#sameRegion = 0;
	#withoutProgress = 0;
	#progressTurns = 0;
	#files = new Set<string>();
	#edits: Region[][] = [];
	#lastTest: string | null = null;
	#turnProgress = false;

	constructor(cwd: string) {
		this.#cwd = cwd;
	}

	/** Paths edited or written so far, relative to the working directory, in first-touch order. */
	get pathsTouched(): string[] {
		return [...this.#files];
	}

	onToolResult(result: ToolResultLike): void {
		if (result.toolName === "bash") this.#bash(result);
		else if (result.toolName === "edit" || result.toolName === "write") this.#edit(result);
	}

	#bash(result: ToolResultLike): void {
		const exit = (result.structuredContent as { exit_code?: unknown } | undefined)?.exit_code;
		const commandFailed = result.isError || (typeof exit === "number" && exit !== 0);
		this.#failedCommands = commandFailed ? this.#failedCommands + 1 : 0;

		const command = typeof result.input.command === "string" ? result.input.command : "";
		if (!isTestCommand(command)) return;
		const output = toolResultText(result);
		const testFailed = commandFailed || FAILURE_IN_OUTPUT.test(output);
		this.#failingTests = testFailed ? this.#failingTests + 1 : 0;
		const outcome = testResult(output, testFailed);
		if (outcome !== this.#lastTest) this.#turnProgress = true;
		this.#lastTest = outcome;
	}

	#edit(result: ToolResultLike): void {
		if (result.isError || typeof result.input.path !== "string") return;
		const path = repoRelative(result.input.path, this.#cwd);
		this.#files.add(path);
		this.#turnProgress = true;
		const patch = (result.details as { patch?: unknown } | undefined)?.patch;
		let regions = result.toolName === "edit" && typeof patch === "string" ? patchRegions(path, patch) : [];
		if (regions.length === 0) regions = [{ path, start: 1, end: Number.MAX_SAFE_INTEGER }];
		this.#sameRegion = Math.max(...regions.map((region) => 1 + this.#edits.filter((earlier) => earlier.some((r) => overlaps(r, region))).length));
		this.#edits.push(regions);
	}

	/** Close the turn: count it as progress or not. */
	endTurn(): void {
		if (this.#turnProgress) {
			this.#progressTurns++;
			this.#withoutProgress = 0;
		} else {
			this.#withoutProgress++;
			this.#progressTurns = 0;
		}
		this.#turnProgress = false;
		this.#turnIndex++;
	}

	snapshot(prefixTokens: number): RunSignals {
		return {
			turn_index: this.#turnIndex,
			failed_commands_in_a_row: this.#failedCommands,
			failing_test_runs_in_a_row: this.#failingTests,
			same_region_edits: this.#sameRegion,
			turns_without_progress: this.#withoutProgress,
			progress_turns_in_a_row: this.#progressTurns,
			prefix_tokens: prefixTokens,
			files_touched: this.#files.size,
		};
	}
}
