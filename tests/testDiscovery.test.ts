import { describe, expect, it } from "vitest";
import { discoverTestFiles, discoverTestsInText, isTestPath } from "../src/ide/testDiscovery";

describe("test discovery", () => {
	it("finds top-level and class tests with node ids", () => {
		const text = [
			"def test_top():",
			"    assert True",
			"",
			"class TestThing:",
			"    def test_one(self):",
			"        pass",
			"",
			"    async def test_two(self):",
			"        pass",
			"",
			"def helper():",
			"    pass",
		].join("\n");
		const file = discoverTestsInText("tests/test_thing.py", text);
		expect(file.total).toBe(3);
		expect(file.tests[0].nodeId).toBe("tests/test_thing.py::test_top");
		expect(file.classes[0].name).toBe("TestThing");
		expect(file.classes[0].tests.map((test) => test.nodeId)).toEqual([
			"tests/test_thing.py::TestThing::test_one",
			"tests/test_thing.py::TestThing::test_two",
		]);
	});

	it("keeps only test files that contain tests", () => {
		const files = discoverTestFiles([
			{ path: "tests/test_a.py", text: "def test_a():\n    pass\n" },
			{ path: "tests/helper.py", text: "def test_a():\n    pass\n" },
			{ path: "tests/empty_test.py", text: "def helper():\n    pass\n" },
		]);
		expect(files.map((file) => file.path)).toEqual(["tests/test_a.py"]);
	});

	it("recognises pytest file names", () => {
		expect(isTestPath("tests/test_one.py")).toBe(true);
		expect(isTestPath("tests/one_test.py")).toBe(true);
		expect(isTestPath("tests/one.py")).toBe(false);
	});
});
