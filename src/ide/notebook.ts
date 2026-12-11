/**
 * Notebook files (.ipynb) use the same `# %%` cells as a plain script, so one
 * editor works for both. Only the code cells are runnable; markdown and raw
 * cells are kept as commented markers and restored when the file is saved.
 */

export class NotebookError extends Error {}

export interface NotebookOutput {
	text?: string;
	images?: string[];
	error?: string;
}

export interface NotebookCell {
	kind: "code" | "markdown" | "raw";
	source: string;
	outputs: NotebookOutput[];
}

export interface NotebookDocument {
	cells: NotebookCell[];
}

interface RawCell {
	cell_type?: unknown;
	source?: unknown;
	outputs?: unknown;
}

interface RawOutput {
	output_type?: unknown;
	text?: unknown;
	data?: unknown;
	ename?: unknown;
	evalue?: unknown;
	traceback?: unknown;
}

const MARKER = /^[ \t]*#\s*%%(.*)$/;
const MARKER_KIND = /^\s*\[(markdown|raw)\]/i;

export function isNotebookPath(path: string): boolean {
	return /\.ipynb$/i.test(path.trim());
}

function joinedSource(source: unknown): string {
	if (typeof source === "string") return source.replace(/\r\n?/g, "\n");
	if (Array.isArray(source)) return source.map((line) => String(line)).join("").replace(/\r\n?/g, "\n");
	throw new NotebookError("A notebook cell has no source text.");
}

/** Trailing blank lines only separate cells; dropping them keeps round trips stable. */
function trimTrailingBlankLines(text: string): string {
	const lines = text.split("\n");
	while (lines.length > 0 && lines[lines.length - 1].trim() === "") lines.pop();
	return lines.join("\n");
}

function textOf(value: unknown): string {
	if (typeof value === "string") return value;
	if (Array.isArray(value)) return value.map((part) => String(part)).join("");
	return "";
}

function imagesOf(data: unknown): string[] {
	if (!data || typeof data !== "object") return [];
	const png = (data as Record<string, unknown>)["image/png"];
	if (typeof png === "string") return [png];
	if (Array.isArray(png)) return [png.map((part) => String(part)).join("")];
	return [];
}

function parseOutput(raw: RawOutput): NotebookOutput {
	const kind = String(raw.output_type ?? "");
	if (kind === "stream") {
		return { text: textOf(raw.text) };
	}
	if (kind === "error") {
		const name = String(raw.ename ?? "Error");
		const value = String(raw.evalue ?? "").trim();
		const detail = [name, value].filter(Boolean).join(": ");
		const traceback = Array.isArray(raw.traceback) ? raw.traceback.map((line) => String(line)).join("\n") : "";
		return { error: traceback || detail };
	}
	if (kind === "execute_result" || kind === "display_data") {
		const text = textOf((raw.data as Record<string, unknown> | undefined)?.["text/plain"]);
		const images = imagesOf(raw.data);
		const output: NotebookOutput = {};
		if (text.trim() !== "") output.text = text;
		if (images.length > 0) output.images = images;
		return output;
	}
	return {};
}

