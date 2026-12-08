/**
 * Cell handling.
 *
 * A cell begins on a line whose trimmed text is `# %%`, optionally followed by
 * a label (`# %% load data`). Text before the first marker is its own cell, so
 * "Run cell" still does something sensible in a plain script. Line numbers are
 * kept relative to the whole file so tracebacks can point at real editor lines.
 */

export const CELL_MARKER = "# %%";

const MARKER = /^\s*#\s*%%(.*)$/;

export interface Cell {
	index: number;
	/** 1-based line of the `# %%` marker (1 for a top-of-file block). */
	markerLine: number;
	/** Last line of the cell's region, marker-free tail included. */
	regionEndLine: number;
	/** 1-based first line of executable source. */
	startLine: number;
	/** 1-based last line of executable source (`startLine - 1` when empty). */
	endLine: number;
	/** Source handed to Python: no marker line, no trailing blank lines. */
	source: string;
	/** Label from the marker, else `Cell n` / `File`. */
	label: string;
}

function trimTrailingBlankLines(lines: string[]): string[] {
	const out = lines.slice();
	while (out.length > 0 && out[out.length - 1].trim() === "") out.pop();
	return out;
}

function labelFrom(rest: string): string {
	return rest.trim().replace(/^[:!]\s*/, "").trim();
}

export function splitCells(source: string): Cell[] {
	const lines = source.split(/\r?\n/);
	const markers: Array<{ line: number; label: string }> = [];

	for (let i = 0; i < lines.length; i++) {
		const match = MARKER.exec(lines[i]);
		if (match) markers.push({ line: i + 1, label: labelFrom(match[1] ?? "") });
	}

	if (markers.length === 0) {
		const body = trimTrailingBlankLines(lines);
		return [
			{
				index: 0,
				markerLine: 1,
				regionEndLine: Math.max(1, lines.length),
				startLine: 1,
				endLine: body.length,
				source: body.join("\n"),
				label: "File",
			},
		];
	}

	const cells: Cell[] = [];
	const firstMarkerLine = markers[0].line;
	const top = trimTrailingBlankLines(lines.slice(0, firstMarkerLine - 1));
	if (top.length > 0) {
		cells.push({
			index: 0,
			markerLine: 1,
			regionEndLine: firstMarkerLine - 1,
			startLine: 1,
			endLine: top.length,
			source: top.join("\n"),
			label: "Top of file",
		});
	}

	markers.forEach((marker, i) => {
		const startLine = marker.line + 1;
		const regionEndLine = i + 1 < markers.length ? markers[i + 1].line - 1 : lines.length;
		const body = trimTrailingBlankLines(lines.slice(startLine - 1, regionEndLine));
		cells.push({
			index: cells.length,
			markerLine: marker.line,
			regionEndLine,
			startLine,
			endLine: startLine + body.length - 1,
			source: body.join("\n"),
			label: marker.label || `Cell ${i + 1}`,
		});
	});

	return cells;
}

export function runnableCells(cells: Cell[]): Cell[] {
	return cells.filter((cell) => cell.source.trim() !== "");
}

export function cellAtLine(cells: Cell[], line: number): Cell | undefined {
	return cells.find((cell) => line >= cell.markerLine && line <= cell.regionEndLine);
}

/**
 * Blank lines in front of the cell so Python's line numbers match the editor's.
 * Without this a traceback would report line 1 for the tenth line of the file.
 */
export function padForLineNumbers(cell: Cell): string {
	return "\n".repeat(Math.max(0, cell.startLine - 1)) + cell.source;
}
