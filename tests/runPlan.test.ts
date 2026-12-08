import { describe, expect, it } from "vitest";
import { RunTargetError, planRun } from "../src/core/runPlan";

const CELLS = ["# %% one", "a = 1", "# %% two", "b = a + 1", "# %% empty", ""].join("\n");

describe("planRun", () => {
	it("runs the whole buffer as one program for Run file", () => {
		const steps = planRun(CELLS, { kind: "file" });
		expect(steps).toHaveLength(1);
		expect(steps[0].code).toBe(CELLS);
		expect(steps[0].label).toBe("File");
	});

	it("runs cells in file order and skips empty ones for Run all", () => {
		const steps = planRun(CELLS, { kind: "all" });
		expect(steps.map((step) => step.label)).toEqual(["one", "two"]);
		expect(steps[1].code.split("\n")[3]).toBe("b = a + 1");
	});

	it("keeps line offsets when cells are run separately", () => {
		const steps = planRun(CELLS, { kind: "cell", line: 4 });
		expect(steps).toHaveLength(1);
		expect(steps[0].label).toBe("two");
		expect(steps[0].code.startsWith("\n\n\n")).toBe(true);
	});

	it("refuses to run an empty file or an empty cell", () => {
		expect(() => planRun("   \n\n", { kind: "file" })).toThrow(RunTargetError);
		expect(() => planRun("", { kind: "all" })).toThrow(RunTargetError);
		expect(() => planRun("# %% empty\n\n", { kind: "cell", line: 1 })).toThrow(
			/no cell at the cursor|empty/i,
		);
	});
});
