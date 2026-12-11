import { describe, expect, it } from "vitest";
import { mapRuffMessages } from "../src/ide/ruff";

describe("Ruff diagnostics", () => {
	it("maps 1-based UTF-16 locations to editor diagnostics", () => {
		const rows = mapRuffMessages([
			{
				code: "F401",
				message: "`os` imported but unused",
				start_location: { row: 1, column: 8 },
				end_location: { row: 1, column: 10 },
			},
		]);
		expect(rows).toEqual([
			{
				line: 1,
				column: 8,
				endLine: 1,
				endColumn: 10,
				severity: "warning",
				code: "ruff F401",
				message: "`os` imported but unused",
			},
		]);
	});

	it("sorts by line and column and keeps a minimum width", () => {
		const rows = mapRuffMessages([
			{ code: "E1", message: "second", start_location: { row: 4, column: 3 }, end_location: { row: 4, column: 3 } },
			{ code: "E2", message: "first", start_location: { row: 2, column: 9 } },
		]);
		expect(rows.map((row) => row.message)).toEqual(["first", "second"]);
		expect(rows[1].endColumn).toBe(4);
	});
});
