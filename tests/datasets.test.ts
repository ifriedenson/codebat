import { describe, expect, it } from "vitest";
import {
	csvSummary,
	datasetKind,
	formatCell,
	inferDtype,
	parseCsv,
	parseDatasetSummary,
	shapeLabel,
} from "../src/ide/datasets";

describe("datasetKind", () => {
	it("maps the supported extensions", () => {
		expect(datasetKind("a/b.csv")).toBe("csv");
		expect(datasetKind("a/b.TSV")).toBe("tsv");
		expect(datasetKind("a/b.xlsx")).toBe("excel");
		expect(datasetKind("a/b.xlsm")).toBe("excel");
		expect(datasetKind("a/b.xls")).toBe("excel");
		expect(datasetKind("a/b.parquet")).toBe("parquet");
		expect(datasetKind("a/b.PNG")).toBe("image");
		expect(datasetKind("a/b.jpeg")).toBe("image");
		expect(datasetKind("a/b.tiff")).toBe("image");
		expect(datasetKind("a/b.py")).toBe("unknown");
		expect(datasetKind("a/b")).toBe("unknown");
	});
});

describe("parseCsv", () => {
	it("reads a simple table and trims the header", () => {
		const parsed = parseCsv(" name , age \nAda,36\nGrace,45\n");
		expect(parsed.header).toEqual(["name", "age"]);
		expect(parsed.rows).toEqual([
			["Ada", "36"],
			["Grace", "45"],
		]);
		expect(parsed.truncated).toBe(false);
		expect(parsed.delimiter).toBe(",");
	});

	it("keeps commas inside quotes", () => {
		const parsed = parseCsv('name,note\nAda,"hello, world"\n');
		expect(parsed.rows[0]).toEqual(["Ada", "hello, world"]);
	});

	it("unescapes doubled quotes", () => {
		const parsed = parseCsv('name,note\nAda,"say ""hi"""\n');
		expect(parsed.rows[0][1]).toBe('say "hi"');
	});

	it("keeps newlines inside quoted fields", () => {
		const parsed = parseCsv('name,note\nAda,"line one\nline two"\nGrace,ok\n');
		expect(parsed.rows).toHaveLength(2);
		expect(parsed.rows[0][1]).toBe("line one\nline two");
		expect(parsed.rows[1]).toEqual(["Grace", "ok"]);
	});

	it("detects semicolons and tabs", () => {
		expect(parseCsv("a;b\n1;2").delimiter).toBe(";");
		expect(parseCsv("a;b\n1;2").rows[0]).toEqual(["1", "2"]);
		expect(parseCsv("a\tb\n1\t2").delimiter).toBe("\t");
		expect(parseCsv("a\tb\n1\t2").rows[0]).toEqual(["1", "2"]);
	});

	it("handles CRLF and skips blank lines", () => {
		const parsed = parseCsv("a,b\r\n1,2\r\n\r\n3,4\r\n");
		expect(parsed.rows).toEqual([
			["1", "2"],
			["3", "4"],
		]);
	});

	it("truncates after maxRows data rows and says so", () => {
		const parsed = parseCsv("a\n1\n2\n3\n4\n", { maxRows: 2 });
		expect(parsed.rows).toEqual([["1"], ["2"]]);
		expect(parsed.truncated).toBe(true);
	});

	it("accepts an explicit delimiter", () => {
		expect(parseCsv("a|b\n1|2", { delimiter: "|" }).rows[0]).toEqual(["1", "2"]);
	});

	it("handles an empty file", () => {
		const parsed = parseCsv("");
		expect(parsed.header).toEqual([]);
		expect(parsed.rows).toEqual([]);
		expect(parsed.truncated).toBe(false);
	});
});

describe("inferDtype", () => {
	it("recognises integers, floats, booleans and dates", () => {
		expect(inferDtype(["1", "-2", "+3"])).toBe("int64");
		expect(inferDtype(["1", "2.5", ".5", "1e3"])).toBe("float64");
		expect(inferDtype(["true", "FALSE"])).toBe("bool");
		expect(inferDtype(["2024-01-02", "2024-01-02 10:30"])).toBe("datetime64[ns]");
	});

	it("falls back to object for mixed or empty columns", () => {
		expect(inferDtype(["1", "two"])).toBe("object");
		expect(inferDtype([])).toBe("object");
		expect(inferDtype(["", "nan", "NaN"])).toBe("object");
	});

	it("ignores empty cells and surrounding spaces", () => {
		expect(inferDtype([" 1 ", "", "2"])).toBe("int64");
	});
});

