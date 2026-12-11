import { describe, expect, it } from "vitest";
import {
	NotebookError,
	isNotebookPath,
	notebookToScript,
	parseNotebook,
	scriptToNotebook,
	type NotebookDocument,
} from "../src/ide/notebook";

function notebook(cells: Array<Record<string, unknown>>): string {
	return JSON.stringify({ nbformat: 4, nbformat_minor: 5, metadata: {}, cells });
}

function code(source: string | string[], outputs: unknown[] = []): Record<string, unknown> {
	return { cell_type: "code", source, metadata: {}, outputs, execution_count: null };
}

describe("isNotebookPath", () => {
	it("accepts .ipynb in any case and rejects scripts", () => {
		expect(isNotebookPath("analysis.ipynb")).toBe(true);
		expect(isNotebookPath("deep/Notebook.IPYNB")).toBe(true);
		expect(isNotebookPath("analysis.py")).toBe(false);
		expect(isNotebookPath("notes.ipynb.md")).toBe(false);
	});
});

describe("parseNotebook", () => {
	it("reads string and list sources and joins them", () => {
		const doc = parseNotebook(
			notebook([
				code("print('a')"),
				code(["x = 1", "\n", "y = 2"]),
				{ cell_type: "markdown", source: ["# Title", "\n", "Text"], metadata: {} },
			]),
		);
		expect(doc.cells.map((cell) => cell.kind)).toEqual(["code", "code", "markdown"]);
		expect(doc.cells[1].source).toBe("x = 1\ny = 2");
		expect(doc.cells[2].source).toBe("# Title\nText");
	});

	it("reads stdout, results and images", () => {
		const doc = parseNotebook(
			notebook([
				code("x", [
					{ output_type: "stream", name: "stdout", text: ["hello", "\n"] },
					{
						output_type: "execute_result",
						data: { "text/plain": ["6"], "image/png": "iVBORw0KGgo=" },
						metadata: {},
						execution_count: 1,
					},
					{ output_type: "display_data", data: { "image/png": ["abc", "def"] }, metadata: {} },
				]),
			]),
		);
		expect(doc.cells[0].outputs).toEqual([
			{ text: "hello\n" },
			{ text: "6", images: ["iVBORw0KGgo="] },
			{ images: ["abcdef"] },
		]);
	});

	it("reads an error output as text", () => {
		const doc = parseNotebook(
			notebook([
				code("1/0", [
					{ output_type: "error", ename: "ZeroDivisionError", evalue: "division by zero", traceback: [] },
				]),
			]),
		);
		expect(doc.cells[0].outputs[0].error).toBe("ZeroDivisionError: division by zero");
	});

	it("drops outputs of markdown cells", () => {
		const doc = parseNotebook(
			notebook([{ cell_type: "markdown", source: "hi", metadata: {}, outputs: [{}] }]),
		);
		expect(doc.cells[0].outputs).toEqual([]);
	});

	it("fails clearly on invalid JSON, a missing cells list and a missing source", () => {
		expect(() => parseNotebook("{")).toThrow(NotebookError);
		expect(() => parseNotebook("{}")).toThrow(/cells/);
		expect(() => parseNotebook(notebook([{ cell_type: "code" }]))).toThrow(/source/);
	});

	it("handles an empty notebook", () => {
		expect(parseNotebook(notebook([])).cells).toEqual([]);
	});

	it("accepts Windows line endings", () => {
		const doc = parseNotebook(notebook([code("a = 1\r\nb = 2")]));
		expect(doc.cells[0].source).toBe("a = 1\nb = 2");
	});
});

describe("notebookToScript", () => {
	it("writes markers and comments markdown and raw cells", () => {
		const doc: NotebookDocument = {
			cells: [
				{ kind: "code", source: "x = 1", outputs: [] },
				{ kind: "markdown", source: "# Title\n\nText", outputs: [] },
				{ kind: "raw", source: "a\nb", outputs: [] },
			],
		};
		expect(notebookToScript(doc)).toBe(
			["# %%", "x = 1", "# %% [markdown]", "# # Title", "#", "# Text", "# %% [raw]", "# a", "# b"].join("\n"),
		);
	});

	it("keeps one marker per cell and no trailing newline", () => {
		const script = notebookToScript({
			cells: [
				{ kind: "code", source: "a", outputs: [] },
				{ kind: "code", source: "b", outputs: [] },
			],
		});
		expect(script.split("\n")).toEqual(["# %%", "a", "# %%", "b"]);
	});
});

