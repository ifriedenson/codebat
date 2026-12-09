/**
 * Escape (0x1b) is built from its code so the pattern has no control character
 * literal in the source. The sequence is CSI ... final byte.
 */
const ESCAPE = String.fromCharCode(27);

export const ANSI_PATTERN = new RegExp(`${ESCAPE}\\[[0-9;?]*[ -/]*[@-~]`, "g");

export function stripAnsi(text: string): string {
	return text.replace(ANSI_PATTERN, "");
}

export function formatBytes(bytes: number, digits = 1): string {
	if (!Number.isFinite(bytes) || bytes < 0) return "size unknown";
	if (bytes < 1024) return `${Math.round(bytes)} B`;
	const units = ["KB", "MB", "GB", "TB"];
	let value = bytes / 1024;
	let unit = 0;
	while (value >= 1024 && unit < units.length - 1) {
		value /= 1024;
		unit++;
	}
	const rounded = value >= 100 ? value.toFixed(0) : value.toFixed(digits);
	return `${rounded} ${units[unit]}`;
}

export function formatDuration(milliseconds: number): string {
	if (!Number.isFinite(milliseconds) || milliseconds < 0) return "";
	if (milliseconds < 1000) return `${Math.round(milliseconds)} ms`;
	const seconds = milliseconds / 1000;
	if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 2 : 1)} s`;
	const minutes = Math.floor(seconds / 60);
	return `${minutes}m ${Math.round(seconds % 60)}s`;
}

/** The value of the last expression, the way a REPL would print it. */
export function formatResult(repr: string): string {
	const trimmed = repr.trimEnd();
	return trimmed === "" ? "None" : trimmed;
}

export interface TruncatedOutput {
	text: string;
	truncated: boolean;
	droppedCharacters: number;
}

/**
 * A runaway print loop can produce hundreds of megabytes of text. The pane
 * keeps the tail because that is where the error usually is.
 */
export function truncateOutput(text: string, limit: number): TruncatedOutput {
	if (text.length <= limit) {
		return { text, truncated: false, droppedCharacters: 0 };
	}
	const dropped = text.length - limit;
	const tail = text.slice(text.length - limit);
	return {
		text: `[... ${dropped} characters of earlier output dropped ...]\n${tail}`,
		truncated: true,
		droppedCharacters: dropped,
	};
}

export function describeRuntime(pyodideVersion: string, pythonVersion: string): string {
	const python = pythonVersion.trim().split(/\s+/)[0] || "Python";
	return `${python} · Pyodide ${pyodideVersion}`;
}

export function formatProgress(receivedBytes: number, totalBytes: number): string {
	if (totalBytes <= 0) return formatBytes(receivedBytes);
	const percent = Math.min(100, Math.round((receivedBytes / totalBytes) * 100));
	return `${percent}% · ${formatBytes(receivedBytes)} of ${formatBytes(totalBytes)}`;
}
