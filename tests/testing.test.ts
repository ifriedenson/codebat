import { describe, expect, it } from "vitest";
import {
	parsePytestJson,
	pytestLocation,
	summarize,
	emptyTestSummary,
} from "../src/ide/testing";

const REPORT = JSON.stringify({
	duration: 0.42,
	tests: [
		{ nodeid: "tests/test_math.py::test_add", outcome: "passed", duration: 0.01 },
		{
			nodeid: "tests/test_math.py::test_div",
			outcome: "failed",
			duration: 0.02,
			call: {
				duration: 0.02,
				crash: { message: "tests/test_math.py:8: in test_div\nE ZeroDivisionError: division by zero" },
			},
		},
		{ nodeid: "tests/test_math.py::test_skip", outcome: "skipped", duration: 0 },
		{
			nodeid: "tests/test_math.py::test_setup",
			outcome: "error",
			duration: 0.03,
			call: { longrepr: 'File "/vault/tests/test_math.py", line 12, in test_setup' },
		},
		{ nodeid: "tests/test_math.py::test_ok_xfail", outcome: "xfailed" },
	],
});

describe("parsePytestJson", () => {
	it("reads a pytest-json-report document", () => {
		const summary = parsePytestJson(REPORT);
		expect(summary.total).toBe(5);
		expect(summary.passed).toBe(1);
		expect(summary.failed).toBe(1);
		expect(summary.errors).toBe(1);
		expect(summary.skipped).toBe(2);
		expect(summary.durationMs).toBe(420);
	});

	it("keeps the failure line and message for a click", () => {
		const test = parsePytestJson(REPORT).cases.find((item) => item.name === "test_div");
		expect(test?.file).toBe("tests/test_math.py");
		expect(test?.line).toBe(8);
		expect(test?.message).toContain("ZeroDivisionError");
	});

	it("finds a line in an error traceback", () => {
		const test = parsePytestJson(REPORT).cases.find((item) => item.name === "test_setup");
		expect(test?.outcome).toBe("error");
		expect(test?.line).toBe(12);
	});

	it("matches each case's node id", () => {
		const summary = parsePytestJson(REPORT);
		expect(summary.cases[0].nodeId).toBe("tests/test_math.py::test_add");
		expect(summary.cases[0].name).toBe("test_add");
		expect(summary.cases[0].durationMs).toBe(10);
	});

	it("reads a flat results document", () => {
		const summary = parsePytestJson(
			JSON.stringify({
				results: [
					{ name: "test_a", status: "PASSED", duration_ms: 5 },
					{ name: "test_b", status: "FAIL", duration: 0.5, message: "assert 1 == 2" },
				],
			}),
		);
		expect(summary.total).toBe(2);
		expect(summary.passed).toBe(1);
		expect(summary.failed).toBe(1);
		expect(summary.cases[1].message).toBe("assert 1 == 2");
		expect(summary.cases[1].durationMs).toBe(500);
	});

	it("falls back to the summary counts when there are no cases", () => {
		const summary = parsePytestJson(
			JSON.stringify({ summary: { total: 3, passed: 2, failed: 1 }, duration: 1.5 }),
		);
		expect(summary.cases).toHaveLength(0);
		expect(summary.total).toBe(3);
		expect(summary.passed).toBe(2);
		expect(summary.failed).toBe(1);
		expect(summary.durationMs).toBe(1500);
	});

	it("returns an empty summary for broken or empty JSON", () => {
		for (const text of ["", "not json", "[]", "{}"]) {
			const summary = parsePytestJson(text);
			expect(summary.total).toBe(0);
			expect(summary.cases).toEqual([]);
			expect(summary.raw).toBe(text);
		}
	});
});

describe("pytestLocation", () => {
	it("prefers the file the case belongs to", () => {
		const message = [
			'File "/other/helpers.py", line 3, in helper',
			"tests/test_api.py:21: in test_call",
		].join("\n");
		expect(pytestLocation(message, "/vault/tests/test_api.py")).toBe(21);
	});

	it("reads CPython tracebacks", () => {
		expect(pytestLocation('File "/vault/a.py", line 14, in work', "a.py")).toBe(14);
	});

	it("returns null when there is no location", () => {
		expect(pytestLocation("", "a.py")).toBeNull();
		expect(pytestLocation("assert 1 == 2", "a.py")).toBeNull();
	});

	it("uses the first location as a fallback", () => {
		expect(pytestLocation("helpers.py:7: in helper", "a.py")).toBe(7);
	});
});

describe("summarize", () => {
	it("describes a run in words", () => {
		expect(summarize(parsePytestJson(REPORT))).toBe(
			"1 passed · 1 failed · 1 error · 2 skipped · 0.42 s",
		);
	});

	it("handles no tests and a single error", () => {
		expect(summarize(emptyTestSummary())).toBe("No tests ran.");
		expect(
			summarize({
				total: 1,
				passed: 0,
				failed: 0,
				errors: 1,
				skipped: 0,
				durationMs: 0,
				cases: [],
				raw: "",
			}),
		).toBe("1 error");
	});
});
