import { describe, expect, it } from "vitest";
import {
	RuntimePlanError,
	isSafeRuntimeFileName,
	pythonVersionOf,
	resolvePackageOrder,
	runtimeFileNames,
	totalBytes,
	type PyodideLock,
} from "../src/core/runtimePlan";

const LOCK: PyodideLock = {
	info: { version: "0.26.4", python: "3.12.7", pyodide_abi_version: "2024_0" },
	packages: {
		numpy: { file_name: "numpy.whl", depends: [] },
		pandas: {
			file_name: "pandas.whl",
			depends: ["numpy", "python-dateutil", "pytz"],
		},
		"python-dateutil": { file_name: "dateutil.whl", depends: ["six"] },
		six: { file_name: "six.whl", depends: [] },
		pytz: { file_name: "pytz.whl", depends: [] },
		matplotlib: { file_name: "matplotlib.whl", depends: ["numpy", "pillow"] },
		pillow: { file_name: "pillow.whl", depends: [] },
		circular: { file_name: "circular.whl", depends: ["circular"] },
	},
};

describe("resolvePackageOrder", () => {
	it("lists dependencies before dependents, once each", () => {
		const order = resolvePackageOrder(LOCK, ["pandas", "matplotlib"]);
		expect(order.indexOf("numpy")).toBeLessThan(order.indexOf("pandas"));
		expect(order.indexOf("six")).toBeLessThan(order.indexOf("python-dateutil"));
		expect(order.indexOf("python-dateutil")).toBeLessThan(order.indexOf("pandas"));
		expect(order.filter((name) => name === "numpy")).toHaveLength(1);
	});

	it("survives circular dependencies", () => {
		expect(resolvePackageOrder(LOCK, ["circular"])).toEqual(["circular"]);
	});

	it("rejects unknown packages", () => {
		expect(() => resolvePackageOrder(LOCK, ["does-not-exist"])).toThrow(RuntimePlanError);
	});
});

describe("runtimeFileNames", () => {
	it("includes the lock, the core files and the wheels", () => {
		const files = runtimeFileNames(LOCK, ["numpy", "pandas"]);
		expect(files.slice(0, 5)).toEqual([
			"pyodide-lock.json",
			"pyodide.js",
			"pyodide.asm.js",
			"pyodide.asm.wasm",
			"python_stdlib.zip",
		]);
		expect(files).toContain("numpy.whl");
		expect(files).toContain("pandas.whl");
		expect(files).toContain("dateutil.whl");
		expect(new Set(files).size).toBe(files.length);
	});

	it("refuses wheel names that could escape the cache folder", () => {
		const hostile: PyodideLock = {
			packages: { bad: { file_name: "../../evil.whl", depends: [] } },
		};
		expect(() => runtimeFileNames(hostile, ["bad"])).toThrow(RuntimePlanError);
		expect(isSafeRuntimeFileName("numpy.whl")).toBe(true);
		expect(isSafeRuntimeFileName("a/b.whl")).toBe(false);
		expect(isSafeRuntimeFileName("..")).toBe(false);
	});

	it("reports the Python version from the lock", () => {
		expect(pythonVersionOf(LOCK)).toBe("Python 3.12.7");
		expect(pythonVersionOf({ packages: {} })).toBeNull();
		expect(totalBytes([1, 2, 3])).toBe(6);
	});
});
