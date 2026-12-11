import { describe, expect, it } from "vitest";
import { PARITY_ROWS, cannotRows } from "../src/ide/parity";

describe("parity rows", () => {
	it("uses only the three states", () => {
		for (const row of PARITY_ROWS) {
			expect(["yes", "partial", "cannot"]).toContain(row.state);
		}
	});

	it("has a unique feature name and a reason for every row", () => {
		const names = PARITY_ROWS.map((row) => row.feature);
		expect(new Set(names).size).toBe(names.length);
		expect(PARITY_ROWS.every((row) => row.detail.trim().length > 0)).toBe(true);
	});

	it("lists the features this release claims", () => {
		const byFeature = new Map(PARITY_ROWS.map((row) => [row.feature, row.state]));
		expect(byFeature.get("Run configurations")).toBe("yes");
		expect(byFeature.get("Notebook cells")).toBe("yes");
		expect(byFeature.get("Test runner")).toBe("yes");
		expect(byFeature.get("Refactor and search")).toBe("yes");
		expect(byFeature.get("Scope-aware rename")).toBe("partial");
		expect(byFeature.get("Debugger")).toBe("yes");
		expect(byFeature.get("Git")).toBe("partial");
	});

	it("returns only the cannot rows", () => {
		const rows = cannotRows();
		expect(rows.length).toBeGreaterThan(0);
		expect(rows.every((row) => row.state === "cannot")).toBe(true);
		expect(rows.map((row) => row.feature)).toContain("GPU and CUDA");
		expect(rows.map((row) => row.feature)).toContain("AI features");
		expect(rows.map((row) => row.feature)).toContain("Plugins and extension marketplace");
	});
});
