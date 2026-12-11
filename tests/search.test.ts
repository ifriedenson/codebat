import { describe, expect, it } from "vitest";
import {
	groupMatches,
	renameOccurrences,
	replaceInText,
	searchFiles,
	searchInText,
} from "../src/ide/search";

const TEXT = ["Foo foo", "food", "bar Foo"].join("\n");

describe("searchInText", () => {
	it("finds every case-insensitive match with columns", () => {
		const matches = searchInText("a.py", TEXT, "foo");
		expect(matches.map((match) => [match.line, match.column, match.endColumn])).toEqual([
			[1, 1, 4],
			[1, 5, 8],
			[2, 1, 4],
			[3, 5, 8],
		]);
		expect(matches[0].text).toBe("Foo foo");
	});

	it("respects case sensitivity", () => {
		const matches = searchInText("a.py", TEXT, "Foo", { caseSensitive: true });
		expect(matches).toHaveLength(2);
		expect(matches.every((match) => match.text.includes("Foo"))).toBe(true);
	});

	it("respects whole words", () => {
		const matches = searchInText("a.py", TEXT, "foo", { wholeWord: true });
		expect(matches.map((match) => match.line)).toEqual([1, 1, 3]);
	});

	it("treats the query as a regular expression when asked", () => {
		const matches = searchInText("a.py", "abc 123\nxyz 456", "\\d+", { regex: true });
		expect(matches.map((match) => match.text)).toEqual(["abc 123", "xyz 456"]);
	});

	it("returns nothing for an invalid regular expression", () => {
		expect(searchInText("a.py", TEXT, "[", { regex: true })).toEqual([]);
	});

	it("returns nothing for an empty query", () => {
		expect(searchInText("a.py", TEXT, "")).toEqual([]);
	});

	it("stops at maxResults", () => {
		expect(searchInText("a.py", TEXT, "foo", { maxResults: 2 })).toHaveLength(2);
	});
});

describe("searchFiles", () => {
	const files = [
		{ path: "a.py", text: "value = 1" },
		{ path: "b.md", text: "value = 2" },
		{ path: "c.pyi", text: "value: int" },
	];

	it("searches every file", () => {
		expect(searchFiles(files, "value")).toHaveLength(3);
	});

	it("can limit the search to Python files", () => {
		const matches = searchFiles(files, "value", { pythonOnly: true });
		expect(matches.map((match) => match.path)).toEqual(["a.py", "c.pyi"]);
	});

	it("shares the result limit across files", () => {
		expect(searchFiles(files, "value", { maxResults: 2 })).toHaveLength(2);
	});
});

describe("groupMatches", () => {
	it("groups by path and keeps the order", () => {
		const matches = searchInText("a.py", "x x", "x");
		const groups = groupMatches([...matches, ...searchInText("b.py", "x", "x")]);
		expect(groups.map((group) => group.path)).toEqual(["a.py", "b.py"]);
		expect(groups[0].matches).toHaveLength(2);
	});
});

describe("renameOccurrences", () => {
	it("finds whole-word uses and ignores strings and comments", () => {
		const source = 'value = 1\nprint(value)  # value\ntext = "value"';
		const matches = renameOccurrences("a.py", source, "value");
		expect(matches.map((match) => match.line)).toEqual([1, 2]);
		expect(matches[0].text).toBe("value = 1");
	});

	it("is case sensitive and rejects a non-identifier", () => {
		expect(renameOccurrences("a.py", "Value value", "value")).toHaveLength(1);
		expect(renameOccurrences("a.py", "a.b", "a.b")).toEqual([]);
	});
});

describe("replaceInText", () => {
	it("replaces several matches on one line", () => {
		const source = "x = x + x";
		const matches = renameOccurrences("a.py", source, "x");
		expect(replaceInText(source, matches, "y")).toBe("y = y + y");
	});

	it("keeps Windows line endings", () => {
		const source = "a = 1\r\nb = a";
		const matches = renameOccurrences("a.py", source, "a");
		expect(replaceInText(source, matches, "value")).toBe("value = 1\r\nb = value");
	});

	it("leaves other lines alone", () => {
		const source = "keep = 1\nchange = keep";
		const matches = renameOccurrences("a.py", source, "change");
		expect(replaceInText(source, matches, "renamed")).toBe("keep = 1\nrenamed = keep");
	});
});
