import { describe, expect, it } from "vitest";
import {
	dataFrameNames,
	findDataFrame,
	flattenVariables,
	parseVariableTable,
	parseVariables,
	variableRowText,
	type VariableNode,
} from "../src/ide/variables";

const node = (overrides: Partial<VariableNode> = {}): VariableNode => ({
	name: "x",
	type: "int",
	value: "1",
	kind: "scalar",
	length: null,
	children: [],
	...overrides,
});

describe("parseVariables", () => {
	it("returns an empty list for invalid JSON", () => {
		expect(parseVariables("{")).toEqual([]);
		expect(parseVariables("null")).toEqual([]);
	});

	it("accepts a bare array and a {variables} wrapper", () => {
		expect(parseVariables(JSON.stringify([{ name: "b" }, { name: "a" }])).map((item) => item.name)).toEqual([
			"a",
			"b",
		]);
		expect(
			parseVariables(JSON.stringify({ variables: [{ name: "df", kind: "dataframe" }] }))[0].kind,
		).toBe("dataframe");
	});

	it("fills defaults and normalises unknown kinds", () => {
		const [item] = parseVariables(JSON.stringify([{ name: "x", kind: "weird", length: "3" }]));
		expect(item).toEqual({
			name: "x",
			type: "object",
			value: "",
			kind: "other",
			length: null,
			children: [],
		});
	});

	it("keeps finite lengths and drops non-finite ones", () => {
		expect(parseVariables(JSON.stringify([{ name: "a", length: 3 }]))[0].length).toBe(3);
		expect(parseVariables(JSON.stringify([{ name: "a", length: Number.POSITIVE_INFINITY }]))[0].length).toBeNull();
	});

	it("names children that have no name and drops junk children", () => {
		const [item] = parseVariables(
			JSON.stringify([{ name: "items", kind: "sequence", children: [{ value: "1" }, null, "x"] }]),
		);
		expect(item.children).toHaveLength(1);
		expect(item.children[0].name).toBe("items[0]");
	});

	it("sorts by name", () => {
		const names = parseVariables(
			JSON.stringify([{ name: "zeta" }, { name: "alpha" }, { name: "beta" }]),
		).map((item) => item.name);
		expect(names).toEqual(["alpha", "beta", "zeta"]);
	});
});

describe("parseVariableTable", () => {
	it("returns an empty table for junk", () => {
		expect(parseVariableTable("{")).toEqual({ columns: [], rows: [], shape: [0, 0], truncated: false });
		expect(parseVariableTable("[]")).toEqual({ columns: [], rows: [], shape: [0, 0], truncated: false });
	});

	it("stringifies columns and cells, with null as NaN", () => {
		const table = parseVariableTable(
			JSON.stringify({ columns: ["a", 2], rows: [[1, null], ["x", true]], shape: [2, 2], truncated: true }),
		);
		expect(table.columns).toEqual(["a", "2"]);
		expect(table.rows).toEqual([
			["1", "NaN"],
			["x", "true"],
		]);
		expect(table.shape).toEqual([2, 2]);
		expect(table.truncated).toBe(true);
	});

	it("falls back to the row and column counts for a missing shape", () => {
		const table = parseVariableTable(JSON.stringify({ columns: ["a"], rows: [[1], [2]] }));
		expect(table.shape).toEqual([2, 1]);
	});

	it("drops rows that are not arrays", () => {
		const table = parseVariableTable(JSON.stringify({ columns: ["a"], rows: [[1], "x", null] }));
		expect(table.rows).toEqual([["1"]]);
	});
});

describe("flattenVariables", () => {
	const tree: VariableNode[] = [
		node({
			name: "items",
			kind: "sequence",
			length: 2,
			children: [node({ name: "[0]", value: "1" }), node({ name: "[1]", value: "2" })],
		}),
		node({ name: "total", value: "3" }),
	];

	it("shows only the roots when nothing is expanded", () => {
		const rows = flattenVariables(tree, new Set());
		expect(rows.map((row) => row.node.name)).toEqual(["items", "total"]);
		expect(rows.every((row) => row.depth === 0)).toBe(true);
	});

	it("expands a node by its slash path", () => {
		const rows = flattenVariables(tree, new Set(["/items"]));
		expect(rows.map((row) => `${row.depth}:${row.node.name}`)).toEqual([
			"0:items",
			"1:[0]",
			"1:[1]",
			"0:total",
		]);
	});

	it("does not expand a leaf", () => {
		const rows = flattenVariables(tree, new Set(["/total"]));
		expect(rows).toHaveLength(2);
	});
});

describe("variableRowText", () => {
	it("shows a length when there is no value", () => {
		expect(variableRowText(node({ type: "list", length: 3, value: "" }))).toBe("list (3)");
	});

	it("prefers the value, then the type", () => {
		expect(variableRowText(node({ value: "[1, 2]" }))).toBe("[1, 2]");
		expect(variableRowText(node({ value: "", type: "NoneType" }))).toBe("NoneType");
	});
});

describe("data frames", () => {
	const tree: VariableNode[] = [
		node({
			name: "df",
			kind: "dataframe",
			children: [node({ name: "x", kind: "sequence" })],
		}),
		node({
			name: "nested",
			kind: "mapping",
			children: [node({ name: "inner", kind: "dataframe" })],
		}),
		node({ name: "a.b", kind: "dataframe" }),
	];

	it("finds a data frame at any depth", () => {
		expect(findDataFrame(tree, "df")?.name).toBe("df");
		expect(findDataFrame(tree, "inner")?.name).toBe("inner");
		expect(findDataFrame(tree, "missing")).toBeNull();
	});

	it("lists data frame names and skips dotted names", () => {
		expect(dataFrameNames(tree)).toEqual(["df", "inner"]);
	});
});
