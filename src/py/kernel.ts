/**
 * The Python half of the IDE. One fixed entry point (`_codebat_api`) receives
 * an operation name and a JSON payload, so the JavaScript side never builds
 * Python source from user text. The same namespace is shared by every run, the
 * console and the panels, which is what makes notebook cells keep their
 * variables.
 *
 * Written as a string because it is executed by Pyodide inside the worker.
 */
import RENAME_ANALYSIS_SOURCE from "./rename_analysis.py";

// The rename analyzer is a plain Python file so CPython can import it for the
// fixture proof; esbuild inlines it as text ahead of the kernel.
export const KERNEL_SOURCE =
	RENAME_ANALYSIS_SOURCE +
	`
import sys
import os
import io
import json
import base64
import types
import inspect
import traceback
import importlib

import __main__

_codebat_globals = __main__.__dict__


def _codebat_run(source, filename):
    # The final expression becomes an assignment to a private name, and the
    # whole tree runs once with exec. Its repr is the value a REPL would show.
    import ast
    tree = ast.parse(source, filename=filename)
    captured = False
    if tree.body and isinstance(tree.body[-1], ast.Expr):
        last = tree.body.pop()
        assignment = ast.Assign(
            targets=[ast.Name(id="_codebat_last_value", ctx=ast.Store())],
            value=last.value,
        )
        tree.body.append(ast.copy_location(assignment, last))
        captured = True
    ast.fix_missing_locations(tree)
    _codebat_globals.pop("_codebat_last_value", None)
    exec(compile(tree, filename, "exec"), _codebat_globals)
    if captured and "_codebat_last_value" in _codebat_globals:
        return repr(_codebat_globals["_codebat_last_value"])
    return None


def _codebat_figures():
    if "matplotlib" not in sys.modules:
        return []
    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        images = []
        for number in plt.get_fignums():
            figure = plt.figure(number)
            buffer = io.BytesIO()
            figure.savefig(buffer, format="png", bbox_inches="tight", dpi=110)
            images.append(base64.b64encode(buffer.getvalue()).decode("ascii"))
        plt.close("all")
        return images
    except Exception:
        return []


def _codebat_python_version():
    return sys.version.split()[0]


def _safe_repr(value, limit=180):
    try:
        text = repr(value)
    except Exception:
        return "<unrepresentable " + type(value).__name__ + ">"
    size = len(text)
    text = " ".join(str(text).splitlines())
    if len(text) > limit:
        return text[: limit - 1] + "…"
    return text


def _kind_of(value):
    try:
        import pandas as pd
        if isinstance(value, pd.DataFrame):
            return "dataframe"
        if isinstance(value, pd.Series):
            return "sequence"
    except Exception:
        pass
    if isinstance(value, types.ModuleType):
        return "module"
    if isinstance(value, type):
        return "class"
    if callable(value):
        return "function"
    if isinstance(value, dict):
        return "mapping"
    if isinstance(value, (list, tuple, set, frozenset)):
        return "sequence"
    if isinstance(value, (int, float, complex, str, bool, bytes, type(None))):
        return "scalar"
    return "other"


def _variable_node(name, value, budget, depth=0):
    kind = _kind_of(value)
    length = None
    children = []
    if kind in ("sequence", "mapping", "dataframe"):
        try:
            length = len(value)
        except Exception:
            length = None
    if depth < 3 and budget[0] > 0:
        try:
            if kind == "dataframe":
                budget[0] -= 1
                for column in list(value.columns)[:40]:
                    if budget[0] <= 0:
                        break
                    budget[0] -= 1
                    children.append(
                        {
                            "name": str(column),
                            "type": str(value[column].dtype),
                            "value": _safe_repr(value[column].head(3).tolist(), 90),
                            "kind": "sequence",
                            "length": int(value[column].shape[0]),
                            "children": [],
                        }
                    )
            elif kind == "mapping":
                for key, item in list(value.items())[:40]:
                    if budget[0] <= 0:
                        break
                    budget[0] -= 1
                    children.append(_variable_node("[" + _safe_repr(key, 40) + "]", item, budget, depth + 1))
            elif kind == "sequence":
                for index, item in enumerate(list(value)[:40]):
                    if budget[0] <= 0:
                        break
                    budget[0] -= 1
                    children.append(_variable_node("[" + str(index) + "]", item, budget, depth + 1))
        except Exception:
            pass
    value_text = _safe_repr(value)
    if kind == "dataframe":
        try:
            value_text = f"{value.shape[0]} rows × {value.shape[1]} columns"
        except Exception:
            pass
    elif kind == "sequence" and hasattr(value, "dtype"):
        value_text = f"Series · {length if length is not None else 0} values"
    return {
        "name": str(name),
        "type": type(value).__name__,
        "value": value_text,
        "kind": kind,
        "length": length,
        "children": children,
    }


def _variables_snapshot(payload):
    skip = {"__builtins__", "__name__", "__doc__", "__package__", "__loader__", "__spec__", "_codebat_last_value"}
    budget = [900]
    out = []
    for name, value in list(_codebat_globals.items()):
        if str(name).startswith("_") or name in skip:
            continue
        if isinstance(value, types.ModuleType):
            continue
        if callable(value) and not inspect.isfunction(value) and not inspect.isclass(value):
            continue
        out.append(_variable_node(name, value, budget))
        if len(out) >= 200:
            break
    return out


def _frame_table(payload):
    name = str(payload.get("name", ""))
    value = _codebat_globals.get(name)
    if value is None:
        return {"columns": [], "rows": [], "shape": [0, 0], "truncated": False}
    try:
        import pandas as pd
        if not isinstance(value, pd.DataFrame):
            if isinstance(value, pd.Series):
                value = value.to_frame(name=value.name or "value")
            else:
                value = pd.DataFrame(value)
    except Exception as error:
        return {"columns": [], "rows": [], "shape": [0, 0], "truncated": False, "note": str(error)}
    rows = []
    frame = value.head(int(payload.get("limit", 200)))
    for _, series in frame.iterrows():
        rows.append([None if _is_missing(item) else item for item in series.tolist()])
    columns = ["#"] + [str(column) for column in value.columns]
    for index, row in zip(frame.index.tolist(), rows):
        row.insert(0, index)
    for row in rows:
        for position, item in enumerate(row):
            if isinstance(item, float) and item != item:
                row[position] = None
    return {
        "columns": columns,
        "rows": rows,
        "shape": [int(value.shape[0]), int(value.shape[1])],
        "truncated": int(value.shape[0]) > len(rows),
    }


def _is_missing(value):
    try:
        return value is None or (isinstance(value, float) and value != value)
    except Exception:
        return False


def _profile(payload):
    path = str(payload.get("path", ""))
    kind = str(payload.get("kind", "csv"))
    target = os.path.join("/vault", path) if not path.startswith("/") else path
    if not os.path.exists(target):
        return {"shape": [0, 0], "columns": [], "preview": [], "note": "This file is not in the synced vault folder yet."}
    try:
        if kind in ("csv", "tsv"):
            import pandas as pd
            frame = pd.read_csv(target, sep="\\t" if kind == "tsv" else ",")
        elif kind == "excel":
            import pandas as pd
            import openpyxl
            frame = pd.read_excel(target)
        elif kind == "parquet":
            return {"shape": [0, 0], "columns": [], "preview": [], "note": "Parquet needs pyarrow, which has no WebAssembly build. Save the table as CSV or Excel."}
        elif kind == "image":
            from PIL import Image
            with Image.open(target) as image:
                return {
                    "shape": [int(image.height), int(image.width)],
                    "columns": [
                        {"name": "format", "dtype": image.format or "?", "nulls": 0},
                        {"name": "mode", "dtype": image.mode, "nulls": 0},
                        {"name": "size", "dtype": str(image.size), "nulls": 0},
                    ],
                    "preview": [],
                    "note": None,
                }
        else:
            return {"shape": [0, 0], "columns": [], "preview": [], "note": "CodeBat cannot preview this file type."}
    except ImportError as error:
        return {"shape": [0, 0], "columns": [], "preview": [], "note": "This needs a package that is not installed: " + str(error)}
    except Exception as error:
        return {"shape": [0, 0], "columns": [], "preview": [], "note": "Could not read the file: " + str(error)}

    columns = []
    for name in frame.columns:
        column = frame[name]
        try:
            nulls = int(column.isna().sum())
        except Exception:
            nulls = 0
        columns.append({"name": str(name), "dtype": str(column.dtype), "nulls": nulls})
    preview = []
    for _, series in frame.head(int(payload.get("previewRows", 8))).iterrows():
        preview.append([None if _is_missing(item) else item for item in series.tolist()])
    return {
        "shape": [int(frame.shape[0]), int(frame.shape[1])],
        "columns": columns,
        "preview": preview,
        "note": None,
    }


def _packages_list(payload=None):
    try:
        import importlib.metadata as metadata
    except Exception:
        return []
    seen = set()
    out = []
    for distribution in metadata.distributions():
        try:
            name = distribution.metadata["Name"]
        except Exception:
            name = None
        if not name:
            continue
        key = str(name).lower()
        if key in seen:
            continue
        seen.add(key)
        size = 0
        try:
            files = distribution.files or []
            for item in files:
                try:
                    size += int(item.size or 0)
                except Exception:
                    pass
        except Exception:
            size = 0
        out.append(
            {
                "name": str(name),
                "version": str(distribution.version or ""),
                "sizeBytes": int(size) if size else None,
            }
        )
    out.sort(key=lambda item: item["name"].lower())
    return out


def _uninstall(payload):
    name = str(payload.get("name", "")).strip().lower()
    if not name:
        return {"removed": 0}
    try:
        import importlib.metadata as metadata
    except Exception:
        return {"removed": 0}
    removed = 0
    for distribution in metadata.distributions():
        try:
            if str(distribution.metadata["Name"]).lower() != name:
                continue
            for item in distribution.files or []:
                try:
                    path = distribution.locate_file(item)
                    if os.path.isfile(path):
                        os.unlink(path)
                        removed += 1
                except Exception:
                    pass
        except Exception:
            pass
    return {"removed": removed}


def _tests(payload):
    root = str(payload.get("root", "") or "")
    target = str(payload.get("target", "") or "")
    workdir = os.path.join("/vault", root) if root else "/vault"
    if not os.path.isdir(workdir):
        return {"cases": [], "raw": "The test folder is not in the synced vault folder.", "exitCode": 4}
    os.chdir(workdir)
    sys.path.insert(0, workdir)
    try:
        import pytest
    except Exception as error:
        return {"cases": [], "raw": "pytest is not installed: " + str(error), "exitCode": 4}

    cases = {}

    class Collector:
        def pytest_runtest_logreport(self, report):
            node = report.nodeid
            entry = cases.setdefault(
                node,
                {
                    "nodeId": node,
                    "name": node.rsplit("::", 1)[-1],
                    "file": str(report.fspath),
                    "outcome": "passed",
                    "durationMs": 0.0,
                    "message": "",
                },
            )
            entry["durationMs"] += float(getattr(report, "duration", 0.0) or 0.0) * 1000.0
            if report.when == "setup" and report.outcome == "failed":
                entry["outcome"] = "error"
                entry["message"] = str(report.longreprtext or report.longrepr or "")
            elif report.when == "setup" and report.outcome == "skipped":
                entry["outcome"] = "skipped"
                entry["message"] = str(report.longreprtext or report.longrepr or "")
            elif report.when == "call":
                if report.outcome == "failed":
                    entry["outcome"] = "failed"
                    entry["message"] = str(report.longreprtext or report.longrepr or "")
                elif report.outcome == "skipped":
                    entry["outcome"] = "skipped"
                    entry["message"] = str(report.longreprtext or report.longrepr or "")
            elif report.when == "teardown" and report.outcome == "failed":
                entry["outcome"] = "error"
                entry["message"] = str(report.longreprtext or report.longrepr or "")

    args = [target] if target else []
    args += ["-q", "--tb=short", "--continue-on-collection-errors", "-p", "no:cacheprovider"]
    buffer = io.StringIO()
    previous = sys.stdout
    try:
        sys.stdout = buffer
        code = int(pytest.main(args, plugins=[Collector()]))
    finally:
        sys.stdout = previous
    raw = buffer.getvalue()
    if not raw:
        raw = "pytest exited with code " + str(code)
    return {"cases": list(cases.values()), "raw": raw[-20000:], "exitCode": code}


def _format_black(payload):
    try:
        import black
    except Exception:
        return {"missing": True}
    source = str(payload.get("source", ""))
    try:
        mode = black.Mode(line_length=int(payload.get("lineLength", 88)))
        return {"formatted": black.format_str(source, mode=mode)}
    except Exception as error:
        message = str(error)
        if "NothingChanged" in type(error).__name__:
            return {"formatted": source}
        return {"error": message}


def _typecheck(payload):
    try:
        import mypy.api
    except Exception:
        return {"missing": True}
    path = str(payload.get("path", "/tmp/codebat_typecheck.py"))
    source = str(payload.get("source", ""))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as handle:
        handle.write(source)
    try:
        stdout, stderr, status = mypy.api.run(
            [path, "--no-incremental", "--show-column-numbers", "--no-error-summary", "--ignore-missing-imports"]
        )
    except Exception as error:
        return {"missing": False, "output": str(error), "status": 2}
    return {"output": (stdout or "") + (stderr or ""), "status": int(status)}


def _debug(payload):
    source = str(payload.get("source", ""))
    filename = "<codebat>"
    breakpoints = set(int(line) for line in payload.get("breakpoints", []) if str(line).isdigit())
    max_events = int(payload.get("maxEvents", 8000))
    max_snapshots = int(payload.get("maxSnapshots", 2500))
    events = []
    state = {"truncated": False}

    def snapshot(frame):
        out = []
        try:
            for name, value in list(frame.f_locals.items()):
                if len(out) >= 25:
                    break
                if str(name).startswith("_"):
                    continue
                # The kernel's own imports are in the module globals of a
                # script; they are noise in a debugger's locals view.
                if isinstance(value, types.ModuleType):
                    continue
                if callable(value) and not inspect.isfunction(value) and not inspect.isclass(value):
                    continue
                out.append(
                    {
                        "name": str(name),
                        "type": type(value).__name__,
                        "value": _safe_repr(value, 120),
                    }
                )
        except Exception:
            pass
        return out

    def user_frames(frame):
        frames = []
        current = frame
        while current is not None and len(frames) < 24:
            if current.f_code.co_filename == filename:
                frames.append({"function": current.f_code.co_name, "line": int(current.f_lineno)})
            current = current.f_back
        return frames

    def tracer(frame, event, arg):
        if frame.f_code.co_filename != filename:
            return None
        if len(events) >= max_events:
            state["truncated"] = True
            return None
        line = int(frame.f_lineno)
        kind = event if event in ("call", "return", "line", "exception") else "line"
        event_data = {
            "kind": kind,
            "line": line,
            "function": frame.f_code.co_name,
            "depth": len(user_frames(frame)),
            "stack": user_frames(frame),
        }
        if len(events) < max_snapshots or line in breakpoints:
            event_data["locals"] = snapshot(frame)
        if event == "exception" and arg:
            try:
                event_data["exception"] = type(arg[1]).__name__ + ": " + str(arg[1])
            except Exception:
                event_data["exception"] = "exception"
        events.append(event_data)
        return tracer

    error = None
    sys.settrace(tracer)
    try:
        _codebat_run(source, filename)
    except Exception:
        error = traceback.format_exc()
    finally:
        sys.settrace(None)

    return {"events": events, "truncated": state["truncated"], "error": error}


def _debug_live(payload):
    """Pause the running interpreter at breakpoints and step commands.

    The worker blocks inside _codebat_debug_pause_js (Atomics.wait). The UI
    writes one command into the shared buffer and notifies the worker.
    """
    source = str(payload.get("source", ""))
    filename = "<codebat>"
    breakpoints = set(int(line) for line in payload.get("breakpoints", []) if str(line).isdigit())
    mode = "break"
    stop_depth = 0
    stop_line = -1
    last_line = -1
    stopped = False
    error = None
    skip_entry = set()

    class _DebugStop(Exception):
        pass

    def snapshot(frame):
        out = []
        try:
            for name, value in list(frame.f_locals.items()):
                if len(out) >= 25:
                    break
                if str(name).startswith("_"):
                    continue
                if isinstance(value, types.ModuleType):
                    continue
                if callable(value) and not inspect.isfunction(value) and not inspect.isclass(value):
                    continue
                out.append({"name": str(name), "type": type(value).__name__, "value": _safe_repr(value, 120)})
        except Exception:
            pass
        return out

    def user_frames(frame):
        frames = []
        current = frame
        while current is not None and len(frames) < 24:
            if current.f_code.co_filename == filename:
                frames.append({"function": current.f_code.co_name, "line": int(current.f_lineno)})
            current = current.f_back
        return frames

    def pause(frame):
        nonlocal mode, stop_depth, stop_line, last_line
        line = int(frame.f_lineno)
        depth = len(user_frames(frame))
        event = {
            "kind": "line",
            "line": line,
            "function": frame.f_code.co_name,
            "depth": depth,
            "stack": user_frames(frame),
            "locals": snapshot(frame),
        }
        command = str(_codebat_debug_pause_js(json.dumps(event)))
        last_line = line
        if command == "stop":
            raise _DebugStop()
        if command == "over":
            mode, stop_depth, stop_line = "over", depth, line
        elif command == "into":
            mode, stop_depth, stop_line = "into", depth, line
        elif command == "out":
            mode, stop_depth, stop_line = "out", depth, line
        else:
            mode, stop_depth = "continue", 0

    def tracer(frame, event, arg):
        if frame.f_code.co_filename != filename:
            return None
        if event == "call":
            # Python 3.12 reports the def line first on entry, not the body.
            skip_entry.add(id(frame))
            return tracer
        if event != "line":
            return tracer
        if id(frame) in skip_entry:
            skip_entry.discard(id(frame))
            return tracer
        line = int(frame.f_lineno)
        depth = len(user_frames(frame))
        if mode in ("over", "into") and line == last_line:
            return tracer
        should_pause = False
        if mode == "break":
            should_pause = line in breakpoints
        elif mode == "continue":
            should_pause = line in breakpoints and line != last_line
        elif mode == "over":
            should_pause = depth <= stop_depth and line != stop_line
        elif mode == "into":
            should_pause = line != last_line
        elif mode == "out":
            should_pause = depth < stop_depth
        if should_pause:
            pause(frame)
        return tracer

    sys.settrace(tracer)
    try:
        _codebat_run(source, filename)
    except _DebugStop:
        stopped = True
    except Exception:
        error = traceback.format_exc()
    finally:
        sys.settrace(None)
    return {"stopped": stopped, "error": error}


def _introspect(payload):
    name = str(payload.get("name", "")).strip()
    if not name:
        return {}
    value = None
    try:
        if "." in name:
            module_name, attribute = name.rsplit(".", 1)
            value = getattr(importlib.import_module(module_name), attribute)
        else:
            value = _codebat_globals.get(name)
            if value is None:
                value = getattr(__builtins__, name, None) if not isinstance(__builtins__, dict) else __builtins__.get(name)
        if value is None:
            return {}
        signature = ""
        try:
            signature = name + str(inspect.signature(value))
        except Exception:
            signature = name
        documentation = inspect.getdoc(value) or ""
        if len(documentation) > 1800:
            documentation = documentation[:1800] + "…"
        return {"signature": signature, "documentation": documentation}
    except Exception as error:
        return {"error": str(error)}


def _vault_sync(payload):
    files = payload.get("files", [])
    written = 0
    for item in files:
        try:
            relative = str(item.get("path", "")).replace("\\\\", "/").lstrip("/")
            if not relative or ".." in relative.split("/"):
                continue
            target = os.path.join("/vault", relative)
            os.makedirs(os.path.dirname(target), exist_ok=True)
            with open(target, "wb") as handle:
                handle.write(base64.b64decode(item.get("base64", "")))
            written += 1
        except Exception:
            continue
    return {"written": written}


def _json(value):
    return json.dumps(value, default=str)


def _rename_plan(payload):
    return plan_rename(
        payload.get("files", []),
        str(payload.get("path", "")),
        int(payload.get("line", 0)),
        int(payload.get("column", 0)),
    )


_OPS = {
    "rename.plan": _rename_plan,
    "vars.snapshot": _variables_snapshot,
    "vars.table": _frame_table,
    "data.profile": _profile,
    "packages.list": _packages_list,
    "packages.uninstall": _uninstall,
    "tests.run": _tests,
    "format.black": _format_black,
    "types.mypy": _typecheck,
    "debug.trace": _debug,
    "debug.live": _debug_live,
    "introspect": _introspect,
    "vault.sync": _vault_sync,
    "python.version": lambda payload: sys.version.split()[0],
}


def _codebat_api(op, payload_json):
    try:
        payload = json.loads(payload_json or "{}")
    except Exception:
        payload = {}
    handler = _OPS.get(str(op))
    if handler is None:
        return _json({"error": "CodeBat does not know the operation " + str(op) + "."})
    try:
        return _json(handler(payload))
    except Exception:
        return _json({"error": traceback.format_exc()})


async def _codebat_api_async(op, payload_json):
    try:
        payload = json.loads(payload_json or "{}")
    except Exception:
        payload = {}
    if op == "packages.install":
        try:
            import micropip
            wheel = payload.get("wheel")
            if wheel:
                path = str(payload.get("wheelPath") or "/tmp/codebat-package.whl")
                os.makedirs(os.path.dirname(path), exist_ok=True)
                with open(path, "wb") as handle:
                    handle.write(base64.b64decode(wheel))
                await micropip.install("emfs:" + path)
            names = [str(item) for item in payload.get("names", []) if item]
            if names:
                await micropip.install(names)
            return _json(_packages_list())
        except Exception:
            return _json({"error": traceback.format_exc()})
    return _codebat_api(op, payload_json)


# Pyodide's default matplotlib backend draws into the page's DOM, which a
# worker does not have. Agg renders to a buffer we can turn into a PNG.
try:
    os.environ["MPLBACKEND"] = "Agg"
    import matplotlib
    matplotlib.use("Agg", force=True)
except Exception:
    pass
`;
