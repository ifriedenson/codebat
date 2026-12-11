import { describe, expect, it } from "vitest";
import { findTodos, todoLabel } from "../src/ide/todo";

describe("findTodos", () => {
	it("finds a hash comment tag with its line and column", () => {
		const items = findTodos("notes.py", "x = 1\n# TODO: fix this");
		expect(items).toEqual([
			{ path: "notes.py", line: 2, column: 3, kind: "TODO", text: "fix this" },
		]);
	});

	it("finds a slash comment tag", () => {
		const items = findTodos("app.js", "// FIXME later");
		expect(items).toHaveLength(1);
		expect(items[0].kind).toBe("FIXME");
		expect(items[0].text).toBe("later");
		expect(items[0].column).toBe(4);
	});

	it("finds a tag after code", () => {
		const items = findTodos("a.py", "value = 1  # HACK quick");
		expect(items[0].kind).toBe("HACK");
		expect(items[0].column).toBe(14);
	});

	it("accepts every tag kind", () => {
		const text = ["# TODO a", "# FIXME b", "# HACK c", "# XXX d", "# NOTE e"].join("\n");
		expect(findTodos("a.py", text).map((item) => item.kind)).toEqual([
			"TODO",
			"FIXME",
			"HACK",
			"XXX",
			"NOTE",
		]);
	});

	it("ignores lines without a comment and words that only start with a tag", () => {
		expect(findTodos("a.py", "TODO = 1\n# TODOS later")).toEqual([]);
	});

	it("accepts a tag with no text", () => {
		const items = findTodos("a.py", "# TODO");
		expect(items).toHaveLength(1);
		expect(items[0].text).toBe("");
	});

	it("uses the first comment marker on the line", () => {
		const items = findTodos("a.py", "# TODO one // two");
		expect(items[0].text).toBe("one // two");
	});

	it("ignores a tag inside a string", () => {
		expect(findTodos("a.py", 'message = "# TODO not a task"')).toEqual([]);
	});
});

describe("todoLabel", () => {
	it("uses the note or the lower-case kind", () => {
		expect(todoLabel({ path: "a.py", line: 1, column: 1, kind: "TODO", text: "fix" })).toBe("fix");
		expect(todoLabel({ path: "a.py", line: 1, column: 1, kind: "FIXME", text: "" })).toBe("fixme");
	});
});
