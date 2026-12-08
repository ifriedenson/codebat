import { type Cell, cellAtLine, padForLineNumbers, runnableCells, splitCells } from "./cells";

export type RunTarget =
	| { kind: "file" }
	| { kind: "all" }
	| { kind: "cell"; line: number };

export interface RunStep {
	cell: Cell;
	/** Source sent to Python, newline-padded so tracebacks keep editor line numbers. */
	code: string;
	label: string;
}

export class RunTargetError extends Error {}

/**
 * "Run file" executes the whole buffer as one program, "Run cell" executes only
 * the cell at the cursor, and "Run all" executes the runnable cells in order in
 * one interpreter (same globals, so names defined in cell 1 exist in cell 2).
 */
export function planRun(source: string, target: RunTarget): RunStep[] {
	const cells = splitCells(source);

	if (target.kind === "file") {
		if (source.trim() === "") throw new RunTargetError("Nothing to run: the file is empty.");
		const lines = source.split(/\r?\n/);
		const whole: Cell = {
			index: 0,
			markerLine: 1,
			regionEndLine: lines.length,
			startLine: 1,
			endLine: lines.length,
			source,
			label: "File",
		};
		return [{ cell: whole, code: source, label: "File" }];
	}

	if (target.kind === "cell") {
		const cell = cellAtLine(cells, target.line);
		if (!cell) throw new RunTargetError("No cell at the cursor.");
		if (cell.source.trim() === "") throw new RunTargetError(`Cell "${cell.label}" is empty.`);
		return [{ cell, code: padForLineNumbers(cell), label: cell.label }];
	}

	const steps = runnableCells(cells).map((cell) => ({
		cell,
		code: padForLineNumbers(cell),
		label: cell.label,
	}));
	if (steps.length === 0) throw new RunTargetError("Nothing to run: the file is empty.");
	return steps;
}
