import { describe, expect, it } from "vitest";
import {
	DebugSession,
	parseDebugTrace,
	type DebugEvent,
	type DebugTrace,
} from "../src/ide/debugger";

function makeEvent(partial: Partial<DebugEvent> & { line: number; depth: number; function: string }): DebugEvent {
	return {
		kind: "line",
		line: partial.line,
		function: partial.function,
		depth: partial.depth,
		stack: partial.stack ?? [{ function: partial.function, line: partial.line }],
		...(partial.kind ? { kind: partial.kind } : {}),
		...(partial.locals ? { locals: partial.locals } : {}),
		...(partial.exception ? { exception: partial.exception } : {}),
	};
}

function traceOf(events: DebugEvent[], truncated = false): DebugTrace {
	return parseDebugTrace(JSON.stringify({ events, truncated }));
}

/**
 * e0 main:1   e1 helper:3 (call)   e2 helper:4   e3 inner:5 (call)
 * e4 inner:6  e5 helper:5 (return) e6 helper:7  e7 main:3 (return) e8 main:9
 */
const EVENTS: DebugEvent[] = [
	makeEvent({ line: 1, depth: 0, function: "main" }),
	makeEvent({ line: 3, depth: 1, function: "helper", kind: "call", stack: [{ function: "main", line: 1 }, { function: "helper", line: 3 }] }),
	makeEvent({ line: 4, depth: 1, function: "helper", stack: [{ function: "main", line: 1 }, { function: "helper", line: 4 }] }),
	makeEvent({ line: 5, depth: 2, function: "inner", kind: "call", stack: [{ function: "main", line: 1 }, { function: "helper", line: 4 }, { function: "inner", line: 5 }] }),
	makeEvent({ line: 6, depth: 2, function: "inner", stack: [{ function: "main", line: 1 }, { function: "helper", line: 4 }, { function: "inner", line: 6 }] }),
	makeEvent({ line: 5, depth: 1, function: "helper", kind: "return", stack: [{ function: "main", line: 1 }, { function: "helper", line: 5 }] }),
	makeEvent({ line: 7, depth: 1, function: "helper", stack: [{ function: "main", line: 1 }, { function: "helper", line: 7 }] }),
	makeEvent({ line: 3, depth: 0, function: "main", kind: "return", stack: [{ function: "main", line: 3 }] }),
	makeEvent({ line: 9, depth: 0, function: "main", stack: [{ function: "main", line: 9 }] }),
];

describe("parseDebugTrace", () => {
	it("reads events, stacks, locals and flags", () => {
		const trace = parseDebugTrace(
			JSON.stringify({
				events: [
					{
						kind: "exception",
						line: 4,
						function: "work",
						depth: 0,
						stack: [{ function: "work", line: 4 }],
						locals: [{ name: "x", type: "int", value: "3" }],
						exception: "ZeroDivisionError",
					},
				],
				truncated: true,
			}),
		);
		expect(trace.events).toHaveLength(1);
		expect(trace.events[0].kind).toBe("exception");
		expect(trace.events[0].exception).toBe("ZeroDivisionError");
		expect(trace.events[0].locals?.[0].name).toBe("x");
		expect(trace.truncated).toBe(true);
	});

	it("accepts a bare array and fills missing fields", () => {
		const trace = parseDebugTrace(JSON.stringify([{ line: 2 }]));
		expect(trace.events).toHaveLength(1);
		expect(trace.events[0].function).toBe("<module>");
		expect(trace.events[0].depth).toBe(0);
		expect(trace.events[0].stack).toEqual([{ function: "<module>", line: 2 }]);
	});

	it("accepts a nested trace object", () => {
		const trace = parseDebugTrace(JSON.stringify({ trace: { events: [{ line: 7, function: "f" }] } }));
		expect(trace.events[0].line).toBe(7);
		expect(trace.events[0].function).toBe("f");
	});

	it("returns a readable error instead of throwing", () => {
		const invalid = parseDebugTrace("{not json");
		expect(invalid.events).toEqual([]);
		expect(invalid.error).toContain("not valid JSON");
		expect(parseDebugTrace("{}").error).toBeTruthy();
		expect(parseDebugTrace(JSON.stringify({ events: [] })).error).toBeTruthy();
	});

	it("drops events without a line", () => {
		expect(parseDebugTrace(JSON.stringify({ events: [{ line: 0 }, { line: 3 }] })).events).toHaveLength(1);
	});
});

describe("DebugSession", () => {
	it("starts at the first breakpoint, else at the first event", () => {
		expect(DebugSession.start(traceOf(EVENTS), [4, 9]).current()?.line).toBe(4);
		expect(DebugSession.start(traceOf(EVENTS), []).current()?.line).toBe(1);
		expect(DebugSession.start(traceOf(EVENTS), [99]).current()?.line).toBe(1);
	});

	it("continues to the next breakpoint and then finishes", () => {
		const session = DebugSession.start(traceOf(EVENTS), [4, 9]);
		expect(session.command("continue")?.line).toBe(9);
		expect(session.finished).toBe(false);
		expect(session.command("continue")).toBeNull();
		expect(session.finished).toBe(true);
	});

	it("steps into the next event", () => {
		const session = DebugSession.start(traceOf(EVENTS));
		const next = session.command("into");
		expect(next?.function).toBe("helper");
		expect(next?.line).toBe(3);
	});

	it("steps over calls of deeper frames", () => {
		const session = DebugSession.start(traceOf(EVENTS));
		session.goTo(2);
		const next = session.command("over");
		expect(next?.function).toBe("helper");
		expect(next?.line).toBe(5);
	});

	it("steps out of the current function", () => {
		const session = DebugSession.start(traceOf(EVENTS));
		session.goTo(4);
		const next = session.command("out");
		expect(next?.depth).toBe(1);
		expect(next?.line).toBe(5);
	});

	it("finishes at the last event when no step target exists", () => {
		const session = DebugSession.start(traceOf(EVENTS));
		const next = session.command("out");
		expect(next?.line).toBe(9);
		expect(session.finished).toBe(true);
	});

	it("reports the next breakpoint line", () => {
		const session = DebugSession.start(traceOf(EVENTS), [4, 9]);
		expect(session.nextBreakpointLine()).toBe(9);
		session.goTo(8);
		expect(session.nextBreakpointLine()).toBeNull();
	});

	it("toggles breakpoints", () => {
		const session = new DebugSession(traceOf(EVENTS), [4]);
		expect(session.breakpoints.has(4)).toBe(true);
		session.toggleBreakpoint(4);
		expect(session.breakpoints.has(4)).toBe(false);
		session.toggleBreakpoint(9);
		expect(session.breakpoints.has(9)).toBe(true);
		session.toggleBreakpoint(0);
		expect(session.breakpoints.size).toBe(1);
	});

	it("jumps by index and clamps", () => {
		const session = DebugSession.start(traceOf(EVENTS));
		expect(session.goTo(4)?.line).toBe(6);
		expect(session.finished).toBe(false);
		expect(session.goTo(99)?.line).toBe(9);
		expect(session.finished).toBe(true);
		expect(session.goTo(0)?.line).toBe(1);
		expect(session.finished).toBe(false);
	});

	it("handles an empty trace", () => {
		const session = DebugSession.start({ events: [], truncated: false });
		expect(session.current()).toBeNull();
		expect(session.finished).toBe(true);
		expect(session.command("into")).toBeNull();
	});
});
