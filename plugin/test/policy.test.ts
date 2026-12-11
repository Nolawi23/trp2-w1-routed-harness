import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import YAML from "yaml";
import { yamlParserFromPi } from "../src/pi-yaml.ts";
import { loadPolicyFile, maxTier, parsePolicy, PolicyError, requireModel } from "../src/policy.ts";
import { EXAMPLE, FIXTURE, POLICY, fixtureData, fixtureText, loadFixture, loadVariant, parseYaml, SMALL } from "./helpers.ts";

/** Expect the loader to refuse `text`, naming `key`, with `fragment` in the message. */
function expectRefusal(text: string, key: string, fragment: string): PolicyError {
	let caught: unknown;
	try {
		parsePolicy(text, parseYaml);
	} catch (error) {
		caught = error;
	}
	assert.ok(caught instanceof PolicyError, `expected a PolicyError, got ${String(caught)}`);
	const keys = caught.problems.map((p) => p.key);
	assert.ok(keys.includes(key), `expected a problem for key "${key}", got ${JSON.stringify(keys)}`);
	assert.ok(caught.message.includes(fragment), `expected "${fragment}" in:\n${caught.message}`);
	return caught;
}

/** The problems PolicyError reports for `text`. */
function refusalProblems(text: string) {
	try {
		parsePolicy(text, parseYaml);
	} catch (error) {
		if (error instanceof PolicyError) return error.problems;
		throw error;
	}
	assert.fail("expected the policy to be refused");
}

const mutate = (change: (data: Record<string, any>) => void): string => {
	const data = fixtureData();
	change(data);
	return YAML.stringify(data);
};

describe("policy loader accepts", () => {
	test("the example policy in policy/policy.example.yaml", () => {
		const policy = loadPolicyFile(EXAMPLE, parseYaml);
		assert.equal(policy.version, 1);
		assert.equal(maxTier(policy), 3);
	});

	test("the run policy in policy/policy.yaml: two tiers, price-ordered, with rpm limits", () => {
		const policy = loadPolicyFile(POLICY, parseYaml);
		assert.equal(policy.version, 5, "version 5: frozen for the held-out runs");
		assert.deepEqual(policy.models[0].price_per_mtok_usd, { input: 0.025, cached_input: 0.005, cache_write: 0.025, output: 0.1 });
		assert.deepEqual(
			policy.models.map((m) => m.requires_thought_signatures),
			[false, true],
		);
		assert.deepEqual(
			policy.models.map((m) => [m.tier, m.rpm]),
			[
				[1, 20],
				[2, 15],
			],
		);
		assert.equal(maxTier(policy), 2);
		assert.deepEqual(policy.floors.map((f) => f.min_tier), [2, 2]);
		assert.deepEqual(
			policy.models.map((m) => m.daily_quota),
			[{ group: "openrouter_free", limit: 50 }, null],
			"only Lightning (tier 1) has a guarded daily cap",
		);
		assert.equal(policy.quota_guard_min_remaining, 25);
	});

	test("the test fixture, deep-frozen", () => {
		const policy = loadFixture();
		assert.ok(Object.isFrozen(policy));
		assert.ok(Object.isFrozen(policy.models[0].price_per_mtok_usd));
		assert.throws(() => {
			(policy as any).cost_ceiling_per_task_usd = 1e9;
		}, TypeError);
	});

	test("YAML read through Pi's parseFrontmatter the same as through yaml.parse", () => {
		// Mirrors Pi 1.8.0 dist/utils/frontmatter.js:4-25: the YAML between a leading "---" and the next "\n---".
		const piParseFrontmatter = (content: string) => {
			const end = content.indexOf("\n---", 3);
			return { frontmatter: YAML.parse(content.slice(4, end)) ?? {}, body: content.slice(end + 4).trim() };
		};
		const text = readFileSync(EXAMPLE, "utf8");
		assert.deepEqual(parsePolicy(text, yamlParserFromPi(piParseFrontmatter)), parsePolicy(text, parseYaml));
	});
});

