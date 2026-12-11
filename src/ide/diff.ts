/** A small line diff for previews. It is not a patch format; it only shows changes. */

export interface DiffLine {
	kind: "same" | "add" | "del";
	text: string;
	oldLine: number | null;
	newLine: number | null;
}

export function diffLines(before: string, after: string): DiffLine[] {
	const oldLines = before.split(/\r?\n/);
	const newLines = after.split(/\r?\n/);
	if (oldLines.length * newLines.length > 2_000_000) {
		return [
			...oldLines.map((text, index) => ({ kind: "del" as const, text, oldLine: index + 1, newLine: null })),
			...newLines.map((text, index) => ({ kind: "add" as const, text, oldLine: null, newLine: index + 1 })),
		];
	}

	const rows = oldLines.length + 1;
	const cols = newLines.length + 1;
	const table = Array.from({ length: rows }, () => new Uint32Array(cols));
	for (let i = 1; i < rows; i++) {
		for (let j = 1; j < cols; j++) {
			table[i][j] =
				oldLines[i - 1] === newLines[j - 1]
					? table[i - 1][j - 1] + 1
					: Math.max(table[i - 1][j], table[i][j - 1]);
		}
	}

	const out: DiffLine[] = [];
	let i = oldLines.length;
	let j = newLines.length;
	while (i > 0 || j > 0) {
		if (i > 0 && j > 0 && oldLines[i - 1] === newLines[j - 1]) {
			out.push({ kind: "same", text: oldLines[i - 1], oldLine: i, newLine: j });
			i--;
			j--;
		} else if (j > 0 && (i === 0 || table[i][j - 1] >= table[i - 1][j])) {
			out.push({ kind: "add", text: newLines[j - 1], oldLine: null, newLine: j });
			j--;
		} else {
			out.push({ kind: "del", text: oldLines[i - 1], oldLine: i, newLine: null });
			i--;
		}
	}
	return out.reverse();
}

/** Keep changed lines plus a little context so a preview stays readable. */
export function previewLines(lines: readonly DiffLine[], context = 2): DiffLine[] {
	const keep = new Set<number>();
	lines.forEach((line, index) => {
		if (line.kind === "same") return;
		for (let cursor = index - context; cursor <= index + context; cursor++) {
			if (cursor >= 0 && cursor < lines.length) keep.add(cursor);
		}
	});
	const out: DiffLine[] = [];
	let skipped = false;
	lines.forEach((line, index) => {
		if (keep.has(index)) {
			if (skipped) out.push({ kind: "same", text: "…", oldLine: null, newLine: null });
			out.push(line);
			skipped = false;
		} else {
			skipped = true;
		}
	});
	return out;
}
