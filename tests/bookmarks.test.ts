import { describe, expect, it } from "vitest";
import {
	addBookmark,
	bookmarkKey,
	bookmarkLabel,
	bookmarksForPath,
	removeBookmark,
	toggleBookmark,
} from "../src/ide/bookmarks";

describe("bookmarks", () => {
	it("builds a stable key", () => {
		expect(bookmarkKey({ path: "a.py", line: 3, label: "" })).toBe("a.py:3");
	});

	it("adds, trims and sorts bookmarks", () => {
		const list = addBookmark([], { path: "b.py", line: 9, label: "  later  " });
		const withA = addBookmark(list, { path: "a.py", line: 2, label: "first" });
		expect(withA.map((item) => item.path)).toEqual(["a.py", "b.py"]);
		expect(withA[1].label).toBe("later");
	});

	it("replaces a bookmark at the same path and line", () => {
		const list = addBookmark([], { path: "a.py", line: 2, label: "old" });
		const next = addBookmark(list, { path: "a.py", line: 2, label: "new" });
		expect(next).toHaveLength(1);
		expect(next[0].label).toBe("new");
	});

	it("clamps the line to a positive integer", () => {
		expect(addBookmark([], { path: "a.py", line: 0, label: "" })[0].line).toBe(1);
		expect(addBookmark([], { path: "a.py", line: 2.6, label: "" })[0].line).toBe(3);
	});

	it("toggles a bookmark on and off", () => {
		const bookmark = { path: "a.py", line: 4, label: "here" };
		const added = toggleBookmark([], bookmark);
		expect(added).toHaveLength(1);
		expect(toggleBookmark(added, bookmark)).toEqual([]);
	});

	it("removes one bookmark and leaves the rest", () => {
		const list = [
			{ path: "a.py", line: 1, label: "" },
			{ path: "a.py", line: 5, label: "" },
		];
		expect(removeBookmark(list, { path: "a.py", line: 1, label: "" })).toEqual([
			{ path: "a.py", line: 5, label: "" },
		]);
	});

	it("labels a bookmark from its text, then from the file name", () => {
		expect(bookmarkLabel({ path: "a.py", line: 1, label: "mine" }, "ignored")).toBe("mine");
		expect(bookmarkLabel({ path: "a.py", line: 1, label: "" }, "  value = 1  ")).toBe("value = 1");
		expect(bookmarkLabel({ path: "notes/a.md", line: 7, label: "" }, "   ")).toBe("a.md line 7");
	});

	it("filters by path", () => {
		const list = [
			{ path: "a.py", line: 1, label: "" },
			{ path: "b.py", line: 2, label: "" },
		];
		expect(bookmarksForPath(list, "a.py")).toHaveLength(1);
		expect(bookmarksForPath(list, "c.py")).toEqual([]);
	});
});
