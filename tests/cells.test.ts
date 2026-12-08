import { describe, expect, it } from "vitest";
import { cellAtLine, padForLineNumbers, runnableCells, splitCells } from "../src/core/cells";

const SCRIPT = [
	"import math", // 1
	"", // 2
	"# %% square", // 3
	"def square(x):", // 4
	"    return x * x", // 5
	"", // 6
	"# %% main", // 7
	"print(square(3))", // 8
].join("\n");

describe("splitCells", () => {
	it("treats a script without markers as one cell", () => {
		const cells = splitCells("print(1)\nprint(2)\n\n");
		expect(cells).toHaveLength(1);
		expect(cells[0].label).toBe("File");
		expect(cells[0].source).toBe("print(1)\nprint(2)");
		expect(cells[0].startLine).toBe(1);
		expect(cells[0].endLine).toBe(2);
	});

	it("splits on markers and keeps file line numbers", () => {
		const cells = splitCells(SCRIPT);
		expect(cells.map((cell) => cell.label)).toEqual(["Top of file", "square", "main"]);
		expect(cells[0].source).toBe("import math");
		expect(cells[1].startLine).toBe(4);
		expect(cells[1].endLine).toBe(5);
		expect(cells[1].source).toBe("def square(x):\n    return x * x");
		expect(cells[2].startLine).toBe(8);
		expect(cells[2].source).toBe("print(square(3))");
	});

	it("understands #%% and strips a leading colon in labels", () => {
		const cells = splitCells("#%%: setup\nx = 1");
		expect(cells[0].label).toBe("setup");
	});

	it("names unlabelled cells and covers the whole file", () => {
		const cells = splitCells("# %%\na = 1\n# %%\nb = 2");
		expect(cells.map((cell) => cell.label)).toEqual(["Cell 1", "Cell 2"]);
		expect(cells[0].regionEndLine).toBe(2);
		expect(cells[1].regionEndLine).toBe(4);
	});

	it("handles an empty file", () => {
		const cells = splitCells("");
		expect(cells).toHaveLength(1);
		expect(cells[0].source).toBe("");
		expect(cells[0].endLine).toBe(0);
	});
});

describe("run helpers", () => {
	it("pads code so the first cell line is the editor line", () => {
		const cells = splitCells(SCRIPT);
		const padded = padForLineNumbers(cells[1]);
		expect(padded.split("\n")[3]).toBe("def square(x):");
	});

	it("finds the cell under the cursor, marker lines included", () => {
		const cells = splitCells(SCRIPT);
		expect(cellAtLine(cells, 1)?.label).toBe("Top of file");
		expect(cellAtLine(cells, 3)?.label).toBe("square");
		expect(cellAtLine(cells, 6)?.label).toBe("square");
		expect(cellAtLine(cells, 8)?.label).toBe("main");
		expect(cellAtLine(cells, 99)).toBeUndefined();
	});

	it("skips empty cells when running all", () => {
		const cells = splitCells("# %%\n# only a comment\n# %%\nx = 1");
		expect(runnableCells(cells)).toHaveLength(2);
		expect(runnableCells(splitCells("# %%\n\n# %%\n"))).toHaveLength(0);
	});
});
