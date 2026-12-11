/**
 * Post-run step, run on the Mac after a Harbor trial has finished (never inside Pi: the verifier's reward
 * exists only after Pi exits).
 *
 * Reads a finished trial directory:
 *   <trial>/agent/router/trace.jsonl   the raw trace the plugin appended in the sandbox (ROUTER_TRACE_DIR=/logs/agent/router;
 *                                      Harbor downloads /logs/agent into <trial>/agent)
 *   <trial>/verifier/reward.txt        the verifier's reward, one number
 * and writes a separate filled copy next to the raw trace:
 *   <trial>/agent/router/trace.filled.jsonl   the same lines, each with "task_outcome" and "reward" added
 *
 * The raw trace is only read, never opened for writing: it stays as evidence.
 *
 * Usage: node plugin/src/postrun.ts <trial-dir> [<trial-dir> ...]
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fillTrace } from "./trace.ts";

/** Where the plugin's files land inside a trial directory (relative to it). */
export const TRACE_SUBDIR = join("agent", "router");
export const RAW_TRACE_FILE = "trace.jsonl";
export const FILLED_TRACE_FILE = "trace.filled.jsonl";
export const REWARD_FILE = join("verifier", "reward.txt");

export interface TrialFiles {
	raw: string;
	filled: string;
	reward: string;
}

export function trialFiles(trialDir: string): TrialFiles {
	const dir = resolve(trialDir);
	return {
		raw: join(dir, TRACE_SUBDIR, RAW_TRACE_FILE),
		filled: join(dir, TRACE_SUBDIR, FILLED_TRACE_FILE),
		reward: join(dir, REWARD_FILE),
	};
}

/** The reward in reward.txt; null when the file is missing (verifier did not run). Throws if it is not one number. */
export function readReward(file: string): number | null {
	if (!existsSync(file)) return null;
	const text = readFileSync(file, "utf8").trim();
	const reward = text === "" ? Number.NaN : Number(text);
	if (!Number.isFinite(reward)) throw new Error(`${file}: expected one number, got ${JSON.stringify(text)}`);
	return reward;
}

export interface FillResult {
	files: TrialFiles;
	reward: number | null;
	lines: number;
}

/** Write the filled copy for one finished trial. Throws if the raw trace is missing or does not fit the schema. */
export function fillTrial(trialDir: string): FillResult {
	const files = trialFiles(trialDir);
	if (!existsSync(files.raw)) throw new Error(`${files.raw}: no raw trace (did the plugin load? is ROUTER_TRACE_DIR under /logs/agent?)`);
	if (resolve(files.filled) === resolve(files.raw)) throw new Error("the filled copy may not replace the raw trace");
	const reward = readReward(files.reward);
	const filled = fillTrace(readFileSync(files.raw, "utf8"), reward);
	writeFileSync(files.filled, filled, "utf8");
	return { files, reward, lines: filled === "" ? 0 : filled.trimEnd().split("\n").length };
}

function main(argv: string[]): number {
	if (argv.length === 0) {
		console.error("usage: node plugin/src/postrun.ts <trial-dir> [<trial-dir> ...]");
		return 2;
	}
	let failed = 0;
	for (const dir of argv) {
		try {
			const { files, reward, lines } = fillTrial(dir);
			console.log(`${files.filled}: ${lines} line(s), reward ${reward === null ? "null (no reward.txt)" : reward}`);
		} catch (error) {
			failed++;
			console.error(`${dir}: ${(error as Error).message}`);
		}
	}
	return failed === 0 ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	process.exitCode = main(process.argv.slice(2));
}
