import { describe, expect, it } from "vitest";
import { isSafeRuntimeFileName } from "../src/core/runtimePlan";
import {
	BLACK_WHEELS,
	EXTRA_WHEELS,
	OFFLINE_WHEEL_BYTES,
	OFFLINE_WHEEL_NAMES,
	OFFLINE_WHEELS,
	wheelFor,
} from "../src/runtime/offlineWheels";

describe("offline Black wheels", () => {
	it("has one safe file per wheel with a pinned HTTPS URL", () => {
		const names = new Set<string>();
		for (const wheel of OFFLINE_WHEELS) {
			expect(names.has(wheel.name)).toBe(false);
			names.add(wheel.name);
			expect(isSafeRuntimeFileName(wheel.fileName)).toBe(true);
			expect(wheel.url.startsWith("https://files.pythonhosted.org/")).toBe(true);
			expect(wheel.url.endsWith(`/${wheel.fileName}`)).toBe(true);
			expect(wheel.sha256).toMatch(/^[0-9a-f]{64}$/);
			expect(wheel.bytes).toBeGreaterThan(0);
		}
	});

	it("installs dependencies before Black", () => {
		expect(BLACK_WHEELS[BLACK_WHEELS.length - 1].name).toBe("black");
		expect(OFFLINE_WHEEL_NAMES).toContain("pathspec-0.12.1-py3-none-any.whl");
		expect(OFFLINE_WHEEL_NAMES).toContain("platformdirs-4.2.2-py3-none-any.whl");
		expect(OFFLINE_WHEEL_NAMES).toContain("mypy_extensions-1.0.0-py3-none-any.whl");
		expect(OFFLINE_WHEEL_NAMES).toContain("typing_extensions-4.12.2-py3-none-any.whl");
		expect(EXTRA_WHEELS.map((wheel) => wheel.name)).toEqual([
			"seaborn",
			"openpyxl",
			"et_xmlfile",
		]);
	});

	it("matches the sizes the consent dialog adds up", () => {
		expect(OFFLINE_WHEEL_BYTES).toBe(861_278);
		expect(OFFLINE_WHEEL_BYTES).toBe(
			OFFLINE_WHEELS.reduce((sum, wheel) => sum + wheel.bytes, 0),
		);
	});

	it("finds a wheel by its file name and nothing else", () => {
		expect(wheelFor("black-24.4.2-py3-none-any.whl")?.name).toBe("black");
		expect(wheelFor("not-a-wheel.whl")).toBeNull();
	});
});