describe("formatCell", () => {
	it("formats null, numbers and booleans", () => {
		expect(formatCell(null)).toBe("NaN");
		expect(formatCell(undefined)).toBe("NaN");
		expect(formatCell(3)).toBe("3");
		expect(formatCell(3.14159265)).toBe("3.141593");
		expect(formatCell(true)).toBe("True");
		expect(formatCell(false)).toBe("False");
		expect(formatCell("x")).toBe("x");
	});
});

describe("parseDatasetSummary", () => {
	it("reports invalid JSON instead of throwing", () => {
		const summary = parseDatasetSummary("{", "a.csv", "csv");
		expect(summary.shape).toEqual([0, 0]);
		expect(summary.note).toContain("readable");
	});

	it("accepts a normal Python payload", () => {
		const summary = parseDatasetSummary(
			JSON.stringify({
				shape: [3, 2],
				columns: [
					{ name: "x", dtype: "int64", nulls: 0 },
					{ name: "y", dtype: "float64", nulls: 1 },
				],
				preview: [[1, 2.5], [null, true]],
				note: "ok",
				truncated: true,
			}),
			"a.csv",
			"csv",
		);
		expect(summary.shape).toEqual([3, 2]);
		expect(summary.columns).toEqual([
			{ name: "x", dtype: "int64", nulls: 0 },
			{ name: "y", dtype: "float64", nulls: 1 },
		]);
		expect(summary.preview).toEqual([
			["1", "2.5"],
			["NaN", "True"],
		]);
		expect(summary.note).toBe("ok");
		expect(summary.truncated).toBe(true);
	});

	it("accepts string columns and missing fields", () => {
		const summary = parseDatasetSummary(JSON.stringify({ columns: ["a", "b"] }), "a.csv", "csv");
		expect(summary.columns).toEqual([
			{ name: "a", dtype: "object", nulls: null },
			{ name: "b", dtype: "object", nulls: null },
		]);
		expect(summary.shape).toEqual([0, 0]);
		expect(summary.note).toBeNull();
	});

	it("coerces a bad shape and ignores non-array previews", () => {
		const summary = parseDatasetSummary(
			JSON.stringify({ shape: ["4", "x"], preview: "nope", columns: [null] }),
			"a.csv",
			"csv",
		);
		expect(summary.shape).toEqual([4, 0]);
		expect(summary.preview).toEqual([]);
		expect(summary.columns[0]).toEqual({ name: "", dtype: "object", nulls: null });
	});

	it("treats an empty note as none", () => {
		expect(parseDatasetSummary(JSON.stringify({ note: "" }), "a.csv", "csv").note).toBeNull();
	});
});

describe("csvSummary", () => {
	it("counts rows, infers dtypes and counts empty cells", () => {
		const summary = csvSummary("a.csv", "x,y\n1,2\n3,\n");
		expect(summary.shape).toEqual([2, 2]);
		expect(summary.columns).toEqual([
			{ name: "x", dtype: "int64", nulls: 0 },
			{ name: "y", dtype: "int64", nulls: 1 },
		]);
		expect(summary.preview).toEqual([
			["1", "2"],
			["3", ""],
		]);
		expect(summary.note).toBeNull();
	});

	it("notes that a long file is only previewed", () => {
		const text = `x\n${Array.from({ length: 40 }, (_, index) => index).join("\n")}\n`;
		const summary = csvSummary("a.csv", text);
		expect(summary.shape[0]).toBe(40);
		expect(summary.preview).toHaveLength(25);
		expect(summary.truncated).toBe(true);
		expect(summary.note).toContain("first 25 rows");
	});
});

describe("shapeLabel", () => {
	it("reads as rows by columns", () => {
		expect(shapeLabel(csvSummary("a.csv", "x\n1\n2"))).toBe("2 rows × 1 columns");
	});
});
