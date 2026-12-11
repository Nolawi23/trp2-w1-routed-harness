import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
	CacheTracker,
	estimateCall,
	inputTokenEquivalents,
	promptTokens,
	reportedSplit,
	stayVsSwitch,
	steadyStateCall,
} from "../src/estimator.ts";
import { loadPolicyFile, type Policy, requireModel } from "../src/policy.ts";
import { BRIEF, LARGE, loadFixture, parseYaml, SMALL } from "./helpers.ts";

const policy = loadFixture();
const small = requireModel(policy, SMALL); // input 1.0, cached 0.1, write 1.25, output 4.0; min 1000; 300 s
const large = requireModel(policy, LARGE); // input 10, cached 1.0, write 12.5, output 40
const cold = { warm: false, age_s: null, cached_prefix_tokens: 0 };
const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} != ${expected}`);

describe("estimateCall", () => {
	test("a cold call pays the cache-write price on a cacheable prefix", () => {
		const e = estimateCall(small, cold, 10_000, 1_000);
		assert.equal(e.cache_write_tokens, 10_000);
		close(e.usd, (10_000 * 1.25 + 1_000 * 4.0) / 1e6);
	});

	test("a prefix below the minimum is billed at the input price and not cached", () => {
		const e = estimateCall(small, cold, 999, 0);
		assert.equal(e.cache_write_tokens, 0);
		close(e.usd, (999 * 1.0) / 1e6);
	});

	test("a warm call reads the cached prefix and writes only the new tokens", () => {
		const e = estimateCall(small, { warm: true, age_s: 10, cached_prefix_tokens: 8_000 }, 10_000, 0);
		assert.equal(e.cached_tokens, 8_000);
		assert.equal(e.uncached_tokens, 2_000);
		close(e.usd, (8_000 * 0.1 + 2_000 * 1.25) / 1e6);
	});
});

describe("CacheTracker", () => {
	test("warm before the assumed lifetime, cold at it", () => {
		const t = new CacheTracker();
		t.recordCall("s", small, 0, 5_000);
		assert.equal(t.warmth("s", small, 299_999).warm, true);
		assert.equal(t.warmth("s", small, 300_000).warm, false);
		assert.equal(t.warmth("s", large, 1).warm, false, "another model's cache is separate");
	});

	test("a call below the minimum cacheable size leaves nothing cached", () => {
		const t = new CacheTracker();
		t.recordCall("s", small, 0, 500);
		assert.deepEqual(t.warmth("s", small, 1), { warm: false, age_s: 0.001, cached_prefix_tokens: 0 });
	});

	test("a compaction resets the cache of every model in that session only", () => {
		const t = new CacheTracker();
		t.recordCall("s", small, 0, 5_000);
		t.recordCall("s", large, 0, 5_000);
		t.recordCall("other", small, 0, 5_000);
		t.resetSession("s");
		assert.equal(t.warmth("s", small, 1).warm, false);
		assert.equal(t.warmth("s", large, 1).warm, false);
		assert.equal(t.warmth("other", small, 1).warm, true);
	});

	test("a sub-task starts cold and leaves the parent's cache unchanged", () => {
		const t = new CacheTracker();
		t.recordCall("parent", small, 0, 5_000);
		const before = t.entry("parent", small);
		const child = t.startSubtask("parent", "parent/sub-1");
		assert.equal(t.warmth(child, small, 1).warm, false);
		t.recordCall(child, small, 50_000, 9_000);
		t.resetSession(child);
		assert.deepEqual(t.entry("parent", small), before);
		assert.equal(t.warmth("parent", small, 60_000).warm, true);
		assert.throws(() => t.startSubtask("parent", "parent"), /own scope/);
	});
});

describe("stayVsSwitch", () => {
	test("compares the next call on a warm current model with a cold candidate", () => {
		const t = new CacheTracker();
		t.recordCall("s", large, 0, 100_000);
		const r = stayVsSwitch({ tracker: t, scope: "s", current: large, candidate: small, prefixTokens: 100_000, expectedOutputTokens: 1_000, nowMs: 1_000 });
		close(r.stay.usd, (100_000 * 1.0 + 1_000 * 40) / 1e6); // $0.14
		close(r.switch.usd, (100_000 * 1.25 + 1_000 * 4) / 1e6); // $0.129
		assert.ok(r.delta_usd < 0);
		assert.equal(r.payback_calls, 0);
	});

	test("payback is null when the candidate is never cheaper", () => {
		const t = new CacheTracker();
		const r = stayVsSwitch({ tracker: t, scope: "s", current: small, candidate: large, prefixTokens: 10_000, expectedOutputTokens: 100, nowMs: 0 });
		assert.ok(r.delta_usd > 0);
		assert.equal(r.payback_calls, null);
	});

	test("steady state reads the whole prefix from cache", () => {
		close(steadyStateCall(small, 10_000, 0).usd, (10_000 * 0.1) / 1e6);
	});
});

describe("reported usage", () => {
	test("Pi's usage fields give the prompt size and the cached/uncached split", () => {
		const usage = { input: 1_200, cacheRead: 8_000, cacheWrite: 300, output: 450 };
		assert.equal(promptTokens(usage), 9_500);
		assert.deepEqual(reportedSplit(usage), { cached_tokens: 8_000, uncached_tokens: 1_500, cache_write_tokens: 300, output_tokens: 450 });
	});
});

describe("the brief's worked example (item 4)", () => {
	// mid: cache read 0.05x, cache write 1.25x its input price; cheap: 1/5 of mid's prices; dear: 5x.
	const brief = loadPolicyFile(BRIEF, parseYaml);
	const noPremium: Policy = (() => {
		const data = structuredClone(brief) as any;
		for (const m of data.models) m.price_per_mtok_usd.cache_write = m.price_per_mtok_usd.input;
		return data;
	})();
	const pick = (policy: Policy, id: string) => requireModel(policy, { provider: "brief", id });
	const T0 = 1_000_000;

	/** Stay on mid vs switch to `to`, 60,000-token prefix, no output, in mid input-token equivalents. */
	const compare = (policy: Policy, tracker: CacheTracker, to: string, nowMs: number) => {
		const mid = pick(policy, "mid");
		const r = stayVsSwitch({ tracker, scope: "s", current: mid, candidate: pick(policy, to), prefixTokens: 60_000, expectedOutputTokens: 0, nowMs });
		return { ...r, stayEq: inputTokenEquivalents(r.stay.usd, mid), switchEq: inputTokenEquivalents(r.switch.usd, mid) };
	};
	const warmMid = (policy: Policy) => {
		const t = new CacheTracker();
		t.recordUsage("s", pick(policy, "mid"), T0, { input: 0, cacheRead: 60_000, cacheWrite: 0, output: 0 });
		return t;
	};

	test("(a) warm 60k prefix, read 0.05x, write 1.25x, target at 1/5: stay = 3,000, switch = 15,000", () => {
		const r = compare(brief, warmMid(brief), "cheap", T0 + 10_000);
		close(r.stayEq, 3_000);
		close(r.switchEq, 15_000);
		assert.equal(r.stay.warm, true);
		assert.equal(r.switch.warm, false);
	});

	test("(b) the same with no write premium: stay = 3,000, switch = 12,000", () => {
		const r = compare(noPremium, warmMid(noPremium), "cheap", T0 + 10_000);
		close(r.stayEq, 3_000);
		close(r.switchEq, 12_000);
	});

	test("(c) cold cache: switching down costs less than staying, switching up still costs more", () => {
		const idle = T0 + 301_000; // longer than the 300 s lifetime
		const down = compare(brief, warmMid(brief), "cheap", idle);
		const up = compare(brief, warmMid(brief), "dear", idle);
		assert.equal(down.stay.warm, false);
		close(down.stayEq, 75_000); // 60k written at 1.25x
		close(down.switchEq, 15_000);
		assert.ok(down.switch.usd < down.stay.usd);
		close(up.switchEq, 375_000);
		assert.ok(up.switch.usd > up.stay.usd);
	});

	test("(d) a compaction makes stay and switch both cold", () => {
		const t = warmMid(brief);
		t.recordUsage("s", pick(brief, "cheap"), T0, { input: 0, cacheRead: 60_000, cacheWrite: 0, output: 0 });
		assert.equal(compare(brief, t, "cheap", T0 + 10_000).switch.warm, true);
		t.resetSession("s");
		const r = compare(brief, t, "cheap", T0 + 10_000);
		assert.equal(r.stay.warm, false);
		assert.equal(r.switch.warm, false);
		close(r.stayEq, 75_000);
		close(r.switchEq, 15_000);
	});

	test("a prompt below the minimum cacheable size counts as uncached, even on a warm model", () => {
		const r = compare(brief, warmMid(brief), "cheap", T0 + 10_000);
		assert.equal(r.stay.cached_tokens, 60_000);
		const mid = pick(brief, "mid");
		const small = estimateCall(mid, warmMid(brief).warmth("s", mid, T0 + 10_000), 1_000, 0);
		assert.equal(small.cached_tokens, 0);
		assert.equal(small.cache_write_tokens, 0);
		close(inputTokenEquivalents(small.usd, mid), 1_000);
	});

	test("recordUsage takes the prompt size as input + cacheRead + cacheWrite", () => {
		const t = new CacheTracker();
		t.recordUsage("s", pick(brief, "mid"), T0, { input: 1_000, cacheRead: 50_000, cacheWrite: 9_000, output: 700 });
		assert.equal(t.entry("s", pick(brief, "mid"))?.cachedPrefixTokens, 60_000);
	});
});
