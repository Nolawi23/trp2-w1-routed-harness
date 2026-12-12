import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { FakePi, readTrace } from "./fake-pi.ts";
import { FIXTURE } from "./helpers.ts";

// index.ts imports Pi's own module, which only exists inside Pi; point it at a stub.
const STUB = new URL("./stubs/pi-coding-agent.ts", import.meta.url).href;
registerHooks({
	resolve(specifier, context, next) {
		return specifier === "@earendil-works/pi-coding-agent" ? { url: STUB, shortCircuit: true } : next(specifier, context);
	},
});

const ENV_KEYS = ["ROUTER_POLICY", "ROUTER_ENGINE", "ROUTER_TRACE_DIR", "ROUTER_TASK_ID", "ROUTER_OFF"] as const;

async function withEnv<T>(env: Partial<Record<(typeof ENV_KEYS)[number], string>>, run: () => Promise<T>): Promise<T> {
	const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
	for (const k of ENV_KEYS) delete process.env[k];
	Object.assign(process.env, env);
	try {
		return await run();
	} finally {
		for (const k of ENV_KEYS) {
			if (saved[k] === undefined) delete process.env[k];
			else process.env[k] = saved[k];
		}
	}
}

describe("index.ts (the extension factory Pi calls)", () => {
	test("reads the environment, Pi's VERSION and parseFrontmatter, and the engines config next to src/", async () => {
		const dir = mkdtempSync(join(tmpdir(), "index-test-"));
		const { default: factory } = await import("../src/index.ts");
		const pi = new FakePi();
		await withEnv({ ROUTER_POLICY: FIXTURE, ROUTER_ENGINE: "rules", ROUTER_TRACE_DIR: dir, ROUTER_TASK_ID: "t-index" }, async () => factory(pi));
		const [loaded] = readTrace(dir);
		assert.equal(loaded.type, "plugin_loaded");
		assert.equal(loaded.pi_version, "1.8.0-stub");
		assert.equal(loaded.task_id, "t-index");
		assert.ok(pi.handlers.size > 0);
		assert.ok(pi.commands.has("route"), "/route (routing on)");
		assert.ok(pi.tools.has("subtask"), "the subtask tool: index.ts passes its own file for the child's --extension");
	});

	test("throws during load when the environment is incomplete (Pi then exits 1 in print mode)", async () => {
		const dir = mkdtempSync(join(tmpdir(), "index-test-"));
		const { default: factory } = await import("../src/index.ts");
		await withEnv({ ROUTER_TRACE_DIR: dir }, async () => {
			assert.throws(() => factory(new FakePi()), /refused to load/);
		});
		assert.equal(readTrace(dir)[0].type, "load_error");
	});
});
