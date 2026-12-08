import { describe, expect, it } from "vitest";
import {
	describeRuntime,
	formatBytes,
	formatDuration,
	formatProgress,
	formatResult,
	stripAnsi,
	truncateOutput,
} from "../src/core/output";

describe("output formatting", () => {
	it("formats byte sizes", () => {
		expect(formatBytes(0)).toBe("0 B");
		expect(formatBytes(1023)).toBe("1023 B");
		expect(formatBytes(1024)).toBe("1.0 KB");
		expect(formatBytes(10_088_051)).toBe("9.6 MB");
		expect(formatBytes(Number.NaN)).toBe("size unknown");
	});

	it("formats durations", () => {
		expect(formatDuration(42)).toBe("42 ms");
		expect(formatDuration(1500)).toBe("1.50 s");
		expect(formatDuration(65_000)).toBe("1m 5s");
	});

	it("strips ANSI colour codes", () => {
		expect(stripAnsi("\u001b[31merror\u001b[0m")).toBe("error");
	});

	it("prints a result like a REPL", () => {
		expect(formatResult("42\n")).toBe("42");
		expect(formatResult("   ")).toBe("None");
	});

	it("keeps the tail when output is truncated", () => {
		const long = `${"a".repeat(20)}${"b".repeat(5)}`;
		const result = truncateOutput(long, 10);
		expect(result.truncated).toBe(true);
		expect(result.droppedCharacters).toBe(15);
		expect(result.text.endsWith("bbbbb")).toBe(true);
		expect(truncateOutput("short", 10).truncated).toBe(false);
	});

	it("describes the runtime and progress", () => {
		expect(describeRuntime("0.26.4", "3.12.7 (main, Sep 2024)")).toBe("3.12.7 · Pyodide 0.26.4");
		expect(formatProgress(512, 1024)).toBe("50% · 512 B of 1.0 KB");
	});
});