describe("policy loader refuses", () => {
	test("a missing top-level key", () => {
		expectRefusal(mutate((d) => delete d.floors), "floors", 'missing key "floors"');
	});

	test("a missing nested key", () => {
		expectRefusal(
			mutate((d) => delete d.models[1].price_per_mtok_usd.cache_write),
			"models[1].price_per_mtok_usd.cache_write",
			'missing key "models[1].price_per_mtok_usd.cache_write"',
		);
	});

	test("a misspelled key, suggesting the right one", () => {
		const error = expectRefusal(
			mutate((d) => {
				d.models[0].teir = d.models[0].tier;
				delete d.models[0].tier;
			}),
			"models[0].teir",
			'unknown key "models[0].teir" (did you mean "models[0].tier"?)',
		);
		assert.ok(error.message.includes('missing key "models[0].tier"'));
	});

	test("a misspelled top-level key", () => {
		expectRefusal(
			mutate((d) => {
				d.cost_cieling_per_task_usd = d.cost_ceiling_per_task_usd;
				delete d.cost_ceiling_per_task_usd;
			}),
			"cost_cieling_per_task_usd",
			'(did you mean "cost_ceiling_per_task_usd"?)',
		);
	});

	test("an unknown key: there is no default tier to set", () => {
		expectRefusal(
			mutate((d) => {
				d.default_tier = 1;
			}),
			"default_tier",
			'unknown key "default_tier"',
		);
	});

	test("an unknown nested key", () => {
		expectRefusal(
			mutate((d) => {
				d.no_switch.max_switches_per_task = 3;
			}),
			"no_switch.max_switches_per_task",
			'unknown key "no_switch.max_switches_per_task"',
		);
	});

	test("a value of the wrong type", () => {
		expectRefusal(
			mutate((d) => {
				d.models[2].tier = "3";
			}),
			"models[2].tier",
			'"models[2].tier" must be an integer >= 1, got string "3"',
		);
	});

	test("an empty value", () => {
		expectRefusal(fixtureText().replace("latency_target_ms: 30000", "latency_target_ms:"), "latency_target_ms", "got nothing");
	});

	test("a negative price", () => {
		expectRefusal(
			mutate((d) => {
				d.models[0].price_per_mtok_usd.output = -1;
			}),
			"models[0].price_per_mtok_usd.output",
			"must be a number >= 0",
		);
	});

	test("a confidence above 1", () => {
		expectRefusal(
			mutate((d) => {
				d.no_switch.min_engine_confidence = 1.5;
			}),
			"no_switch.min_engine_confidence",
			"must be a number >= 0 and <= 1",
		);
	});

	test("a version below 1 or not an integer", () => {
		expectRefusal(
			mutate((d) => {
				d.version = 0;
			}),
			"version",
			'"version" must be an integer >= 1',
		);
		expectRefusal(
			mutate((d) => {
				d.version = 1.5;
			}),
			"version",
			'"version" must be an integer >= 1',
		);
	});

	test("an empty model list", () => {
		expectRefusal(
			mutate((d) => {
				d.models = [];
			}),
			"models",
			'"models" must list at least 1 item(s)',
		);
	});

	test("the same model twice", () => {
		expectRefusal(
			mutate((d) => {
				d.models.push({ ...d.models[0] });
			}),
			"models[3].id",
			'repeats model "test/small"',
		);
	});

	test("a model without an rpm limit", () => {
		expectRefusal(
			mutate((d) => {
				delete d.models[0].rpm;
			}),
			"models[0].rpm",
			"rpm",
		);
	});

	test("a model without requires_thought_signatures, or with a non-boolean value", () => {
		expectRefusal(
			mutate((d) => {
				delete d.models[0].requires_thought_signatures;
			}),
			"models[0].requires_thought_signatures",
			"requires_thought_signatures",
		);
		expectRefusal(
			mutate((d) => {
				d.models[1].requires_thought_signatures = "yes";
			}),
			"models[1].requires_thought_signatures",
			"requires_thought_signatures",
		);
	});

	test("a gap in the tiers", () => {
		expectRefusal(
			mutate((d) => {
				d.models = d.models.filter((m: any) => m.tier !== 2);
				d.floors = [];
			}),
			"models",
			"no model in tier 2",
		);
	});

	test("a higher tier with a lower input price than a lower tier", () => {
		expectRefusal(
			mutate((d) => {
				d.models[2].price_per_mtok_usd.input = 2.0; // large (tier 3) below medium (tier 2, 3.0)
			}),
			"models[2].price_per_mtok_usd.input",
			'"models[2]" ("test/large", tier 3) has input price 2, below 3 for "models[1]" ("test/medium", tier 2)',
		);
	});

	test("a higher tier with a lower output price than any lower tier, not just the next one", () => {
		const problems = refusalProblems(
			mutate((d) => {
				d.models[2].price_per_mtok_usd.output = 3.0; // large (tier 3) below small (4.0) and medium (12.0)
			}),
		);
		assert.deepEqual(
			problems.map((p) => p.key),
			["models[2].price_per_mtok_usd.output", "models[2].price_per_mtok_usd.output"],
		);
		assert.match(problems[0].message, /below 4 for "models\[0\]" \("test\/small", tier 1\)/);
		assert.match(problems[1].message, /below 12 for "models\[1\]" \("test\/medium", tier 2\)/);
	});

	test("prices are only compared across tiers: equal prices and same-tier order are allowed", () => {
		assert.doesNotThrow(() =>
			loadVariant((d) => {
				d.models[1].price_per_mtok_usd.input = d.models[0].price_per_mtok_usd.input; // equal across tiers
				d.models.push({ ...structuredClone(d.models[1]), id: "medium-b", price_per_mtok_usd: { input: 3.0, cached_input: 0.1, cache_write: 3.0, output: 12.0 } });
				d.models[1].price_per_mtok_usd.cached_input = 2.9; // cached price is not compared
			}),
		);
	});

	test("a floor above the highest tier", () => {
		expectRefusal(
			mutate((d) => {
				d.floors[0].min_tier = 4;
			}),
			"floors[0].min_tier",
			"the highest model tier is 3",
		);
	});

	test("a floor glob with unsupported syntax", () => {
		expectRefusal(
			mutate((d) => {
				d.floors[1].glob = "{auth,login}/**";
			}),
			"floors[1].glob",
			"not supported",
		);
	});

	test("the same key twice in the YAML", () => {
		expectRefusal(`${fixtureText()}\nlatency_target_ms: 1\n`, "", "not valid YAML");
	});

	test("a document that is not a mapping", () => {
		expectRefusal("- version: 1\n", "", '"the policy" must be a mapping, got a list');
	});

	test("a missing policy file", () => {
		assert.throws(() => loadPolicyFile(`${FIXTURE}.missing`, parseYaml), (error: unknown) => {
			return error instanceof PolicyError && error.message.includes("cannot read policy file");
		});
	});

	test("a '---' line when read through Pi's frontmatter parser", () => {
		const parse = yamlParserFromPi(() => {
			throw new Error("must not be reached");
		});
		assert.throws(() => parsePolicy(`---\n${fixtureText()}`, parse), /line 1 starts with "---"/);
	});
});

describe("lookups", () => {
	test("a model the policy does not list has no tier", () => {
		const policy = loadFixture();
		assert.equal(requireModel(policy, SMALL).tier, 1);
		assert.throws(
			() => requireModel(policy, { provider: "test", id: "unlisted" }),
			/"test\/unlisted" is not in the policy, and the policy has no default tier/,
		);
	});
});
