/**
 * The package catalogue: what CodeBat can load, what must come from the
 * network once, and what cannot run in WebAssembly at all. The UI and
 * docs/pycharm-parity.md use the same list, so no claim lives in only one
 * place.
 */

export type PackageSupport = "bundled" | "online" | "cannot";

export interface PackageSpec {
	name: string;
	importName: string;
	summary: string;
	support: PackageSupport;
	version?: string;
	/** Wheel size in bytes, from the pinned Pyodide build. */
	sizeBytes?: number;
	reason?: string;
}

export interface InstalledPackage {
	name: string;
	version: string;
	sizeBytes: number | null;
}

export interface PackageRow extends PackageSpec {
	installed: boolean;
	installedVersion: string | null;
	saved: boolean;
}

/** All of these ship in the pinned Pyodide 0.26.4 full build. */
export const ML_PACKAGES: PackageSpec[] = [
	{
		name: "numpy",
		importName: "numpy",
		summary: "Arrays and numerical work.",
		support: "bundled",
		version: "1.26.4",
	},
	{
		name: "pandas",
		importName: "pandas",
		summary: "Tables, CSV and time series.",
		support: "bundled",
		version: "2.2.0",
	},
	{
		name: "matplotlib",
		importName: "matplotlib",
		summary: "Plots drawn as PNG in the pane.",
		support: "bundled",
		version: "3.5.2",
	},
	{
		name: "scipy",
		importName: "scipy",
		summary: "Optimisation, statistics and linear algebra.",
		support: "bundled",
		version: "1.12.0",
	},
	{
		name: "scikit-learn",
		importName: "sklearn",
		summary: "Classic machine learning models.",
		support: "bundled",
		version: "1.4.2",
	},
	{
		name: "statsmodels",
		importName: "statsmodels",
		summary: "Regression and statistical tests.",
		support: "bundled",
		version: "0.14.2",
	},
	{
		name: "sympy",
		importName: "sympy",
		summary: "Symbolic maths.",
		support: "bundled",
		version: "1.12",
	},
	{
		name: "pillow",
		importName: "PIL",
		summary: "Read and write images.",
		support: "bundled",
		version: "10.2.0",
	},
	{
		name: "pytest",
		importName: "pytest",
		summary: "Run tests inside the pane.",
		support: "bundled",
		version: "8.1.1",
	},
	{
		name: "seaborn",
		importName: "seaborn",
		summary: "Statistical plots on top of matplotlib.",
		support: "online",
		version: "0.13.2",
		reason: "Not in the Pyodide index. A pure-Python wheel, so micropip installs it once you are online.",
	},
	{
		name: "openpyxl",
		importName: "openpyxl",
		summary: "Read and write Excel .xlsx files.",
		support: "online",
		version: "3.1.5",
		reason: "Not in the Pyodide index. A pure-Python wheel installed with micropip when you need Excel files.",
	},
	{
		name: "black",
		importName: "black",
		summary: "Format Python the way PyCharm's Black plugin does.",
		support: "online",
		reason: "Pure Python, so it runs in WebAssembly, but its wheel is not part of the offline runtime. CodeBat installs it with micropip on first use; it must be installed again after a restart.",
	},
	{
		name: "mypy",
		importName: "mypy",
		summary: "Static type checking.",
		support: "online",
		reason: "Pure Python and it does run in WebAssembly. The wheel is installed with micropip on first use; it is not in the offline runtime and is installed again after a restart.",
	},
];

/**
 * These cannot run in CodeBat, and the UI says why next to the grayed-out
 * entry. Keeping them in the catalogue stops users from waiting for them.
 */
export const UNSUPPORTED_PACKAGES: PackageSpec[] = [
	{
		name: "torch / pytorch",
		importName: "torch",
		summary: "Deep learning with GPU or CPU kernels.",
		support: "cannot",
		reason: "It needs native CUDA or CPU kernels and has no WebAssembly build. Use scikit-learn for classic ML, or run PyTorch outside Obsidian.",
	},
	{
		name: "tensorflow",
		importName: "tensorflow",
		summary: "Deep learning.",
		support: "cannot",
		reason: "It needs native kernels and a GPU runtime; there is no WebAssembly build.",
	},
	{
		name: "xgboost / lightgbm / catboost",
		importName: "xgboost",
		summary: "Gradient boosting.",
		support: "cannot",
		reason: "These ship compiled C++ extensions only; WebAssembly cannot load them.",
	},
	{
		name: "pyarrow / fastparquet",
		importName: "pyarrow",
		summary: "Parquet files.",
		support: "cannot",
		reason: "Both need compiled native libraries. Parquet is not readable in CodeBat; save the table as CSV or Excel instead.",
	},
	{
		name: "native extensions",
		importName: "",
		summary: "Any package that compiles C, C++ or Rust at install time.",
		support: "cannot",
		reason: "Pyodide needs a wheel built for wasm32. pip cannot compile one inside the browser.",
	},
];

/** Packages CodeBat loads eagerly when Python starts. */
export const BASE_PACKAGE_NAMES = ["numpy", "pandas", "matplotlib"] as const;

/** Everything the runtime download includes; the rest load on first import. */
export const BUNDLED_PACKAGE_NAMES = ML_PACKAGES.filter(
	(spec) => spec.support === "bundled",
).map((spec) => spec.name);

export const PACKAGE_SPECS: PackageSpec[] = [...ML_PACKAGES, ...UNSUPPORTED_PACKAGES];

export function defaultSavedPackages(): string[] {
	return [...BASE_PACKAGE_NAMES];
}

export function addSaved(saved: readonly string[], name: string): string[] {
	const clean = name.trim();
	if (!clean || saved.includes(clean)) return [...saved];
	return [...saved, clean];
}

export function removeSaved(saved: readonly string[], name: string): string[] {
	return saved.filter((item) => item !== name);
}

export function buildPackageRows(
	specs: readonly PackageSpec[],
	installed: readonly InstalledPackage[],
	saved: readonly string[],
): PackageRow[] {
	const byName = new Map<string, InstalledPackage>();
	for (const item of installed) byName.set(item.name.toLowerCase(), item);

	return specs.map((spec) => {
		const match = byName.get(spec.name.toLowerCase()) ?? byName.get(spec.importName.toLowerCase());
		return {
			...spec,
			installed: Boolean(match),
			installedVersion: match?.version ?? spec.version ?? null,
			saved: saved.includes(spec.name),
		};
	});
}

/** Bytes in the runtime cache, and bytes of the packages the user kept. */
export function packageTotals(
	rows: readonly PackageRow[],
	cacheBytes: number,
): { installedBytes: number; savedBytes: number; cacheBytes: number } {
	let installedBytes = 0;
	let savedBytes = 0;
	for (const row of rows) {
		const size = row.sizeBytes ?? 0;
		if (row.installed) installedBytes += size;
		if (row.saved) savedBytes += size;
	}
	return { installedBytes, savedBytes, cacheBytes };
}

export function unsupportedRows(): PackageRow[] {
	return buildPackageRows(UNSUPPORTED_PACKAGES, [], []);
}
