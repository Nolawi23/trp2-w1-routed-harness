import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { globMatches, globProblem, repoRelative } from "../src/glob.ts";

describe("globMatches", () => {
	test("**/ matches any depth, including none", () => {
		assert.ok(globMatches("**/auth/**", "auth/login.py"));
		assert.ok(globMatches("**/auth/**", "django/contrib/auth/models.py"));
		assert.ok(!globMatches("**/auth/**", "authx/login.py"));
		assert.ok(!globMatches("**/auth/**", "oauth/login.py"));
	});

	test("a glob without a leading ** is anchored at the working directory", () => {
		assert.ok(globMatches("payments/**", "payments/a/b.py"));
		assert.ok(!globMatches("payments/**", "src/payments/a.py"));
	});

	test("* and ? stay within one segment; other characters are literal", () => {
		assert.ok(globMatches("*.py", "setup.py"));
		assert.ok(!globMatches("*.py", "src/setup.py"));
		assert.ok(globMatches("src/?.py", "src/a.py"));
		assert.ok(!globMatches("a.b", "axb"));
		assert.ok(globMatches("a/**/b.py", "a/b.py"));
		assert.ok(globMatches("a/**/b.py", "a/x/y/b.py"));
	});
});

describe("globProblem", () => {
	test("refuses syntax the matcher does not support", () => {
		assert.equal(globProblem("**/auth/**"), null);
		assert.match(globProblem("{a,b}/**") ?? "", /not supported/);
		assert.match(globProblem("[ab]/x") ?? "", /not supported/);
		assert.match(globProblem("!auth/**") ?? "", /negation/);
		assert.match(globProblem("/abs/**") ?? "", /relative/);
		assert.match(globProblem("a**/b") ?? "", /whole segment/);
		assert.match(globProblem("a//b") ?? "", /empty path segment/);
	});
});

describe("repoRelative", () => {
	test("tool paths become working-directory paths; outside paths stay absolute", () => {
		assert.equal(repoRelative("/work/repo/src/auth/x.py", "/work/repo"), "src/auth/x.py");
		assert.equal(repoRelative("./src/../lib/y.py", "/work/repo"), "lib/y.py");
		assert.equal(repoRelative("/etc/passwd", "/work/repo"), "/etc/passwd");
	});
});
