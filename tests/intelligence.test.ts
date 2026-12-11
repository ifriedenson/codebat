import { describe, expect, it } from "vitest";
import {
	documentSymbols,
	findDefinition,
	findUsages,
	functionDoc,
	hoverMarkdown,
	localCompletions,
	maskPython,
	moduleCompletions,
	outlineRows,
	signatureOf,
} from "../src/ide/intelligence";
import { STDLIB_MODULES } from "../src/ide/vocabulary";

const SOURCE = [
	"import os, sys as system", // 1
	"from math import sqrt as root, pi", // 2
	"", // 3
	"VALUE = 1", // 4
	"", // 5
	"class Model:", // 6
	"    def fit(self, x, y=1):", // 7
	"        return x", // 8
	"", // 9
	"def train(data, *, epochs=3):", // 10
	'    """Train the model.', // 11
	"", // 12
	"    More detail.", // 13
	'    """', // 14
	"    return data", // 15
].join("\n");

describe("maskPython", () => {
	it("blanks strings and comments but keeps the length and newlines", () => {
		const source = 'x = "abc"  # secret\ny = 1\n';
		const masked = maskPython(source);
		expect(masked).toHaveLength(source.length);
		expect(masked).not.toContain("abc");
		expect(masked).not.toContain("secret");
		expect(masked.split("\n")).toHaveLength(source.split("\n").length);
		expect(masked).toContain("x =");
		expect(masked).toContain("y = 1");
	});

	it("handles triple-quoted strings and escaped quotes", () => {
		const source = 'a = """one\ntwo"""\nb = "say \\"hi\\""\nc = 2';
		const masked = maskPython(source);
		expect(masked).not.toContain("one");
		expect(masked).not.toContain("two");
		expect(masked).not.toContain("hi");
		expect(masked).toContain("c = 2");
		expect(masked.split("\n")).toHaveLength(4);
	});

	it("does not treat a hash inside a string as a comment", () => {
		const masked = maskPython('tag = "# TODO"  # real comment');
		expect(masked).not.toContain("TODO");
		expect(masked).not.toContain("real");
	});
});

describe("documentSymbols", () => {
	it("finds imports, variables, classes, methods and functions", () => {
		const symbols = documentSymbols(SOURCE);
		expect(symbols.map((symbol) => symbol.name)).toEqual([
			"os",
			"system",
			"root",
			"pi",
			"VALUE",
			"Model",
			"fit",
			"train",
		]);
		expect(symbols.find((symbol) => symbol.name === "fit")?.kind).toBe("method");
		expect(symbols.find((symbol) => symbol.name === "fit")?.depth).toBe(1);
		expect(symbols.find((symbol) => symbol.name === "train")?.kind).toBe("function");
		expect(symbols.find((symbol) => symbol.name === "VALUE")?.kind).toBe("variable");
		expect(symbols.find((symbol) => symbol.name === "Model")?.kind).toBe("class");
	});

	it("keeps line numbers and signatures", () => {
		const symbols = documentSymbols(SOURCE);
		const train = symbols.find((symbol) => symbol.name === "train");
		expect(train?.line).toBe(10);
		expect(train?.column).toBe(1);
		expect(train?.detail).toBe("def train(data, *, epochs=3)");
		const fit = symbols.find((symbol) => symbol.name === "fit");
		expect(fit?.line).toBe(7);
		expect(fit?.column).toBe(5);
		expect(fit?.detail).toBe("def fit(self, x, y=1)");
	});

	it("ignores definitions inside strings and comments", () => {
		const symbols = documentSymbols('text = "def fake(): pass"\n# def hidden():\nreal = 1');
		expect(symbols.map((symbol) => symbol.name)).toEqual(["text", "real"]);
	});
});

describe("signatureOf", () => {
	it("reads a one-line signature and strips defaults from parameters", () => {
		const signature = signatureOf(SOURCE, "train");
		expect(signature?.label).toBe("train(data, *, epochs=3)");
		expect(signature?.parameters.map((parameter) => parameter.label)).toEqual(["data", "*", "epochs"]);
	});

	it("reads a multi-line signature", () => {
		const source = ["def build(", "    x,", "    y=2,", "):", "    return x"].join("\n");
		const signature = signatureOf(source, "build");
		expect(signature?.label).toBe("build(x, y=2)");
		expect(signature?.parameters.map((parameter) => parameter.label)).toEqual(["x", "y"]);
	});

	it("ignores commas inside a default value", () => {
		const source = "def f(a=(1, 2), b=3):\n    pass";
		const signature = signatureOf(source, "f");
		expect(signature?.parameters.map((parameter) => parameter.label)).toEqual(["a", "b"]);
	});

	it("returns null for an unknown name", () => {
		expect(signatureOf(SOURCE, "missing")).toBeNull();
	});
});