describe("scriptToNotebook", () => {
	it("creates a valid nbformat 4.5 notebook with one cell per region", () => {
		const text = scriptToNotebook("# %%\nx = 1\n# %% [markdown]\n# Title\n# %%\ny = 2", {});
		const parsed = JSON.parse(text);
		expect(parsed.nbformat).toBe(4);
		expect(parsed.nbformat_minor).toBe(5);
		expect(parsed.cells).toHaveLength(3);
		expect(parsed.cells.map((cell: { cell_type: string }) => cell.cell_type)).toEqual([
			"code",
			"markdown",
			"code",
		]);
		expect(parsed.cells[1].source).toBe("Title");
		expect(parsed.cells[0].execution_count).toBeNull();
		expect(parsed.cells[0].outputs).toEqual([]);
	});

	it("writes text, image and error outputs for the matching cell index", () => {
		const text = scriptToNotebook("# %%\na\n# %%\nb", {
			1: { text: "out\n", images: ["png"], error: "boom" },
		});
		const parsed = JSON.parse(text);
		expect(parsed.cells[0].outputs).toEqual([]);
		expect(parsed.cells[1].execution_count).toBe(1);
		expect(parsed.cells[1].outputs).toEqual([
			{ output_type: "stream", name: "stdout", text: "out\n" },
			{
				output_type: "display_data",
				data: { "image/png": "png", "text/plain": "<Figure>" },
				metadata: {},
			},
			{ output_type: "error", ename: "Error", evalue: "boom", traceback: [] },
		]);
	});

	it("keeps a script without markers as one code cell", () => {
		const parsed = JSON.parse(scriptToNotebook("print(1)\nprint(2)", {}));
		expect(parsed.cells).toHaveLength(1);
		expect(parsed.cells[0].source).toBe("print(1)\nprint(2)");
	});

	it("handles an empty script", () => {
		const parsed = JSON.parse(scriptToNotebook("", {}));
		expect(parsed.cells).toHaveLength(1);
		expect(parsed.cells[0].source).toBe("");
	});
});

describe("round trip", () => {
	it("keeps cell kinds and sources", () => {
		const original: NotebookDocument = {
			cells: [
				{ kind: "code", source: "import pandas as pd\ndf = pd.DataFrame()", outputs: [] },
				{ kind: "markdown", source: "# Notes\n\nSome text", outputs: [] },
				{ kind: "raw", source: "raw text\nsecond line", outputs: [] },
				{ kind: "code", source: "", outputs: [] },
				{ kind: "code", source: "# a comment\nprint(1)", outputs: [] },
			],
		};
		const back = parseNotebook(scriptToNotebook(notebookToScript(original), {}));
		expect(back.cells.map((cell) => cell.kind)).toEqual(original.cells.map((cell) => cell.kind));
		expect(back.cells.map((cell) => cell.source)).toEqual(original.cells.map((cell) => cell.source));
	});

	it("survives Windows line endings in a notebook and saves Unix ones", () => {
		const doc = parseNotebook(notebook([code("a = 1\r\nb = 2")]));
		const script = notebookToScript(doc);
		expect(script).not.toContain("\r");
		expect(parseNotebook(scriptToNotebook(script, {})).cells[0].source).toBe("a = 1\nb = 2");
	});

	it("handles cells that do not end with a newline", () => {
		const doc = parseNotebook(notebook([code("a = 1"), code("b = 2")]));
		const script = notebookToScript(doc);
		expect(script.endsWith("b = 2")).toBe(true);
		const back = parseNotebook(scriptToNotebook(script, {}));
		expect(back.cells.map((cell) => cell.source)).toEqual(["a = 1", "b = 2"]);
	});
});
