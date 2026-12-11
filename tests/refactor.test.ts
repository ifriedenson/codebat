import { describe, expect, it } from "vitest";
import {
	applyTextEdits,
	extractFunction,
	extractVariable,
	freeNames,
	RefactorError,
} from "../src/ide/refactor";

const SCRIPT = ["def f():", "    total = a + b", "    return total"].join("\n");

describe("applyTextEdits", () => {
	it("replaces a range", () => {
		const source = "a = 1\nb = a + 2";
		const result = applyTextEdits(source, [
			{ startLine: 2, startColumn: 5, endLine: 2, endColumn: 6, text: "value" },
		]);
		expect(result).toBe("a = 1\nb = value + 2");
	});

	it("inserts a line above another line", () => {
		const result = applyTextEdits("x = 1", [
			{ startLine: 1, startColumn: 1, endLine: 1, endColumn: 1, text: "y = 0\n" },
		]);
		expect(result).toBe("y = 0\nx = 1");
	});

	it("applies two edits on the same line from the bottom up", () => {
		const result = applyTextEdits("total = a + b", [
			{ startLine: 1, startColumn: 1, endLine: 1, endColumn: 1, text: "value = a + b\n" },
			{ startLine: 1, startColumn: 9, endLine: 1, endColumn: 14, text: "value" },
		]);
		expect(result).toBe("value = a + b\ntotal = value");
	});

	it("returns the source unchanged for no edits", () => {
		expect(applyTextEdits("x = 1", [])).toBe("x = 1");
	});
});

describe("extractVariable", () => {
	it("inserts an assignment and replaces the expression", () => {
		const result = extractVariable(
			SCRIPT,
			{ startLine: 2, startColumn: 13, endLine: 2, endColumn: 18 },
			"value",
		);
		expect(result.preview).toBe(
			["def f():", "    value = a + b", "    total = value", "    return total"].join("\n"),
		);
		expect(result.edits).toHaveLength(2);
	});

	it("keeps the indentation of the selected line", () => {
		const result = extractVariable(
			"def f():\n    return a * 2",
			{ startLine: 2, startColumn: 12, endLine: 2, endColumn: 17 },
			"double",
		);
		expect(result.preview).toContain("    double = a * 2");
		expect(result.preview).toContain("    return double");
	});

	it("rejects an empty selection", () => {
		expect(() =>
			extractVariable(SCRIPT, { startLine: 2, startColumn: 5, endLine: 2, endColumn: 5 }, "value"),
		).toThrow(RefactorError);
	});

	it("rejects an invalid or reserved name", () => {
		const selection = { startLine: 2, startColumn: 13, endLine: 2, endColumn: 18 };
		expect(() => extractVariable(SCRIPT, selection, "1value")).toThrow(RefactorError);
		expect(() => extractVariable(SCRIPT, selection, "for")).toThrow(RefactorError);
	});
});

describe("freeNames", () => {
	it("returns names read but not bound in the block", () => {
		expect(freeNames("total = a + b\nprint(total)")).toEqual(["a", "b"]);
	});

	it("ignores strings and comments", () => {
		expect(freeNames('x = "a"  # b')).toEqual([]);
	});

	it("treats function parameters as bound", () => {
		expect(freeNames("def f(x):\n    return x + y")).toEqual(["y"]);
	});

	it("ignores a module path and an attribute", () => {
		expect(freeNames("import numpy as np\nprint(np.zeros(2))")).toEqual([]);
	});

	it("skips builtins and keywords", () => {
		expect(freeNames("if len(items) > 0:\n    print(items)")).toEqual(["items"]);
	});
});

describe("extractFunction", () => {
	it("moves the block into a function and calls it", () => {
		const source = [
			"def main():",
			"    data = load()",
			"    result = transform(data)",
			"    print(result)",
		].join("\n");
		const result = extractFunction(
			source,
			{ startLine: 2, startColumn: 1, endLine: 4, endColumn: 18 },
			"step",
		);
		expect(result.preview).toContain("    def step(load, transform):");
		expect(result.preview).toContain("        data = load()");
		expect(result.preview).toContain("step(load, transform)");
		expect(result.edits).toHaveLength(2);
	});

	it("keeps the call indented", () => {
		const source = [
			"def main():",
			"    data = load()",
			"    result = transform(data)",
			"    print(result)",
		].join("\n");
		const result = extractFunction(
			source,
			{ startLine: 2, startColumn: 1, endLine: 4, endColumn: 18 },
			"step",
		);
		expect(result.preview).toContain("    step(load, transform)");
	});

	it("rejects a single-line selection", () => {
		expect(() =>
			extractFunction(SCRIPT, { startLine: 2, startColumn: 1, endLine: 2, endColumn: 20 }, "step"),
		).toThrow(RefactorError);
	});

	it("rejects an empty selection", () => {
		expect(() =>
			extractFunction(SCRIPT, { startLine: 2, startColumn: 1, endLine: 2, endColumn: 1 }, "step"),
		).toThrow(RefactorError);
	});
});
