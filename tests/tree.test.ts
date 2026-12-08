import { describe, expect, it } from "vitest";
import { buildTree, countFiles, filterTree, visibleFiles } from "../src/core/tree";

const PATHS = [
	"scripts/run.py",
	"scripts/helpers/util.py",
	"notes/today.md",
	"README.md",
	".obsidian/app.json",
	"node_modules/x/index.js",
	"image.png",
];

describe("buildTree", () => {
	it("nests folders and sorts folders before files", () => {
		const tree = buildTree(PATHS);
		expect(tree.map((node) => node.name)).toEqual(["notes", "scripts", "image.png", "README.md"]);
		const scripts = tree.find((node) => node.name === "scripts");
		expect(scripts?.kind).toBe("folder");
		expect(scripts?.children.map((node) => node.name)).toEqual(["helpers", "run.py"]);
	});

	it("drops hidden folders and node_modules", () => {
		const tree = buildTree(PATHS);
		const flat = visibleFiles(tree).map((node) => node.path);
		expect(flat).toContain("scripts/run.py");
		expect(flat.some((path) => path.startsWith(".obsidian"))).toBe(false);
		expect(flat.some((path) => path.startsWith("node_modules"))).toBe(false);
	});

	it("counts files only", () => {
		expect(countFiles(buildTree(PATHS))).toBe(5);
	});
});

describe("filterTree", () => {
	it("keeps ancestors of a matching file", () => {
		const filtered = filterTree(buildTree(PATHS), "util");
		const flat = visibleFiles(filtered).map((node) => node.path);
		expect(flat).toEqual(["scripts/helpers/util.py"]);
	});

	it("keeps the subtree of a matching folder", () => {
		const filtered = filterTree(buildTree(PATHS), "scripts");
		const flat = visibleFiles(filtered).map((node) => node.path);
		expect(flat).toEqual(["scripts/helpers/util.py", "scripts/run.py"]);
	});

	it("is case-insensitive and returns everything for an empty query", () => {
		expect(visibleFiles(filterTree(buildTree(PATHS), "README"))).toHaveLength(1);
		expect(filterTree(buildTree(PATHS), "   ")).toHaveLength(buildTree(PATHS).length);
	});

	it("returns nothing for a query that matches nothing", () => {
		expect(filterTree(buildTree(PATHS), "zzz")).toEqual([]);
	});
});
