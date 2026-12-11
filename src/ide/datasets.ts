/**
 * Dataset helpers. CSV preview and type guessing run here in JavaScript so the
 * browser works before Python starts; Excel, parquet and images are profiled by
 * Python because they need pandas, openpyxl or Pillow.
 */
import { extensionOf } from "../core/paths";

export type DatasetKind = "csv" | "tsv" | "excel" | "parquet" | "image" | "unknown";

export function datasetKind(path: string): DatasetKind {
	switch (extensionOf(path)) {
		case "csv":
			return "csv";
		case "tsv":
			return "tsv";
		case "xlsx":
		case "xlsm":
		case "xls":
			return "excel";
		case "parquet":
			return "parquet";
		case "png":
		case "jpg":
		case "jpeg":
		case "gif":
		case "bmp":
		case "webp":
		case "tif":
		case "tiff":
			return "image";
		default:
			return "unknown";
	}
}

export interface ParsedCsv {
	header: string[];
	rows: string[][];
	truncated: boolean;
	delimiter: string;
}

function detectDelimiter(text: string): string {
	const firstLine = text.slice(0, text.indexOf("\n") === -1 ? text.length : text.indexOf("\n"));
	let best = ",";
	let bestCount = 0;
	for (const delimiter of [",", ";", "\t", "|"]) {
		let count = 0;
		let quoted = false;
		for (const char of firstLine) {
			if (char === '"') quoted = !quoted;
			else if (char === delimiter && !quoted) count++;
		}
		if (count > bestCount) {
			best = delimiter;
			bestCount = count;
		}
	}
	return best;
}

/** RFC 4180-style parsing with quoted fields and embedded newlines. */
export function parseCsv(
	text: string,
	options: { delimiter?: string; maxRows?: number } = {},
): ParsedCsv {
	const maxRows = options.maxRows ?? 100;
	const delimiter = options.delimiter ?? detectDelimiter(text);
	const rows: string[][] = [];
	let row: string[] = [];
	let field = "";
	let quoted = false;
	let index = 0;
	let truncated = false;

	const pushRow = (): void => {
		row.push(field);
		field = "";
		if (row.some((cell) => cell.trim() !== "")) rows.push(row);
		row = [];
	};

	while (index < text.length) {
		const char = text[index];
		if (quoted) {
			if (char === '"') {
				if (text[index + 1] === '"') {
					field += '"';
					index += 2;
					continue;
				}
				quoted = false;
				index++;
				continue;
			}
			field += char;
			index++;
			continue;
		}
		if (char === '"') {
			quoted = true;
			index++;
			continue;
		}
		if (char === delimiter) {
			row.push(field);
			field = "";
			index++;
			continue;
		}
		if (char === "\n" || char === "\r") {
			if (char === "\r" && text[index + 1] === "\n") index++;
			index++;
			pushRow();
			if (rows.length > maxRows) {
				truncated = true;
				break;
			}
			continue;
		}
		field += char;
		index++;
	}

	if (!truncated && (field !== "" || row.length > 0)) pushRow();

	const header = rows.shift() ?? [];
	return {
		header: header.map((name) => name.trim()),
		rows: rows.slice(0, maxRows),
		truncated,
		delimiter,
	};
}

const INT_PATTERN = /^[+-]?\d+$/;
const FLOAT_PATTERN = /^[+-]?(\d+\.\d*|\.\d+|\d+)([eE][+-]?\d+)?$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2})?)?$/;

export function inferDtype(values: readonly string[]): string {
	const present = values.filter((value) => value.trim() !== "" && value.trim().toLowerCase() !== "nan");
	if (present.length === 0) return "object";
	if (present.every((value) => /^(true|false)$/i.test(value.trim()))) return "bool";
	if (present.every((value) => INT_PATTERN.test(value.trim()))) return "int64";
	if (present.every((value) => FLOAT_PATTERN.test(value.trim()))) return "float64";
	if (present.every((value) => DATE_PATTERN.test(value.trim()))) return "datetime64[ns]";
	return "object";
}

export interface DatasetColumn {
	name: string;
	dtype: string;
	nulls: number | null;
}

export interface DatasetSummary {
	path: string;
	kind: DatasetKind;
	shape: [number, number];
	columns: DatasetColumn[];
	preview: string[][];
	truncated: boolean;
	note: string | null;
}

export function formatCell(value: unknown): string {
	if (value === null || value === undefined) return "NaN";
	if (typeof value === "number") {
		if (Number.isInteger(value)) return String(value);
		return String(Number(value.toFixed(6)));
	}
	if (typeof value === "boolean") return value ? "True" : "False";
	return String(value);
}

/** Python sends {shape, columns, preview, note}; accept small variations. */
export function parseDatasetSummary(json: string, path: string, kind: DatasetKind): DatasetSummary {
	let raw: unknown;
	try {
		raw = JSON.parse(json);
	} catch {
		return {
			path,
			kind,
			shape: [0, 0],
			columns: [],
			preview: [],
			truncated: false,
			note: "Python did not send a readable dataset summary.",
		};
	}
	if (!raw || typeof raw !== "object") {
		return { path, kind, shape: [0, 0], columns: [], preview: [], truncated: false, note: null };
	}
	const value = raw as {
		shape?: unknown;
		columns?: unknown;
		preview?: unknown;
		note?: unknown;
		truncated?: unknown;
	};

	const shape = Array.isArray(value.shape) && value.shape.length === 2
		? ([Number(value.shape[0]) || 0, Number(value.shape[1]) || 0] as [number, number])
		: ([0, 0] as [number, number]);

	const columns: DatasetColumn[] = Array.isArray(value.columns)
		? value.columns.map((column) => {
				if (typeof column === "string") return { name: column, dtype: "object", nulls: null };
				const item = (column ?? {}) as { name?: unknown; dtype?: unknown; nulls?: unknown };
				return {
					name: String(item.name ?? ""),
					dtype: String(item.dtype ?? "object"),
					nulls: typeof item.nulls === "number" ? item.nulls : null,
				};
			})
		: [];

	const preview = Array.isArray(value.preview)
		? value.preview
				.filter((row): row is unknown[] => Array.isArray(row))
				.map((row) => row.map((cell) => formatCell(cell)))
		: [];

	return {
		path,
		kind,
		shape,
		columns,
		preview,
		truncated: value.truncated === true,
		note: typeof value.note === "string" && value.note ? value.note : null,
	};
}

/** The first rows of a CSV, without Python. */
export function csvSummary(path: string, text: string, kind: DatasetKind = "csv"): DatasetSummary {
	const parsed = parseCsv(text, { maxRows: 25 });
	const columns: DatasetColumn[] = parsed.header.map((name, column) => {
		const values = parsed.rows.map((row) => row[column] ?? "");
		return {
			name,
			dtype: inferDtype(values),
			nulls: values.filter((value) => value.trim() === "").length,
		};
	});
	const totalRows = Math.max(
		0,
		text.split(/\r?\n/).filter((line, index) => index > 0 && line.trim() !== "").length,
	);
	return {
		path,
		kind,
		shape: [totalRows, parsed.header.length],
		columns,
		preview: parsed.rows,
		truncated: parsed.truncated,
		note: parsed.truncated ? "Showing the first 25 rows; Python gives the exact shape." : null,
	};
}

export function shapeLabel(summary: DatasetSummary): string {
	return `${summary.shape[0].toLocaleString()} rows × ${summary.shape[1].toLocaleString()} columns`;
}
