/**
 * pytest runs inside Pyodide with a small collector plugin that writes JSON.
 * These helpers turn that JSON into rows for the Tests panel and find the line
 * a failure came from so a click can jump to it.
 */

export interface TestCaseResult {
	nodeId: string;
	name: string;
	file: string;
	line: number | null;
	outcome: "passed" | "failed" | "error" | "skipped";
	durationMs: number;
	message: string;
}

export interface TestRunSummary {
	total: number;
	passed: number;
	failed: number;
	errors: number;
	skipped: number;
	durationMs: number;
	cases: TestCaseResult[];
	raw: string;
}

function asRecord(value: unknown): Record<string, unknown> | null {
	return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function asString(value: unknown): string {
	if (typeof value === "string") return value;
	if (value === null || value === undefined) return "";
	return String(value);
}

function asNumber(value: unknown, fallback: number): number {
	const number = typeof value === "number" ? value : Number(value);
	return Number.isFinite(number) ? number : fallback;
}

function outcomeOf(raw: string): TestCaseResult["outcome"] {
	switch (raw.trim().toLowerCase()) {
		case "passed":
		case "pass":
		case "xpassed":
			return "passed";
		case "failed":
		case "fail":
			return "failed";
		case "error":
			return "error";
		case "skipped":
		case "skip":
		case "xfailed":
			return "skipped";
		default:
			return "failed";
	}
}

function durationMsOf(record: Record<string, unknown>): number {
	const explicit = record.durationMs ?? record.duration_ms;
	if (explicit !== undefined) return Math.max(0, Math.round(asNumber(explicit, 0)));
	// pytest-json-report stores seconds under `duration`.
	const seconds = asNumber(record.duration, -1);
	if (seconds >= 0) return Math.max(0, Math.round(seconds * 1000));
	const call = asRecord(record.call);
	if (call && call.duration !== undefined) {
		return Math.max(0, Math.round(asNumber(call.duration, 0) * 1000));
	}
	return 0;
}

function messageOf(record: Record<string, unknown>): string {
	const direct = record.message ?? record.longrepr ?? record.longreprtext;
	if (typeof direct === "string" && direct.trim()) return direct;
	const call = asRecord(record.call);
	const crash = call ? asRecord(call.crash) : null;
	if (crash && typeof crash.message === "string") return crash.message;
	const longrepr = call ? call.longrepr : null;
	if (typeof longrepr === "string") return longrepr;
	return "";
}

function fileOf(nodeId: string, record: Record<string, unknown>): string {
	const explicit = asString(record.file) || asString(record.path);
	if (explicit) return explicit;
	const file = nodeId.split("::")[0];
	return file && file !== nodeId ? file : "";
}

function testCaseFrom(raw: unknown): TestCaseResult | null {
	const record = asRecord(raw);
	if (!record) return null;
	const nodeId =
		asString(record.nodeid) || asString(record.nodeId) || asString(record.id) || asString(record.name);
	if (!nodeId) return null;
	const message = messageOf(record);
	const file = fileOf(nodeId, record);
	const explicitLine = asNumber(record.line, 0);
	const name = nodeId.includes("::") ? nodeId.slice(nodeId.lastIndexOf("::") + 2) : nodeId;
	return {
		nodeId,
		name: name || nodeId,
		file,
		line: explicitLine > 0 ? explicitLine : pytestLocation(message, file),
		outcome: outcomeOf(asString(record.outcome) || asString(record.status)),
		durationMs: durationMsOf(record),
		message,
	};
}

function casesOf(parsed: unknown): unknown[] {
	if (Array.isArray(parsed)) return parsed;
	const record = asRecord(parsed);
	if (!record) return [];
	for (const key of ["tests", "results", "cases", "testcases"] as const) {
		if (Array.isArray(record[key])) return record[key] as unknown[];
	}
	if (Array.isArray(record.rows)) return record.rows as unknown[];
	return [];
}

export function emptyTestSummary(raw = ""): TestRunSummary {
	return {
		total: 0,
		passed: 0,
		failed: 0,
		errors: 0,
		skipped: 0,
		durationMs: 0,
		cases: [],
		raw,
	};
}

export function parsePytestJson(json: string): TestRunSummary {
	let parsed: unknown;
	try {
		parsed = JSON.parse(json) as unknown;
	} catch {
		return emptyTestSummary(json);
	}

	const cases = casesOf(parsed)
		.map(testCaseFrom)
		.filter((test): test is TestCaseResult => test !== null);

	const record = asRecord(parsed) ?? {};
	const durationMs = Math.max(
		0,
		Math.round(
			asNumber(
				record.durationMs ?? record.duration_ms,
				asNumber(record.duration, -1) >= 0 ? asNumber(record.duration, 0) * 1000 : 0,
			),
		),
	);

	if (cases.length === 0) {
		const summary = asRecord(record.summary) ?? record;
		const total = Math.max(0, Math.round(asNumber(summary.total, 0)));
		if (total > 0) {
			return {
				total,
				passed: Math.max(0, Math.round(asNumber(summary.passed, 0))),
				failed: Math.max(0, Math.round(asNumber(summary.failed, 0))),
				errors: Math.max(0, Math.round(asNumber(summary.errors ?? summary.error, 0))),
				skipped: Math.max(0, Math.round(asNumber(summary.skipped, 0))),
				durationMs,
				cases,
				raw: json,
			};
		}
		return { ...emptyTestSummary(json), durationMs };
	}

	const summary: TestRunSummary = {
		total: cases.length,
		passed: 0,
		failed: 0,
		errors: 0,
		skipped: 0,
		durationMs,
		cases,
		raw: json,
	};
	for (const item of cases) {
		if (item.outcome === "passed") summary.passed++;
		else if (item.outcome === "failed") summary.failed++;
		else if (item.outcome === "error") summary.errors++;
		else summary.skipped++;
	}
	return summary;
}

/**
 * pytest prints `path.py:12: in test_name` for a failure and CPython tracebacks
 * use `File "path.py", line 12`. Prefer a line that mentions this file.
 */
export function pytestLocation(message: string, file: string): number | null {
	if (!message) return null;
	const base = file.split("/").pop() ?? file;
	const candidates: Array<{ file: string; line: number }> = [];

	for (const match of message.matchAll(/([^\s:()]+\.py):(\d+)(?::|\s+in\s)/g)) {
		candidates.push({ file: match[1], line: Number(match[2]) });
	}
	for (const match of message.matchAll(/File "([^"]+)", line (\d+)/g)) {
		candidates.push({ file: match[1], line: Number(match[2]) });
	}

	const matching = base
		? candidates.find((candidate) => {
				const candidateBase = candidate.file.split("/").pop() ?? candidate.file;
				return candidateBase === base;
			})
		: undefined;
	const chosen = matching ?? candidates[0];
	return chosen && Number.isFinite(chosen.line) && chosen.line > 0 ? chosen.line : null;
}

export function summarize(summary: TestRunSummary): string {
	if (summary.total === 0) return "No tests ran.";
	const parts: string[] = [];
	if (summary.passed > 0) parts.push(`${summary.passed} passed`);
	if (summary.failed > 0) parts.push(`${summary.failed} failed`);
	if (summary.errors > 0) parts.push(`${summary.errors} error${summary.errors === 1 ? "" : "s"}`);
	if (summary.skipped > 0) parts.push(`${summary.skipped} skipped`);
	if (summary.durationMs > 0) {
		const seconds = summary.durationMs / 1000;
		parts.push(`${seconds >= 10 ? seconds.toFixed(1) : seconds.toFixed(2)} s`);
	}
	return parts.join(" · ");
}
