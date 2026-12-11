/**
 * Call latencies per model, for the policy's latency_over_target rule.
 */

/** The rule looks at the median of the current model's last this-many calls. */
export const LATENCY_WINDOW = 5;

export function median(values: readonly number[]): number | null {
	if (values.length === 0) return null;
	const sorted = [...values].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Latency of each finished call, kept per model key ("provider/id"), oldest first. */
export class LatencyLog {
	#byModel = new Map<string, number[]>();

	record(model: string, latencyMs: number): void {
		if (!(latencyMs >= 0)) throw new Error(`latency must be a non-negative number, got ${latencyMs}`);
		const calls = this.#byModel.get(model) ?? [];
		calls.push(latencyMs);
		if (calls.length > LATENCY_WINDOW) calls.shift();
		this.#byModel.set(model, calls);
	}

	/** Up to the last LATENCY_WINDOW latencies of `model`, oldest first. */
	recent(model: string): number[] {
		return [...(this.#byModel.get(model) ?? [])];
	}
}
