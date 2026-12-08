import { stripAnsi } from "./output";

export interface TracebackFrame {
	file: string;
	line: number | null;
	func: string | null;
	source: string | null;
	isUserCode: boolean;
}

export interface ParsedTraceback {
	frames: TracebackFrame[];
	exceptionType: string;
	exceptionMessage: string;
	userFrame: TracebackFrame | null;
	raw: string;
}

const FRAME_PATTERN = /^\s+File "(?<file>[^"]*)", line (?<line>\d+)(?:, in (?<func>.*?))?\s*$/;
const CARET_PATTERN = /^\s*[\^~]+\s*$/;
const TRACEBACK_HEADER = /^\s*Traceback \(most recent call last\):\s*$/;
const CHAIN_MARKER = /^(During handling of the above exception|The above exception was the direct cause)/;

/**
 * CodeBat compiles the buffer the user is editing as `<codebat>`. Pyodide's own
 * execution frame (`<exec>`) and library frames are noise in the pane.
 */
export function isUserCodeFrame(file: string): boolean {
	return file === "<codebat>" || file.startsWith("<codebat");
}

export function parseTraceback(raw: string): ParsedTraceback | null {
	const text = stripAnsi(raw)
		.replace(/\r\n?/g, "\n")
		.replace(/^PythonError:\s*/, "")
		.trimEnd();
	if (!text) return null;

	const lines = text.split("\n");

	// Chained exceptions end with the one that actually escaped.
	let sectionStart = 0;
	for (let i = lines.length - 1; i >= 0; i--) {
		if (TRACEBACK_HEADER.test(lines[i])) {
			sectionStart = i + 1;
			break;
		}
	}

	const hasHeader = lines.some((line) => TRACEBACK_HEADER.test(line));

	const frames: TracebackFrame[] = [];
	for (let i = sectionStart; i < lines.length; i++) {
		const match = FRAME_PATTERN.exec(lines[i]);
		if (!match?.groups) continue;

		let source: string | null = null;
		const next = lines[i + 1];
		if (next !== undefined && !FRAME_PATTERN.test(next) && !CARET_PATTERN.test(next) && /^\s{2,}\S/.test(next)) {
			source = next.trim();
		}

		const file = match.groups.file ?? "";
		frames.push({
			file,
			line: Number(match.groups.line),
			func: match.groups.func ?? null,
			source,
			isUserCode: isUserCodeFrame(file),
		});
	}

	// Plain log text is not a traceback.
	if (!hasHeader && frames.length === 0) return null;

	// The exception itself: the last unindented, non-frame line.
	let exceptionLine = -1;
	for (let i = lines.length - 1; i >= sectionStart; i--) {
		const line = lines[i];
		if (!line.trim()) continue;
		if (CARET_PATTERN.test(line)) continue;
		if (FRAME_PATTERN.test(line)) continue;
		if (TRACEBACK_HEADER.test(line)) continue;
		if (/^\s/.test(line)) continue;
		if (CHAIN_MARKER.test(line)) continue;
		exceptionLine = i;
		break;
	}
	if (exceptionLine === -1) return null;

	const tail = lines.slice(exceptionLine);
	const first = tail[0];
	const colon = first.indexOf(":");
	const exceptionType = (colon === -1 ? first : first.slice(0, colon)).trim();
	if (!exceptionType) return null;

	const continuation = tail
		.slice(1)
		.map((line) => line.trimEnd())
		.filter((line) => line.trim() !== "");
	let exceptionMessage = colon === -1 ? "" : first.slice(colon + 1).trim();
	if (continuation.length > 0) {
		exceptionMessage = [exceptionMessage, ...continuation].filter(Boolean).join("\n");
	}

	const userFrame = [...frames].reverse().find((frame) => frame.isUserCode) ?? null;
	return { frames, exceptionType, exceptionMessage, userFrame, raw: text };
}

export function tracebackHeadline(parsed: ParsedTraceback): string {
	const firstMessageLine = parsed.exceptionMessage.split("\n")[0]?.trim() ?? "";
	const base = firstMessageLine ? `${parsed.exceptionType}: ${firstMessageLine}` : parsed.exceptionType;
	return parsed.userFrame?.line != null ? `${base} (line ${parsed.userFrame.line})` : base;
}

export function frameLocation(frame: TracebackFrame): string {
	const parts: string[] = [];
	if (frame.line != null) parts.push(`line ${frame.line}`);
	if (frame.func) parts.push(`in ${frame.func}`);
	return parts.join(", ");
}

/** Editor line to jump to for this traceback, if it points at user code. */
export function tracebackLine(parsed: ParsedTraceback | null): number | null {
	return parsed?.userFrame?.line ?? null;
}
