/**
 * Request pacing per model, so a run stays under the provider's requests-per-minute limit.
 *
 * Why: Pi 1.8.0 does not retry a quota 429 (pi-ai dist/utils/retry.js:4-28, 261-267: Google's
 * "exceeded your current quota ... billing" text matches the non-retryable patterns), so one 429 ends
 * the run.
 *
 * Rule: requests to the same model start at least 60 / rpm_target seconds apart, where
 * rpm_target = floor(PACING_HEADROOM x the policy's rpm), at least 1. The router reserves the model's
 * next slot in before_provider_request and waits for it there (Pi awaits that hook before the request
 * goes out: dist/core/sdk.js:224-229, pi-ai dist/api/google-generative-ai.js:42).
 *
 * The pacer lives in one Pi process: it paces one trial. Trials running in parallel on the same API key
 * share the provider's limit but not this pacer.
 */

/** Pace at this share of the provider's limit. */
export const PACING_HEADROOM = 0.8;

export const rpmTarget = (rpm: number): number => Math.max(1, Math.floor(PACING_HEADROOM * rpm));

export const spacingMs = (rpm: number): number => 60_000 / rpmTarget(rpm);

export interface Slot {
	/** How long to wait before sending, in ms (0 when the slot is free now). */
	wait_ms: number;
	rpm_target: number;
	spacing_ms: number;
}

export class Pacer {
	#next = new Map<string, number>();

	/** Reserve the next request slot for `model` ("provider/id") at `nowMs`. */
	reserve(model: string, rpm: number, nowMs: number): Slot {
		const spacing = spacingMs(rpm);
		const slot = Math.max(nowMs, this.#next.get(model) ?? nowMs);
		this.#next.set(model, slot + spacing);
		return { wait_ms: slot - nowMs, rpm_target: rpmTarget(rpm), spacing_ms: spacing };
	}
}
