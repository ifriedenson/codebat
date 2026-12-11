import { describe, expect, it } from "vitest";
import {
	EMPTY_RUN_CONFIG,
	configPrelude,
	formatArguments,
	normalizeRunConfig,
	normalizeRunConfigs,
	parseArguments,
	vaultMountPath,
	workingDirectoryFor,
} from "../src/ide/runConfigs";

describe("parseArguments", () => {
	it("splits on whitespace", () => {
		expect(parseArguments("--input data.csv --limit 10")).toEqual(["--input", "data.csv", "--limit", "10"]);
	});

	it("keeps quoted spaces and strips the quotes", () => {
		expect(parseArguments(`--name "my model" 'second value'`)).toEqual([
			"--name",
			"my model",
			"second value",
		]);
	});

	it("handles escapes inside double quotes and outside them", () => {
		expect(parseArguments(`"a\\"b" c\\ d`)).toEqual(['a"b', "c d"]);
		expect(parseArguments(`'a\\b'`)).toEqual(["a\\b"]);
	});

	it("keeps an empty quoted argument", () => {
		expect(parseArguments(`--empty ""`)).toEqual(["--empty", ""]);
	});

	it("returns nothing for blank input", () => {
		expect(parseArguments("   ")).toEqual([]);
		expect(parseArguments("")).toEqual([]);
	});

	it("round trips through formatArguments", () => {
		const args = ["--name", "my model", 'a"b', "plain", "with space"];
		expect(parseArguments(formatArguments(args))).toEqual(args);
	});
});

describe("normalizeRunConfig", () => {
	it("returns an empty config for junk", () => {
		expect(normalizeRunConfig(null)).toEqual(EMPTY_RUN_CONFIG);
		expect(normalizeRunConfig("nope")).toEqual(EMPTY_RUN_CONFIG);
		expect(normalizeRunConfig({})).toEqual(EMPTY_RUN_CONFIG);
	});

	it("keeps string arguments and drops the rest", () => {
		const config = normalizeRunConfig({ args: ["a", 1, null, "b"] });
		expect(config.args).toEqual(["a", "b"]);
	});

	it("caps the argument list at 64 entries", () => {
		const config = normalizeRunConfig({ args: Array.from({ length: 80 }, (_, index) => String(index)) });
		expect(config.args).toHaveLength(64);
	});

	it("normalises the working directory and refuses ..", () => {
		expect(normalizeRunConfig({ cwd: "ml\\\\data" }).cwd).toBe("ml/data");
		expect(normalizeRunConfig({ cwd: "ml/../secret" }).cwd).toBe("");
		expect(normalizeRunConfig({ cwd: 42 }).cwd).toBe("");
	});

	it("keeps only valid environment names with string values", () => {
		const config = normalizeRunConfig({
			env: { GOOD: "1", "BAD-NAME": "2", "1NUMBER": "3", EMPTY: 4, LONG: "x".repeat(9000) },
		});
		expect(Object.keys(config.env)).toEqual(["GOOD", "LONG"]);
		expect(config.env.LONG).toHaveLength(8192);
	});
});

describe("normalizeRunConfigs", () => {
	it("normalises keys and drops empty paths", () => {
		const configs = normalizeRunConfigs({
			"ml\\\\train.py": { args: ["--fast"] },
			"": { args: ["ignored"] },
			"../outside.py": { args: ["normalised"] },
		});
		// A leading .. is removed by the shared path normaliser, so the key
		// becomes a vault path rather than being dropped.
		expect(Object.keys(configs)).toEqual(["ml/train.py"]);
		expect(configs["ml/train.py"].args).toEqual(["--fast"]);
	});

	it("returns an empty record for junk", () => {
		expect(normalizeRunConfigs(null)).toEqual({});
		expect(normalizeRunConfigs([])).toEqual({});
	});
});

describe("paths and prelude", () => {
	it("mounts vault paths under /vault", () => {
		expect(vaultMountPath("ml/train.py")).toBe("/vault/ml/train.py");
		expect(vaultMountPath("")).toBe("/vault");
	});

	it("uses the configured folder, else the script folder", () => {
		expect(workingDirectoryFor({ args: [], cwd: "data", env: {} }, "ml/train.py")).toBe("data");
		expect(workingDirectoryFor({ args: [], cwd: "", env: {} }, "ml/train.py")).toBe("ml");
		expect(workingDirectoryFor({ args: [], cwd: "", env: {} }, "train.py")).toBe("");
	});

	it("is empty when there is nothing to configure at the vault root", () => {
		expect(configPrelude({ args: [], cwd: "", env: {} }, "train.py")).toBe("");
	});

	it("changes into the script folder even without arguments", () => {
		const prelude = configPrelude({ args: [], cwd: "", env: {} }, "ml/train.py");
		expect(prelude).toContain("import os as _codebat_os, sys as _codebat_sys");
		expect(prelude).toContain('_codebat_os.makedirs("/vault/ml", exist_ok=True)');
		expect(prelude).toContain('_codebat_os.chdir("/vault/ml")');
	});

	it("writes arguments and environment as JSON literals", () => {
		const prelude = configPrelude(
			{ args: ["a b", 'quote"here'], cwd: "data", env: { MODE: "fast", PATH_EXTRA: "a\\b" } },
			"ml/train.py",
		);
		expect(prelude).toContain('_codebat_sys.argv = ["/vault/ml/train.py","a b","quote\\"here"]');
		expect(prelude).toContain('_codebat_os.environ.update({"MODE":"fast","PATH_EXTRA":"a\\\\b"})');
		expect(prelude).toContain('_codebat_os.chdir("/vault/data")');
	});
});
