import { describe, expect, it } from "vitest";
import {
	BASE_PACKAGE_NAMES,
	BUNDLED_PACKAGE_NAMES,
	ML_PACKAGES,
	PACKAGE_SPECS,
	UNSUPPORTED_PACKAGES,
	addSaved,
	buildPackageRows,
	defaultSavedPackages,
	packageTotals,
	removeSaved,
	unsupportedRows,
	type PackageRow,
} from "../src/ide/packages";

describe("package catalogue", () => {
	it("keeps the ML stack, Black and mypy bundled; the other extras online", () => {
		expect(ML_PACKAGES.map((spec) => spec.name)).toEqual([
			"numpy",
			"pandas",
			"matplotlib",
			"scipy",
			"scikit-learn",
			"statsmodels",
			"sympy",
			"pillow",
			"pytest",
			"black",
			"mypy",
			"seaborn",
			"openpyxl",
		]);
		expect(BUNDLED_PACKAGE_NAMES).toEqual([
			"numpy",
			"pandas",
			"matplotlib",
			"scipy",
			"scikit-learn",
			"statsmodels",
			"sympy",
			"pillow",
			"pytest",
			"black",
			"mypy",
		]);
		expect(BUNDLED_PACKAGE_NAMES).not.toContain("seaborn");
		expect(ML_PACKAGES.find((spec) => spec.name === "black")?.support).toBe("bundled");
		expect(ML_PACKAGES.find((spec) => spec.name === "mypy")?.support).toBe("bundled");
		expect(ML_PACKAGES.find((spec) => spec.name === "seaborn")?.support).toBe("online");
		expect(ML_PACKAGES.find((spec) => spec.name === "seaborn")?.reason).toContain("micropip");
	});

	it("marks every unsupported package as cannot with a reason", () => {
		expect(UNSUPPORTED_PACKAGES.length).toBeGreaterThan(0);
		for (const spec of UNSUPPORTED_PACKAGES) {
			expect(spec.support).toBe("cannot");
			expect(spec.reason).toBeTruthy();
		}
		expect(UNSUPPORTED_PACKAGES.map((spec) => spec.name).join(" ")).toContain("torch");
		expect(PACKAGE_SPECS).toHaveLength(ML_PACKAGES.length + UNSUPPORTED_PACKAGES.length);
	});

	it("starts with the base packages saved", () => {
		expect(defaultSavedPackages()).toEqual([...BASE_PACKAGE_NAMES]);
		expect(defaultSavedPackages()).not.toBe(BASE_PACKAGE_NAMES);
	});
});

describe("saved package list", () => {
	it("trims, ignores empty names and does not duplicate", () => {
		expect(addSaved([], " numpy ")).toEqual(["numpy"]);
		expect(addSaved(["numpy"], "numpy")).toEqual(["numpy"]);
		expect(addSaved(["numpy"], "  ")).toEqual(["numpy"]);
		expect(addSaved(["numpy"], "scipy")).toEqual(["numpy", "scipy"]);
	});

	it("removes by exact name and leaves the rest", () => {
		expect(removeSaved(["numpy", "scipy", "pandas"], "scipy")).toEqual(["numpy", "pandas"]);
		expect(removeSaved(["numpy"], "scipy")).toEqual(["numpy"]);
	});
});

describe("buildPackageRows", () => {
	it("matches installed packages by name, ignoring case", () => {
		const rows = buildPackageRows(
			ML_PACKAGES,
			[{ name: "NumPy", version: "9.9.9", sizeBytes: 10 }],
			["numpy"],
		);
		const numpy = rows.find((row) => row.name === "numpy");
		expect(numpy?.installed).toBe(true);
		expect(numpy?.installedVersion).toBe("9.9.9");
		expect(numpy?.saved).toBe(true);
	});

	it("matches an installed distribution by its import name", () => {
		const rows = buildPackageRows(ML_PACKAGES, [{ name: "PIL", version: "10.2.0", sizeBytes: 1 }], []);
		expect(rows.find((row) => row.name === "pillow")?.installed).toBe(true);
	});

	it("falls back to the catalogue version when nothing is installed", () => {
		const rows = buildPackageRows(ML_PACKAGES, [], []);
		expect(rows.find((row) => row.name === "numpy")?.installedVersion).toBe("1.26.4");
		expect(rows.find((row) => row.name === "black")?.installedVersion).toBe("24.4.2");
		expect(rows.find((row) => row.name === "seaborn")?.installedVersion).toBe("0.13.2");
		expect(rows.find((row) => row.name === "numpy")?.installed).toBe(false);
	});

	it("keeps saved names case sensitive", () => {
		const rows = buildPackageRows(ML_PACKAGES, [], ["NumPy"]);
		expect(rows.find((row) => row.name === "numpy")?.saved).toBe(false);
	});

	it("returns one row per spec in order", () => {
		const rows = buildPackageRows(ML_PACKAGES.slice(0, 3), [], []);
		expect(rows.map((row) => row.name)).toEqual(["numpy", "pandas", "matplotlib"]);
	});

	it("builds unsupported rows with no install state", () => {
		const rows = unsupportedRows();
		expect(rows).toHaveLength(UNSUPPORTED_PACKAGES.length);
		expect(rows.every((row) => !row.installed && !row.saved && row.support === "cannot")).toBe(true);
	});
});

describe("packageTotals", () => {
	it("adds installed and saved wheel sizes separately", () => {
		const rows: PackageRow[] = [
			{ name: "a", importName: "a", summary: "", support: "bundled", installed: true, installedVersion: "1", saved: true, sizeBytes: 100 },
			{ name: "b", importName: "b", summary: "", support: "bundled", installed: true, installedVersion: "1", saved: false, sizeBytes: 50 },
			{ name: "c", importName: "c", summary: "", support: "online", installed: false, installedVersion: null, saved: true, sizeBytes: 25 },
			{ name: "d", importName: "d", summary: "", support: "cannot", installed: false, installedVersion: null, saved: false },
		];
		expect(packageTotals(rows, 1000)).toEqual({
			installedBytes: 150,
			savedBytes: 125,
			cacheBytes: 1000,
		});
	});
});
