import { describe, expect, it } from "vitest";
import { DEFAULT_IDE_STATE, normalizeIdeState, toggleBreakpoint } from "../src/ide/state";

describe("normalizeIdeState", () => {
	it("returns defaults for junk", () => {
		const state = normalizeIdeState(null);
		expect(state.runConfigs).toEqual({});
		expect(state.savedPackages).toEqual([]);
		expect(state.breakpoints).toEqual({});
		expect(state.bookmarks).toEqual([]);
		expect(state.splitEditor).toBe(false);
		expect(state.lastTool).toBe("files");
		expect(normalizeIdeState("nope").lastTool).toBe(DEFAULT_IDE_STATE.lastTool);
	});

	it("cleans breakpoints: integers above zero, unique and sorted", () => {
		const state = normalizeIdeState({
			breakpoints: {
				"a.py": [3, 1, 3, 0, -2, 2.5, "4", 9],
				"b.py": [],
				"c.py": "nope",
			},
		});
		expect(state.breakpoints).toEqual({ "a.py": [1, 3, 9] });
	});

	it("keeps valid bookmarks and gives a missing label an empty string", () => {
		const state = normalizeIdeState({
			bookmarks: [
				{ path: "a.py", line: 4, label: "start" },
				{ path: "b.py", line: 2 },
				{ path: "c.py", line: 0 },
				{ path: "d.py", line: 1.5 },
				{ line: 3 },
				null,
				"junk",
			],
		});
		expect(state.bookmarks).toEqual([
			{ path: "a.py", line: 4, label: "start" },
			{ path: "b.py", line: 2, label: "" },
		]);
	});

	it("caps bookmarks at 200", () => {
		const bookmarks = Array.from({ length: 250 }, (_, index) => ({
			path: "a.py",
			line: index + 1,
			label: "",
		}));
		expect(normalizeIdeState({ bookmarks }).bookmarks).toHaveLength(200);
	});

	it("deduplicates saved packages and drops non-strings", () => {
		const state = normalizeIdeState({ savedPackages: ["numpy", "numpy", 3, null, "scipy"] });
		expect(state.savedPackages).toEqual(["numpy", "scipy"]);
	});

	it("normalises run configs and their paths", () => {
		const state = normalizeIdeState({
			runConfigs: {
				"ml\\\\train.py": { args: ["--fast"], cwd: "data", env: { MODE: "fast" } },
				"../bad.py": { args: ["x"] },
			},
		});
		// A path that leaves the vault is dropped, not rewritten.
		expect(Object.keys(state.runConfigs)).toEqual(["ml/train.py"]);
		expect(state.runConfigs["ml/train.py"]).toEqual({
			args: ["--fast"],
			cwd: "data",
			env: { MODE: "fast" },
		});
	});

	it("accepts only a literal true for splitEditor", () => {
		expect(normalizeIdeState({ splitEditor: true }).splitEditor).toBe(true);
		expect(normalizeIdeState({ splitEditor: "true" }).splitEditor).toBe(false);
		expect(normalizeIdeState({ splitEditor: 1 }).splitEditor).toBe(false);
	});

	it("keeps a known tool name and falls back otherwise", () => {
		expect(normalizeIdeState({ lastTool: "packages" }).lastTool).toBe("packages");
		expect(normalizeIdeState({ lastTool: 7 }).lastTool).toBe("files");
	});
});

describe("toggleBreakpoint", () => {
	it("adds a line in order", () => {
		expect(toggleBreakpoint([3, 9], 5)).toEqual([3, 5, 9]);
	});

	it("removes a line that is already there", () => {
		expect(toggleBreakpoint([3, 5, 9], 5)).toEqual([3, 9]);
	});

	it("does not mutate the input", () => {
		const lines = [1, 2];
		toggleBreakpoint(lines, 3);
		expect(lines).toEqual([1, 2]);
	});
});
