/**
 * Debug events come from `sys.settrace` in the Pyodide worker.
 *
 * The live debugger blocks the worker with Atomics.wait while it is paused, so
 * the UI can step a run that is still executing. The parser also accepts a
 * recorded trace for older saved sessions.
 */

export interface DebugVariable {
	name: string;
	type: string;
	value: string;
}

export interface DebugStackFrame {
	function: string;
	line: number;
}

export interface DebugEvent {
	kind: "line" | "call" | "return" | "exception";
	line: number;
	function: string;
	depth: number;
	stack: DebugStackFrame[];
	locals?: DebugVariable[];
	exception?: string;
}

export interface DebugTrace {
	events: DebugEvent[];
	truncated: boolean;
	error?: string;
}

export type StepCommand = "continue" | "over" | "into" | "out";
export type DebugCommand = StepCommand | "stop";

function asNumber(value: unknown, fallback: number): number {
	const number = typeof value === "number" ? value : Number(value);
	return Number.isFinite(number) ? number : fallback;
}

function asString(value: unknown, fallback = ""): string {
	return typeof value === "string" ? value : fallback;
}

function asArray(value: unknown): unknown[] {
	return Array.isArray(value) ? value : [];
}

function parseVariable(raw: unknown): DebugVariable | null {
	if (!raw || typeof raw !== "object") return null;
	const record = raw as Record<string, unknown>;
	const name = asString(record.name);
	if (!name) return null;
	return {
		name,
		type: asString(record.type, "object") || "object",
		value: asString(record.value),
	};
}

function parseEvent(raw: unknown): DebugEvent | null {
	if (!raw || typeof raw !== "object") return null;
	const record = raw as Record<string, unknown>;
	const line = asNumber(record.line, 0);
	if (line <= 0) return null;

	const functionName = asString(record.function, "<module>") || "<module>";
	const depth = Math.max(0, asNumber(record.depth, 0));
	const rawKind = asString(record.kind, "line");
	const kind: DebugEvent["kind"] =
		rawKind === "call" || rawKind === "return" || rawKind === "exception" ? rawKind : "line";

	const stack = asArray(record.stack)
		.map((entry) => {
			if (!entry || typeof entry !== "object") return null;
			const frame = entry as Record<string, unknown>;
			return {
				function: asString(frame.function, "<module>") || "<module>",
				line: Math.max(0, asNumber(frame.line, 0)),
			};
		})
		.filter((entry): entry is DebugStackFrame => entry !== null);

	if (stack.length === 0) stack.push({ function: functionName, line });

	const locals = asArray(record.locals)
		.map(parseVariable)
		.filter((variable): variable is DebugVariable => variable !== null);

	const event: DebugEvent = { kind, line, function: functionName, depth, stack };
	if (locals.length > 0 || Array.isArray(record.locals)) event.locals = locals;
	const exception = asString(record.exception);
	if (exception) event.exception = exception;
	return event;
}

function arrayOrNull(value: unknown): unknown[] | null {
	if (!Array.isArray(value)) return null;
	const copy: unknown[] = [];
	for (const item of value) copy.push(item);
	return copy;
}

function eventArrayOf(parsed: unknown): unknown[] | null {
	const direct = arrayOrNull(parsed);
	if (direct) return direct;
	if (!parsed || typeof parsed !== "object") return null;
	const record = parsed as Record<string, unknown>;
	const events = arrayOrNull(record.events);
	if (events) return events;
	if (record.trace && typeof record.trace === "object") {
		const nested = record.trace as Record<string, unknown>;
		const nestedEvents = arrayOrNull(nested.events);
		if (nestedEvents) return nestedEvents;
	}
	if (record.result && typeof record.result === "object") {
		const nested = record.result as Record<string, unknown>;
		const nestedEvents = arrayOrNull(nested.events);
		if (nestedEvents) return nestedEvents;
	}
	return null;
}

