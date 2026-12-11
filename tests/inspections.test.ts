import { describe, expect, it } from "vitest";
import { inspectPython, type Diagnostic } from "../src/ide/inspections";

function codes(source: string, options?: { maxLineLength?: number }): string[] {
	return inspectPython(source, options).map((diagnostic) => diagnostic.code);
}

function one(source: string, code: string): Diagnostic {
	const diagnostic = inspectPython(source).find((item) => item.code === code);
	if (!diagnostic) throw new Error(`No ${code} diagnostic in: ${source}`);
	return diagnostic;
}

describe("inspectPython", () => {
	it("returns nothing for an empty file", () => {
		expect(inspectPython("")).toEqual([]);
	});

	it("accepts ordinary machine-learning code", () => {
		const source = [
			"import pandas as pd",
			"",
			"",
			"def load(path):",
			"    frame = pd.read_csv(path)",
			'    frame["total"] = frame["a"] + frame["b"]',
			"    return frame",
			"",
			"",
			'if __name__ == "__main__":',
			'    print(load("data.csv").shape)',
			"",
		].join("\n");
		expect(inspectPython(source)).toEqual([]);
	});

	it("reports a name that the file never binds", () => {
		const source = ["def run():", "    return missing + 1", ""].join("\n");
		const diagnostic = one(source, "undefined-name");
		expect(diagnostic.severity).toBe("error");
		expect(diagnostic.line).toBe(2);
		expect(diagnostic.column).toBe(12);
		expect(diagnostic.endColumn).toBe(19);
		expect(diagnostic.message).toBe('Name "missing" is not defined.');
	});

	it("reports an undefined name once", () => {
		expect(codes("print(missing, missing)\n")).toEqual(["undefined-name"]);
	});

	it("does not report attributes, keyword arguments or bound names", () => {
		const source = [
			"import numpy as np",
			"",
			"",
			"def scale(items, factor=2):",
			"    result = [item * factor for item in items]",
			"    array = np.array(result)",
			"    file = open(path)",
			"    with file as handle:",
			"        handle.read()",
			"    return array",
			"",
			"",
			"print(scale([1, 2], factor=3, extra=4))",
			"",
		].join("\n");
		const found = inspectPython(source);
		expect(found.filter((item) => item.code === "undefined-name").map((item) => item.message)).toEqual(
			['Name "path" is not defined.'],
		);
	});

	it("binds names from except, with and unpacking", () => {
		const source = [
			"with open(\"x\") as handle:",
			"    text = handle.read()",
			"try:",
			"    number = int(text)",
			"except ValueError as error:",
			"    print(error)",
			"for left, right in [(1, 2)]:",
			"    print(left, right, number)",
			"",
		].join("\n");
		expect(codes(source)).toEqual([]);
	});

	it("binds a walrus target and a lambda parameter", () => {
		const source = [
			"if (count := 10) > 0:",
			"    print(count)",
			"double = lambda value: value * 2",
			"print(double(2))",
			"",
		].join("\n");
		expect(codes(source)).toEqual([]);
	});

	it("stops reporting undefined names after a star import", () => {
		expect(codes("from math import *\n\nprint(sqrt(4))\n")).toEqual([]);
	});

	it("reports an unused import with a line-removal fix", () => {
		const source = ["import os", "", "", 'print("hi")', ""].join("\n");
		const diagnostic = one(source, "unused-import");
		expect(diagnostic.line).toBe(1);
		expect(diagnostic.column).toBe(8);
		expect(diagnostic.fix?.edits).toEqual([
			{ line: 1, startColumn: 1, endColumn: 10, text: "" },
		]);
	});

	it("keeps the import line when another name on it is used", () => {
		const source = ["import os, sys", "", "", "print(sys.version)", ""].join("\n");
		const diagnostics = inspectPython(source);
		expect(diagnostics.map((item) => item.code)).toEqual(["unused-import"]);
		expect(diagnostics[0].fix).toBeUndefined();
	});

	it("honours # noqa and __all__", () => {
		expect(codes("import os  # noqa\n")).toEqual([]);
		expect(codes('import os\n\n__all__ = ["os"]\n')).toEqual([]);
	});

	it("does not report a used import or a __future__ import", () => {
		const source = [
			"from __future__ import annotations",
			"",
			"import os",
			"",
			"print(os.name)",
			"",
		].join("\n");
		expect(codes(source)).toEqual([]);
	});

	it("reports a shadowed built-in assignment and parameter", () => {
		expect(codes("id = 4\n")).toEqual(["shadow-builtin"]);
		const source = ["def summarize(list):", "    return len(list)", ""].join("\n");
		const diagnostic = one(source, "shadow-builtin");
		expect(diagnostic.line).toBe(1);
		expect(diagnostic.column).toBe(15);
		expect(diagnostic.message).toBe('Shadows the built-in name "list".');
	});

	it("reports trailing whitespace and removes it", () => {
		const diagnostic = one("x = 1   \n", "trailing-whitespace");
		expect(diagnostic.fix?.edits[0]).toEqual({
			line: 1,
			startColumn: 6,
			endColumn: 9,
			text: "",
		});
	});

	it("reports tabs in indentation and replaces them", () => {
		const diagnostic = one("def f():\n\treturn 1\n", "indent-tabs");
		expect(diagnostic.line).toBe(2);
		expect(diagnostic.fix?.edits[0]).toEqual({
			line: 2,
			startColumn: 1,
			endColumn: 2,
			text: "    ",
		});
	});

	it("reports a long line at the limit", () => {
		const source = `x = "${"a".repeat(90)}"\n`;
		expect(codes(source)).toEqual(["line-too-long"]);
		const diagnostic = one(source, "line-too-long");
		expect(diagnostic.column).toBe(80);
		expect(diagnostic.endColumn).toBe(97);
		expect(codes(source, { maxLineLength: 40 })).toEqual(["line-too-long"]);
	});

	it("reports == None and != None with fixes on both sides", () => {
		const forward = one("value = 1\nif value == None:\n    pass\n", "none-comparison");
		expect(forward.column).toBe(10);
		expect(forward.fix?.edits[0]).toEqual({
			line: 2,
			startColumn: 10,
			endColumn: 12,
			text: "is",
		});

		const backward = one("value = 1\nif None != value:\n    pass\n", "none-comparison");
		expect(backward.column).toBe(9);
		expect(backward.fix?.edits[0]).toEqual({
			line: 2,
			startColumn: 9,
			endColumn: 11,
			text: "is not",
		});
	});

	it("reports a bare except", () => {
		const source = ["try:", "    value = 1", "except:", "    pass", ""].join("\n");
		expect(codes(source)).toEqual(["bare-except"]);
	});

	it("reports a missing space after a comma and inserts one", () => {
		const diagnostic = one("values = [1,2]\n", "missing-comma-space");
		expect(diagnostic.column).toBe(13);
		expect(diagnostic.fix?.edits[0]).toEqual({
			line: 1,
			startColumn: 13,
			endColumn: 13,
			text: " ",
		});
	});

	it("reports missing blank lines before a top-level definition", () => {
		const source = ["def a():", "    pass", "def b():", "    pass", ""].join("\n");
		const diagnostics = inspectPython(source);
		expect(diagnostics.map((item) => item.code)).toEqual(["e302"]);
		expect(diagnostics[0].line).toBe(3);
		expect(diagnostics[0].message).toBe(
			"Expected 2 blank lines before a top-level definition, found 0.",
		);
	});

	it("puts the blank-line warning on a decorator, once", () => {
		const source = [
			"def a():",
			"    pass",
			"",
			"@staticmethod",
			"def b():",
			"    pass",
			"",
		].join("\n");
		const diagnostics = inspectPython(source).filter((item) => item.code === "e302");
		expect(diagnostics).toHaveLength(1);
		expect(diagnostics[0].line).toBe(4);
	});

	it("accepts two blank lines", () => {
		const source = ["def a():", "    pass", "", "", "def b():", "    pass", ""].join("\n");
		expect(codes(source)).toEqual([]);
	});

	it("ignores markers inside strings and comments", () => {
		const source = ['value = "missing == None"', "# missing == None and more", ""].join("\n");
		expect(codes(source)).toEqual([]);
	});

	it("does not flag property access or a class body", () => {
		const source = [
			"class Item:",
			"    value = 0",
			"",
			"    @property",
			"    def doubled(self):",
			"        return self.value * 2",
			"",
		].join("\n");
		expect(codes(source)).toEqual([]);
	});

	it("binds comprehension variables", () => {
		const source = [
			"items = [1, 2]",
			"doubled = [x * 2 for x in items if x > 1]",
			"",
		].join("\n");
		expect(codes(source)).toEqual([]);
	});

	it("reports a column that starts at one", () => {
		const diagnostic = one("print(missing)\n", "undefined-name");
		expect(diagnostic.column).toBe(7);
		expect(diagnostic.endColumn).toBe(14);
	});
});
