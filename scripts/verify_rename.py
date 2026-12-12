#!/usr/bin/env python3
"""Proof for the scope-aware rename: real fixtures, real Python ast.

Run with `python3 scripts/verify_rename.py` (or `npm run test:rename`). It loads
the same module the Pyodide worker loads, asks for a plan for each fixture and
compares the exact text after the rename. It also prints the sentence a refusal
produces, from the same message file the UI uses.
"""

import ast
import importlib.util
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
FIXTURES = ROOT / "tests" / "fixtures" / "rename"
MESSAGES = ROOT / "src" / "ide" / "rename_messages.json"


def load_analyzer():
    spec = importlib.util.spec_from_file_location("rename_analysis", ROOT / "src" / "py" / "rename_analysis.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def read_case(root):
    base = FIXTURES / root
    sources = {}
    for path in sorted(base.rglob("*.py")):
        sources[path.relative_to(base).as_posix()] = path.read_text(encoding="utf-8")
    return sources


def apply_edits(sources, edits, new_name):
    out = dict(sources)
    by_file = {}
    for edit in edits:
        by_file.setdefault(edit["path"], []).append(edit)
    for path, items in by_file.items():
        lines = out[path].split("\n")
        for edit in sorted(items, key=lambda item: (item["line"], item["column"]), reverse=True):
            line = lines[edit["line"] - 1]
            lines[edit["line"] - 1] = line[: edit["column"]] + new_name + line[edit["endColumn"]:]
        out[path] = "\n".join(lines)
    return out


def with_lines(source, changes):
    lines = source.split("\n")
    for number, text in changes.items():
        lines[number - 1] = text
    return "\n".join(lines)


def sentence(refusal):
    catalog = json.loads(MESSAGES.read_text(encoding="utf-8"))["en"]["refusals"]
    template = catalog.get(refusal["code"], catalog["refused_unknown"])
    data = dict(refusal.get("data") or {})
    data.setdefault("code", refusal["code"])
    for key in ("name", "path", "line", "module", "owner"):
        data.setdefault(key, "")
    return template.format(**data)


def kernel_source():
    """The exact Python the worker runs: the analyzer plus the kernel."""
    analyzer = (ROOT / "src" / "py" / "rename_analysis.py").read_text(encoding="utf-8")
    wrapper = (ROOT / "src" / "py" / "kernel.ts").read_text(encoding="utf-8")
    marker = wrapper.index("RENAME_ANALYSIS_SOURCE +") + len("RENAME_ANALYSIS_SOURCE +")
    start = wrapper.index("`", marker) + 1
    end = wrapper.rindex("`")
    body = wrapper[start:end]
    if "`" in body or "${" in body:
        raise SystemExit("kernel.ts template holds a backtick or interpolation")
    return analyzer + body


def check_kernel_op(failures):
    """Call the op the worker exposes, with the code the bundle ships."""
    namespace = {"__name__": "codebat_rename_probe"}
    try:
        exec(compile(kernel_source(), "codebat-kernel", "exec"), namespace)
    except Exception as error:
        failures.append(f"kernel source does not run: {error}")
        return
    sources = read_case("imports")
    payload = json.dumps(
        {
            "path": "pkg/core.py",
            "line": 1,
            "column": 1,
            "files": [{"path": path, "source": text} for path, text in sources.items()],
        }
    )
    try:
        answer = json.loads(namespace["_codebat_api"]("rename.plan", payload))
    except Exception as error:
        failures.append(f"rename.plan raised: {error}")
        return
    if not answer.get("ok") or len(answer.get("edits", [])) != 5:
        failures.append(f"rename.plan answered {answer!r}")
    else:
        print(f"PASSED   kernel op rename.plan · {len(answer['edits'])} edits")


def main():
    analyzer_module = load_analyzer()
    catalog = json.loads(MESSAGES.read_text(encoding="utf-8"))
    failures = []
    checked = 0

    cases = [
        {
            "title": "nested function shadows a module global",
            "root": "shadow",
            "path": "app.py",
            "line": 16,
            "column": 9,
            "new": "depth",
            "edits": {"app.py": {16: "        depth = 3", 17: "        return depth"}},
        },
        {
            "title": "module global with the same spelling",
            "root": "shadow",
            "path": "app.py",
            "line": 1,
            "column": 1,
            "new": "total",
            "edits": {"app.py": {1: "total = 1", 26: "print(outer(), total, Box().value)"}},
        },
        {
            "title": "parameter, not the keyword argument at the call",
            "root": "keyword",
            "path": "app.py",
            "line": 1,
            "column": 10,
            "new": "how",
            "edits": {"app.py": {1: "def load(how, value):", 2: "    return how"}},
        },
        {
            "title": "import used by a second file, and by import x.y as name",
            "root": "imports",
            "path": "pkg/core.py",
            "line": 1,
            "column": 1,
            "new": "CAP",
            "edits": {
                "pkg/core.py": {1: "CAP = 3", 5: "    return min(value, CAP)"},
                "pkg/use.py": {1: "from pkg.core import CAP, clamp", 3: "print(CAP, clamp(4))"},
                "pkg/module_use.py": {3: "print(core.CAP)"},
            },
        },
        {
            "title": "import x.y as name renames only the alias",
            "root": "imports",
            "path": "pkg/module_use.py",
            "line": 1,
            "column": 20,
            "new": "engine",
            "edits": {"pkg/module_use.py": {1: "import pkg.core as engine", 3: "print(engine.LIMIT)"}},
        },
        {
            "title": "attribute of another class is refused",
            "root": "shadow",
            "path": "app.py",
            "line": 6,
            "column": 14,
            "refusal": "attribute",
        },
        {
            "title": "class method is refused",
            "root": "shadow",
            "path": "app.py",
            "line": 5,
            "column": 9,
            "refusal": "class_scope",
        },
        {
            "title": "from x import * is refused",
            "root": "star",
            "path": "pkg/core.py",
            "line": 1,
            "column": 1,
            "refusal": "star_import",
        },
        {
            "title": "getattr with a string is refused",
            "root": "dynamic",
            "path": "app.py",
            "line": 5,
            "column": 1,
            "refusal": "dynamic_getattr",
        },
        {
            "title": "builtin is refused",
            "root": "shadow",
            "path": "app.py",
            "line": 26,
            "column": 1,
            "refusal": "builtin",
        },
    ]

    print("Scope-aware rename proof\n")
    for case in cases:
        sources = read_case(case["root"])
        result = analyzer_module.plan_rename(sources, case["path"], case["line"], case["column"])
        checked += 1
        if "refusal" in case:
            if result.get("ok"):
                failures.append(f"{case['title']}: expected a refusal, got {len(result['edits'])} edits")
                print(f"FAIL {case['title']}: no refusal")
                continue
            code = result["refusal"]["code"]
            if code != case["refusal"]:
                failures.append(f"{case['title']}: expected refusal {case['refusal']}, got {code}")
            print(f"REFUSED  {case['title']}\n         {sentence(result['refusal'])}")
            continue

        if not result.get("ok"):
            failures.append(f"{case['title']}: refused with {result['refusal']['code']}")
            print(f"FAIL {case['title']}: {result['refusal']['code']}")
            continue

        after = apply_edits(sources, result["edits"], case["new"])
        expected_files = case["edits"]
        for path, changes in expected_files.items():
            expected = with_lines(sources[path], changes)
            if after[path] != expected:
                failures.append(f"{case['title']}: {path} differs\n--- expected ---\n{expected}\n--- actual ---\n{after[path]}")
            try:
                ast.parse(after[path], filename=path)
            except SyntaxError as error:
                failures.append(f"{case['title']}: {path} no longer parses: {error}")
        for path in sources:
            if path not in expected_files and after[path] != sources[path]:
                failures.append(f"{case['title']}: {path} changed but should not have")
        count = sum(len(changes) for changes in expected_files.values())
        if len(result["edits"]) != count:
            failures.append(f"{case['title']}: {len(result['edits'])} edits, expected {count}")

        print(f"PASSED   {case['title']} · {len(result['edits'])} edits in {len({e['path'] for e in result['edits']})} file(s)")
        for edit in result["edits"]:
            before = sources[edit["path"]].split("\n")[edit["line"] - 1]
            changed = after[edit["path"]].split("\n")[edit["line"] - 1]
            print(f"         {edit['path']}:{edit['line']}")
            print(f"           - {before}")
            print(f"           + {changed}")

    for section in ("panel", "kinds", "refusals"):
        for code in catalog["en"][section]:
            if code not in catalog["es"][section]:
                failures.append(f"es.{section} is missing: {code}")
        for code in catalog["es"][section]:
            if code not in catalog["en"][section]:
                failures.append(f"en.{section} has no {code}")

    check_kernel_op(failures)

    print()
    if failures:
        print("FAILED")
        for failure in failures:
            print(f"- {failure}")
        return 1
    print(f"OK: {checked} fixtures, every changed file parses, nothing unrelated changed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