/** Never throws: a broken trace becomes an empty trace with a readable error. */
export function parseDebugTrace(json: string): DebugTrace {
	let parsed: unknown;
	try {
		parsed = JSON.parse(json) as unknown;
	} catch {
		return { events: [], truncated: false, error: "The debugger trace is not valid JSON." };
	}

	const rawEvents = eventArrayOf(parsed);
	if (!rawEvents) {
		return { events: [], truncated: false, error: "The debugger trace has no events." };
	}

	const events = rawEvents
		.map(parseEvent)
		.filter((event): event is DebugEvent => event !== null);

	const record = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
	const nested =
		record.trace && typeof record.trace === "object"
			? (record.trace as Record<string, unknown>)
			: record;
	const truncated = nested.truncated === true || record.truncated === true;
	const error = asString(nested.error) || asString(record.error);

	if (events.length === 0 && error) return { events, truncated, error };
	if (events.length === 0) {
		return { events, truncated, error: "The debugger trace has no line events." };
	}
	return error ? { events, truncated, error } : { events, truncated };
}

/**
 * A cursor over a recorded trace. All methods are pure state moves, so the
 * panel can render from `current()` after every command.
 */
export class DebugSession {
	private index: number;
	private breakpointLines: Set<number>;
	private ended: boolean;

	constructor(
		private readonly trace: DebugTrace,
		breakpoints: Iterable<number> = [],
	) {
		this.breakpointLines = new Set([...breakpoints].filter((line) => line > 0));
		this.index = trace.events.length > 0 ? 0 : -1;
		this.ended = trace.events.length <= 1;
	}

	/** Pause at the first breakpoint, or at the first event when none is hit. */
	static start(trace: DebugTrace, breakpoints: number[] = []): DebugSession {
		const session = new DebugSession(trace, breakpoints);
		if (trace.events.length === 0) return session;
		const hit = trace.events.findIndex((event) => session.breakpointLines.has(event.line));
		const index = hit === -1 ? 0 : hit;
		session.index = index;
		session.ended = index >= trace.events.length - 1;
		return session;
	}

	get finished(): boolean {
		return this.ended;
	}

	get breakpoints(): ReadonlySet<number> {
		return this.breakpointLines;
	}

	get eventCount(): number {
		return this.trace.events.length;
	}

	current(): DebugEvent | null {
		if (this.index < 0 || this.index >= this.trace.events.length) return null;
		return this.trace.events[this.index];
	}

	currentIndex(): number {
		return this.index;
	}

	/** The breakpoint line the next Continue would stop on, for the UI hint. */
	nextBreakpointLine(): number | null {
		for (let i = this.index + 1; i < this.trace.events.length; i++) {
			const line = this.trace.events[i].line;
			if (this.breakpointLines.has(line)) return line;
		}
		return null;
	}

	toggleBreakpoint(line: number): void {
		if (!Number.isFinite(line) || line <= 0) return;
		if (this.breakpointLines.has(line)) this.breakpointLines.delete(line);
		else this.breakpointLines.add(line);
	}

	private findNext(predicate: (event: DebugEvent) => boolean): number {
		for (let i = this.index + 1; i < this.trace.events.length; i++) {
			if (predicate(this.trace.events[i])) return i;
		}
		return -1;
	}

	private moveTo(target: number): DebugEvent | null {
		if (this.index < 0) return null;
		const last = this.trace.events.length - 1;
		if (target < 0) {
			this.index = last;
			this.ended = true;
			return this.index >= 0 ? this.trace.events[this.index] : null;
		}
		this.index = Math.min(last, target);
		// A real stop, even on the last line, leaves the session open: the next
		// command is what reports the end.
		this.ended = false;
		return this.trace.events[this.index];
	}

	goTo(index: number): DebugEvent | null {
		if (this.trace.events.length === 0) return null;
		const clamped = Math.max(0, Math.min(this.trace.events.length - 1, Math.round(index)));
		this.index = clamped;
		this.ended = clamped >= this.trace.events.length - 1;
		return this.trace.events[clamped];
	}

	command(command: StepCommand): DebugEvent | null {
		const current = this.current();
		if (!current) return null;
		if (this.index >= this.trace.events.length - 1) {
			this.ended = true;
			return null;
		}

		let target = -1;
		switch (command) {
			case "continue":
				target = this.findNext((event) => this.breakpointLines.has(event.line));
				break;
			case "into":
				target = this.index + 1;
				break;
			case "over":
				target = this.findNext(
					(event) => event.depth <= current.depth && event.line !== current.line,
				);
				break;
			case "out":
				target = this.findNext((event) => event.depth < current.depth);
				break;
		}

		if (target === -1) {
			this.index = this.trace.events.length - 1;
			this.ended = true;
			return this.trace.events[this.index] ?? null;
		}
		return this.moveTo(target);
	}
}