describe("functionDoc", () => {
	it("reads a multi-line docstring", () => {
		expect(functionDoc(SOURCE, "train")).toBe("Train the model.\nMore detail.");
	});

	it("reads a one-line docstring", () => {
		expect(functionDoc('def f():\n    """Short."""\n    pass', "f")).toBe("Short.");
	});

	it("returns null when there is no docstring", () => {
		expect(functionDoc("def f():\n    return 1", "f")).toBeNull();
	});
});

describe("navigation", () => {
	it("finds a function, a method and a variable", () => {
		expect(findDefinition(SOURCE, "train")).toEqual({ line: 10, column: 1 });
		expect(findDefinition(SOURCE, "fit")).toEqual({ line: 7, column: 5 });
		expect(findDefinition(SOURCE, "VALUE")).toEqual({ line: 4, column: 1 });
		expect(findDefinition(SOURCE, "missing")).toBeNull();
	});

	it("finds whole-word usages and ignores strings and comments", () => {
		const source = 'value = 1\nprint(value)  # value\nlabel = "value"';
		const usages = findUsages(source, "value");
		expect(usages).toEqual([
			{ start: { line: 1, column: 1 }, end: { line: 1, column: 6 } },
			{ start: { line: 2, column: 7 }, end: { line: 2, column: 12 } },
		]);
	});

	it("rejects a name that is not an identifier", () => {
		expect(findUsages("a.b = 1", "a.b")).toEqual([]);
	});
});

describe("completion", () => {
	it("offers locals, parameters, keywords, builtins, modules and extras", () => {
		const source = "def train(data):\n    return data";
		const entries = localCompletions(source, 2, ["numpy"]);
		const byLabel = new Map(entries.map((entry) => [entry.label, entry]));
		expect(byLabel.get("train")?.kind).toBe("function");
		expect(byLabel.get("data")?.kind).toBe("parameter");
		expect(byLabel.get("def")?.kind).toBe("keyword");
		expect(byLabel.get("len")?.kind).toBe("builtin");
		expect(byLabel.get("math")?.kind).toBe("module");
		expect(byLabel.get("numpy")?.kind).toBe("local");
	});

	it("does not repeat a name", () => {
		const entries = localCompletions("import math\nmath.pi", 2);
		expect(entries.filter((entry) => entry.label === "math")).toHaveLength(1);
	});

	it("lists every standard library module once", () => {
		const entries = moduleCompletions();
		expect(entries).toHaveLength(STDLIB_MODULES.length);
		expect(entries.every((entry) => entry.kind === "module")).toBe(true);
	});

	it("offers the parameters of a method", () => {
		const source = "class Model:\n    def fit(self, x):\n        return x";
		const entries = localCompletions(source, 3);
		expect(entries.some((entry) => entry.label === "x" && entry.kind === "parameter")).toBe(true);
	});
});

describe("hover and outline", () => {
	it("shows a signature and its docstring", () => {
		const hover = hoverMarkdown(SOURCE, "train");
		expect(hover).toContain("train(data, *, epochs=3)");
		expect(hover).toContain("Train the model.");
	});

	it("shows a class, a module and a builtin", () => {
		expect(hoverMarkdown(SOURCE, "Model")).toContain("class Model:");
		expect(hoverMarkdown(SOURCE, "math")).toContain("Mathematical functions.");
		expect(hoverMarkdown(SOURCE, "len")).toContain("Python built-in");
		expect(hoverMarkdown(SOURCE, "missing")).toBeNull();
	});

	it("maps symbols to outline rows", () => {
		const rows = outlineRows(SOURCE);
		expect(rows.map((row) => row.label)).toContain("train");
		expect(rows.find((row) => row.label === "fit")?.depth).toBe(1);
	});
});
