import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { isTestCommand, patchRegions, SignalTracker, testResult, type ToolResultLike } from "../src/signals.ts";
import { bash, edit } from "./fake-pi.ts";

const tracker = () => new SignalTracker("/work");
const write = (path: string): ToolResultLike => ({ toolName: "write", input: { path, content: "" }, content: [{ type: "text", text: "ok" }], isError: false });

describe("signals: bash", () => {
	test("exit codes: non-zero or isError counts as a failure; a success resets the run", () => {
		const s = tracker();
		s.onToolResult(bash("make", 2));
		s.onToolResult(bash("make", 1));
		assert.equal(s.snapshot(0).failed_commands_in_a_row, 2);
		// a timeout throws inside Pi's bash tool: isError, no structuredContent
		s.onToolResult({ toolName: "bash", input: { command: "sleep 999" }, content: [{ type: "text", text: "Command timed out" }], isError: true });
		assert.equal(s.snapshot(0).failed_commands_in_a_row, 3);
		s.onToolResult(bash("ls", 0));
		assert.equal(s.snapshot(0).failed_commands_in_a_row, 0);
	});

	test("test commands: pytest, python -m pytest, tox, unittest", () => {
		for (const command of ["pytest -q", "cd app && pytest tests/", "python -m pytest -x", "python3 -m unittest discover", "tox -e py312", "python -m unittest tests.test_x"]) {
			assert.ok(isTestCommand(command), command);
		}
		for (const command of ["ls pytest_cache", "cat pytest.ini", "pip install pytest-cov", "grep unittests_dir x"]) {
			assert.ok(!isTestCommand(command), command);
		}
	});

	test("a test run fails on a non-zero exit or failures in its output; a pass resets the run", () => {
		const s = tracker();
		s.onToolResult(bash("pytest", 0, "=== 1 failed, 3 passed in 0.2s ===")); // exit 0 but output says failed
		s.onToolResult(bash("python -m unittest", 1, "Ran 4 tests in 0.01s\n\nFAILED (failures=1)"));
		assert.equal(s.snapshot(0).failing_test_runs_in_a_row, 2);
		s.onToolResult(bash("pytest", 0, "=== 4 passed in 0.3s ==="));
		assert.equal(s.snapshot(0).failing_test_runs_in_a_row, 0);
	});

	test("a test result is pass/fail plus its summary, timings removed", () => {
		assert.equal(testResult("x\n=== 1 failed, 3 passed in 0.21s ===\n", true), "fail: 1 failed, 3 passed");
		assert.equal(testResult("Ran 4 tests in 0.010s\n\nOK\n", false), "pass: Ran 4 tests OK");
		assert.equal(testResult("boom", true), "fail: (no summary)");
	});
});

describe("signals: edits", () => {
	test("hunk headers give new-file regions", () => {
		assert.deepEqual(patchRegions("a.py", "--- a\n+++ b\n@@ -10,3 +12,4 @@\n x\n@@ -40 +44 @@\n"), [
			{ path: "a.py", start: 12, end: 15 },
			{ path: "a.py", start: 44, end: 44 },
		]);
	});

	test("same_region_edits counts edits overlapping the latest one, and falls back when an edit lands elsewhere", () => {
		const s = tracker();
		s.onToolResult(edit("/work/a.py", "@@ -10,3 +10,3 @@\n"));
		s.onToolResult(edit("/work/a.py", "@@ -12,2 +12,2 @@\n"));
		s.onToolResult(edit("a.py", "@@ -15,1 +15,1 @@\n")); // within REGION_SLACK of 10-12
		assert.equal(s.snapshot(0).same_region_edits, 3);
		s.onToolResult(edit("/work/a.py", "@@ -200,1 +200,1 @@\n"));
		assert.equal(s.snapshot(0).same_region_edits, 1);
		s.onToolResult(edit("/work/b.py", "@@ -10,3 +10,3 @@\n")); // same lines, other file
		assert.equal(s.snapshot(0).same_region_edits, 1);
		s.onToolResult(write("/work/a.py")); // a write covers the whole file
		assert.equal(s.snapshot(0).same_region_edits, 5);
		assert.equal(s.snapshot(0).files_touched, 2);
		assert.deepEqual(s.pathsTouched, ["a.py", "b.py"]);
	});

	test("a failed edit is not counted", () => {
		const s = tracker();
		s.onToolResult({ ...edit("/work/a.py"), isError: true });
		assert.equal(s.snapshot(0).files_touched, 0);
		s.endTurn();
		assert.equal(s.snapshot(0).turns_without_progress, 1);
	});
});

describe("signals: progress", () => {
	test("an edit or a new test result is progress; a repeated test result or plain commands are not", () => {
		const s = tracker();
		s.onToolResult(bash("pytest", 1, "=== 2 failed in 0.1s ==="));
		s.endTurn(); // new test result
		s.onToolResult(edit("/work/a.py"));
		s.endTurn(); // edit
		assert.deepEqual([s.snapshot(0).progress_turns_in_a_row, s.snapshot(0).turns_without_progress], [2, 0]);
		s.onToolResult(bash("pytest", 1, "=== 2 failed in 0.4s ===")); // same result, other timing
		s.endTurn();
		s.onToolResult(bash("ls", 0));
		s.endTurn();
		assert.deepEqual([s.snapshot(0).progress_turns_in_a_row, s.snapshot(0).turns_without_progress], [0, 2]);
		s.onToolResult(bash("pytest", 0, "=== 2 passed in 0.4s ==="));
		s.endTurn();
		assert.deepEqual([s.snapshot(0).progress_turns_in_a_row, s.snapshot(0).turns_without_progress], [1, 0]);
		assert.equal(s.snapshot(123).turn_index, 5);
		assert.equal(s.snapshot(123).prefix_tokens, 123);
	});
});