export function parseNotebook(json: string): NotebookDocument {
	let parsed: unknown;
	try {
		parsed = JSON.parse(json);
	} catch (error) {
		throw new NotebookError(
			`This is not a notebook: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
	if (!parsed || typeof parsed !== "object") throw new NotebookError("This is not a notebook.");
	const cells = (parsed as { cells?: unknown }).cells;
	if (!Array.isArray(cells)) throw new NotebookError("This notebook has no cells array.");

	const out: NotebookCell[] = [];
	for (const raw of cells as RawCell[]) {
		if (!raw || typeof raw !== "object") continue;
		const kind = String(raw.cell_type ?? "");
		if (kind !== "code" && kind !== "markdown" && kind !== "raw") continue;
		const source = trimTrailingBlankLines(joinedSource(raw.source));
		const outputs = Array.isArray(raw.outputs)
			? (raw.outputs as RawOutput[])
					.map(parseOutput)
					.filter((output) => output.text || output.images?.length || output.error)
			: [];
		out.push({ kind, source, outputs: kind === "code" ? outputs : [] });
	}
	return { cells: out };
}

function commentBlock(source: string): string {
	return source
		.split("\n")
		.map((line) => (line === "" ? "#" : `# ${line}`))
		.join("\n");
}

export function notebookToScript(doc: NotebookDocument): string {
	return doc.cells
		.map((cell) => {
			if (cell.kind === "code") {
				return cell.source === "" ? "# %%" : `# %%\n${cell.source}`;
			}
			const label = cell.kind === "markdown" ? "[markdown]" : "[raw]";
			return `# %% ${label}\n${commentBlock(cell.source)}`;
		})
		.join("\n");
}

function uncommentBlock(body: string): string {
	return body
		.split("\n")
		.map((line) => (line === "#" ? "" : line.startsWith("# ") ? line.slice(2) : line))
		.join("\n");
}

interface ScriptRegion {
	kind: NotebookCell["kind"];
	source: string;
}

function splitRegions(script: string): ScriptRegion[] {
	const lines = script.replace(/\r\n?/g, "\n").split("\n");
	const regions: ScriptRegion[] = [];

	const markers: Array<{ line: number; kind: NotebookCell["kind"] }> = [];
	lines.forEach((line, index) => {
		const match = MARKER.exec(line);
		if (!match) return;
		const label = (match[1] ?? "").trim();
		const kindMatch = MARKER_KIND.exec(label);
		markers.push({
			line: index,
			kind: kindMatch ? (kindMatch[1].toLowerCase() as "markdown" | "raw") : "code",
		});
	});

	const push = (kind: NotebookCell["kind"], body: string[]): void => {
		const source = trimTrailingBlankLines(body.join("\n"));
		const decoded = kind === "code" ? source : uncommentBlock(source);
		regions.push({ kind, source: decoded });
	};

	if (markers.length === 0) {
		push("code", lines);
		return regions;
	}

	if (markers[0].line > 0) push("code", lines.slice(0, markers[0].line));

	markers.forEach((marker, index) => {
		const start = marker.line + 1;
		const end = index + 1 < markers.length ? markers[index + 1].line : lines.length;
		push(marker.kind, lines.slice(start, end));
	});
	return regions;
}

function cellJson(kind: NotebookCell["kind"], source: string, index: number): Record<string, unknown> {
	return {
		cell_type: kind,
		id: `codebat-${index}`,
		metadata: {},
		source,
	};
}

function outputJson(output: NotebookOutput): Array<Record<string, unknown>> {
	const out: Array<Record<string, unknown>> = [];
	if (output.text) {
		out.push({ output_type: "stream", name: "stdout", text: output.text });
	}
	for (const image of output.images ?? []) {
		out.push({
			output_type: "display_data",
			data: { "image/png": image, "text/plain": "<Figure>" },
			metadata: {},
		});
	}
	if (output.error) {
		out.push({ output_type: "error", ename: "Error", evalue: output.error, traceback: [] });
	}
	return out;
}

export function scriptToNotebook(script: string, outputs: Record<number, NotebookOutput>): string {
	const cells = splitRegions(script).map((region, index) => {
		if (region.kind !== "code") return cellJson(region.kind, region.source, index);
		const code = cellJson("code", region.source, index);
		const output = outputs[index];
		code.execution_count = output ? 1 : null;
		code.outputs = output ? outputJson(output) : [];
		return code;
	});

	const notebook = {
		nbformat: 4,
		nbformat_minor: 5,
		metadata: {
			kernelspec: { display_name: "Python 3 (CodeBat)", language: "python", name: "python3" },
			language_info: { name: "python", version: "3.12.1" },
		},
		cells,
	};
	return `${JSON.stringify(notebook, null, 2)}\n`;
}
