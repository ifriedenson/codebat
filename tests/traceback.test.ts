import { describe, expect, it } from "vitest";
import { frameLocation, parseTraceback, tracebackHeadline, tracebackLine } from "../src/core/traceback";

const DIVISION = [
	"Traceback (most recent call last):",
	'  File "<codebat>", line 7, in <module>',
	"    print(1 / 0)",
	"          ~~^~~",
	"ZeroDivisionError: division by zero",
].join("\n");

describe("parseTraceback", () => {
	it("finds the user frame, its source line and the exception", () => {
		const parsed = parseTraceback(DIVISION);
		expect(parsed).not.toBeNull();
		expect(parsed?.exceptionType).toBe("ZeroDivisionError");
		expect(parsed?.exceptionMessage).toBe("division by zero");
		expect(parsed?.userFrame?.line).toBe(7);
		expect(parsed?.userFrame?.source).toBe("print(1 / 0)");
		expect(parsed?.userFrame?.isUserCode).toBe(true);
		expect(tracebackLine(parsed)).toBe(7);
		expect(tracebackHeadline(parsed!)).toBe("ZeroDivisionError: division by zero (line 7)");
	});

	it("handles a SyntaxError without an 'in <module>' part", () => {
		const raw = ["  File \"<codebat>\", line 2", "    x = (", "        ^", "SyntaxError: '(' was never closed"].join(
			"\n",
		);
		const parsed = parseTraceback(raw);
		expect(parsed?.exceptionType).toBe("SyntaxError");
		expect(parsed?.userFrame?.line).toBe(2);
		expect(parsed?.userFrame?.source).toBe("x = (");
	});

	it("keeps only the final exception of a chain", () => {
		const raw = [
			"Traceback (most recent call last):",
			'  File "<codebat>", line 1, in <module>',
			"ValueError: first",
			"",
			"During handling of the above exception, another exception occurred:",
			"",
			"Traceback (most recent call last):",
			'  File "<codebat>", line 3, in <module>',
			"TypeError: second",
		].join("\n");
		const parsed = parseTraceback(raw);
		expect(parsed?.exceptionType).toBe("TypeError");
		expect(parsed?.exceptionMessage).toBe("second");
		expect(parsed?.frames).toHaveLength(1);
	});

	it("marks library frames as not user code", () => {
		const raw = [
			"Traceback (most recent call last):",
			'  File "<codebat>", line 2, in <module>',
			'  File "/lib/python312.zip/site-packages/numpy/core/getlimits.py", line 505, in __init__',
			"AttributeError: 'NoneType' object has no attribute 'dtype'",
		].join("\n");
		const parsed = parseTraceback(raw);
		expect(parsed?.userFrame?.file).toBe("<codebat>");
		expect(parsed?.frames.filter((frame) => frame.isUserCode)).toHaveLength(1);
		expect(frameLocation(parsed!.frames[1])).toBe("line 505, in __init__");
	});

	it("returns null for ordinary log text and keeps multi-line messages", () => {
		expect(parseTraceback("hello\nworld")).toBeNull();
		expect(parseTraceback("")).toBeNull();

		const raw = ["Traceback (most recent call last):", '  File "<codebat>", line 1, in <module>', "KeyError: 'a'"].join(
			"\n",
		);
		expect(parseTraceback(raw)?.exceptionType).toBe("KeyError");
	});

	it("treats Pyodide's own <exec> frame as noise", () => {
		const raw = ["Traceback (most recent call last):", '  File "<exec>", line 1, in <module>', '  File "<codebat>", line 4, in <module>', "NameError: name 'x' is not defined"].join("\n");
		const parsed = parseTraceback(raw);
		expect(parsed?.frames.filter((frame) => frame.isUserCode)).toHaveLength(1);
		expect(parsed?.userFrame?.line).toBe(4);
	});

	it("tolerates the PythonError prefix Pyodide adds", () => {
		const parsed = parseTraceback(`PythonError: ${DIVISION}`);
		expect(parsed?.exceptionType).toBe("ZeroDivisionError");
	});
});
