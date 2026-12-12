"""Scope-aware rename analysis for CodeBat.

This module runs inside the Pyodide worker with Python's own ``ast`` and
``tokenize``. It resolves what the name under the caret means and returns the
exact spans a rename must change, or one refusal with a plain reason. It never
edits text: the editor applies the spans after the user confirms.

The module is imported as text into the kernel (see esbuild) and it is also
imported directly by ``scripts/verify_rename.py`` under CPython, so the plugin
and the fixture proof run the same code.
"""

import ast
import builtins
import io
import keyword
import re
import tokenize

BUILTIN_NAMES = frozenset(dir(builtins))
_SCOPE_BINDINGS = {
    "module": "global",
    "class": "class",
    "function": "local",
    "comprehension": "comprehension",
}


class Refusal(Exception):
    """A rename CodeBat will not do, with a code the UI turns into a sentence."""

    def __init__(self, code, **data):
        Exception.__init__(self, code)
        self.code = code
        self.data = data


class Scope(object):
    __slots__ = ("kind", "node", "parent", "name", "bindings", "globals", "nonlocals")

    def __init__(self, kind, node, parent, name=""):
        self.kind = kind
        self.node = node
        self.parent = parent
        self.name = name
        self.bindings = {}
        self.globals = set()
        self.nonlocals = set()


def _char_col(line, byte_col):
    """Python's ast reports UTF-8 byte offsets; editors use characters."""
    if byte_col <= 0:
        return 0
    return len(line.encode("utf-8")[:byte_col].decode("utf-8", "ignore"))


def _tokens(source):
    try:
        return list(tokenize.generate_tokens(io.StringIO(source).readline))
    except (tokenize.TokenError, IndentationError, SyntaxError):
        return []


def _chain(node):
    """The dotted chain of a value expression, or None for anything else."""
    names = []
    current = node
    while isinstance(current, ast.Attribute):
        names.append(current.attr)
        current = current.value
    if not isinstance(current, ast.Name):
        return None
    names.append(current.id)
    return list(reversed(names))


def _func_name(node):
    chain = _chain(node)
    return ".".join(chain) if chain else ""


def _const_string(node):
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    return None


def _string_word(text, name):
    return re.search(r"(?<![\w.])" + re.escape(name) + r"(?![\w])", text) is not None


class _Analyzer(ast.NodeVisitor):
    def __init__(self, source):
        self.source = source
        self.lines = source.split("\n")
        self.tokens = _tokens(source)
        self.module = Scope("module", None, None, "<module>")
        self.scope = self.module
        self.symbols = []
        self.attributes = []
        self.imports = []
        self.stars = []

    # ------------------------------------------------------------- helpers

    def _line(self, lineno):
        if 0 < lineno <= len(self.lines):
            return self.lines[lineno - 1]
        return ""

    def _span(self, lineno, byte_col, length):
        start = _char_col(self._line(lineno), byte_col)
        return (lineno, start, start + length)

    def _token_span(self, name, lineno, min_col, max_lineno=None):
        """The span of a name token that ast does not position for us."""
        limit = max_lineno or lineno
        for token in self.tokens:
            row, col = token.start
            if row < lineno or row > limit:
                continue
            if row == lineno and col < min_col:
                continue
            if token.type == tokenize.NAME and token.string == name:
                return (row, col, col + len(name))
        return self._span(lineno, min_col, len(name))

    def _add(self, name, scope, span, role, node=None, **extra):
        record = {"name": name, "scope": scope, "span": span, "role": role, "node": node}
        record.update(extra)
        self.symbols.append(record)

    def _bind(self, name, kind=None):
        self.scope.bindings.setdefault(name, kind or _SCOPE_BINDINGS[self.scope.kind])

    # ------------------------------------------------------------- walking

    def build(self, tree):
        self.visit(tree)
        return self

    def visit_Name(self, node):
        role = "load" if isinstance(node.ctx, ast.Load) else "store"
        span = self._span(node.lineno, node.col_offset, len(node.id))
        self._add(node.id, self.scope, span, role, node)
        if role == "store":
            self._bind(node.id)

    def visit_Attribute(self, node):
        end_line = node.end_lineno or node.lineno
        end_col = _char_col(self._line(end_line), node.end_col_offset or 0)
        span = (end_line, max(0, end_col - len(node.attr)), end_col)
        self.attributes.append(
            {
                "name": node.attr,
                "span": span,
                "scope": self.scope,
                "node": node,
                "chain": _chain(node.value),
            }
        )
        self.generic_visit(node)

    def _params(self, args):
        return (
            list(args.posonlyargs)
            + list(args.args)
            + list(args.kwonlyargs)
            + [item for item in (args.vararg, args.kwarg) if item is not None]
        )

    def visit_FunctionDef(self, node):
        self._function(node)

    def visit_AsyncFunctionDef(self, node):
        self._function(node)

    def _function(self, node):
        span = self._token_span(node.name, node.lineno, node.col_offset + 1)
        self._add(node.name, self.scope, span, "def", node)
        self._bind(node.name, "function")
        outer = self.scope
        for decorator in node.decorator_list:
            self.visit(decorator)
        args = node.args
        for default in list(args.defaults) + [item for item in args.kw_defaults if item is not None]:
            self.visit(default)
        for arg in self._params(args):
            if arg.annotation is not None:
                self.visit(arg.annotation)
        if node.returns is not None:
            self.visit(node.returns)
        for item in getattr(node, "type_params", []) or []:
            self.visit(item)

        scope = Scope("function", node, outer, node.name)
        self.scope = scope
        for arg in self._params(args):
            span = self._span(arg.lineno, arg.col_offset, len(arg.arg))
            self._add(arg.arg, scope, span, "parameter", arg)
            scope.bindings.setdefault(arg.arg, "parameter")
        for statement in node.body:
            self.visit(statement)
        self.scope = outer

    def visit_Lambda(self, node):
        outer = self.scope
        for default in list(node.args.defaults) + [item for item in node.args.kw_defaults if item is not None]:
            self.visit(default)
        scope = Scope("function", node, outer, "<lambda>")
        self.scope = scope
        for arg in self._params(node.args):
            span = self._span(arg.lineno, arg.col_offset, len(arg.arg))
            self._add(arg.arg, scope, span, "parameter", arg)
            scope.bindings.setdefault(arg.arg, "parameter")
        self.visit(node.body)
        self.scope = outer

    def visit_ClassDef(self, node):
        span = self._token_span(node.name, node.lineno, node.col_offset + 1)
        self._add(node.name, self.scope, span, "def", node)
        self._bind(node.name, "class")
        outer = self.scope
        for decorator in node.decorator_list:
            self.visit(decorator)
        for base in node.bases:
            self.visit(base)
        for word in node.keywords:
            self.visit(word.value)
        for item in getattr(node, "type_params", []) or []:
            self.visit(item)
        scope = Scope("class", node, outer, node.name)
        self.scope = scope
        for statement in node.body:
            self.visit(statement)
        self.scope = outer

    def _comprehension(self, node):
        outer = self.scope
        scope = Scope("comprehension", node, outer, "<comprehension>")
        self.scope = scope
        self.generic_visit(node)
        self.scope = outer

    def visit_ListComp(self, node):
        self._comprehension(node)

    def visit_SetComp(self, node):
        self._comprehension(node)

    def visit_DictComp(self, node):
        self._comprehension(node)

    def visit_GeneratorExp(self, node):
        self._comprehension(node)

    def _alias_span(self, alias, text):
        line = getattr(alias, "lineno", 1) or 1
        col = getattr(alias, "col_offset", 0) or 0
        start = _char_col(self._line(line), col)
        end_line = getattr(alias, "end_lineno", line) or line
        end_col = getattr(alias, "end_col_offset", None)
        if end_col is not None:
            end_char = _char_col(self._line(end_line), end_col)
            for token in self.tokens:
                row, _ = token.start
                if row == end_line and token.end[1] == end_char and token.string == text:
                    return (row, end_char - len(text), end_char)
        for token in self.tokens:
            row, begin = token.start
            if row != line or begin < start:
                continue
            if token.type == tokenize.NAME and token.string == text:
                return (row, begin, begin + len(text))
        return (line, start, start + len(text))

    def visit_Import(self, node):
        for alias in node.names:
            bound = alias.asname or alias.name.split(".")[0]
            span = self._alias_span(alias, bound)
            self._add(bound, self.scope, span, "import", alias)
            self._bind(bound, "import")
            chain = [bound] + alias.name.split(".")[1:] if not alias.asname else [bound]
            self.imports.append(
                {
                    "kind": "module",
                    "module": alias.name,
                    "level": 0,
                    "asname": alias.asname,
                    "bound": bound,
                    "scope": self.scope,
                    "chain": chain,
                    "source_span": None,
                    "bound_span": span,
                    "line": node.lineno,
                }
            )

    def visit_ImportFrom(self, node):
        if any(alias.name == "*" for alias in node.names):
            self.stars.append({"module": node.module or "", "level": node.level, "line": node.lineno})
            return
        for alias in node.names:
            bound = alias.asname or alias.name
            span = self._alias_span(alias, bound)
            source_span = self._alias_span(alias, alias.name) if alias.asname else span
            self._add(bound, self.scope, span, "from_import", alias, source_span=source_span)
            self._bind(bound, "import")
            self.imports.append(
                {
                    "kind": "from",
                    "module": node.module or "",
                    "level": node.level,
                    "asname": alias.asname,
                    "bound": bound,
                    "source": alias.name,
                    "scope": self.scope,
                    "chain": [bound],
                    "source_span": source_span,
                    "bound_span": span,
                    "line": node.lineno,
                }
            )

    def visit_Global(self, node):
        for name in node.names:
            self.scope.globals.add(name)
            span = self._token_span(name, node.lineno, node.col_offset)
            self._add(name, self.scope, span, "global", node)

    def visit_Nonlocal(self, node):
        for name in node.names:
            self.scope.nonlocals.add(name)
            span = self._token_span(name, node.lineno, node.col_offset)
            self._add(name, self.scope, span, "nonlocal", node)

    def visit_ExceptHandler(self, node):
        if node.name:
            limit = node.body[0].lineno if node.body else node.lineno
            span = self._token_span(node.name, node.lineno, node.col_offset, limit)
            self._add(node.name, self.scope, span, "except", node)
            self._bind(node.name)
        for statement in node.body:
            self.visit(statement)

    def visit_MatchAs(self, node):
        if node.name:
            span = self._token_span(node.name, node.lineno or 1, node.col_offset or 0)
            self._add(node.name, self.scope, span, "match", node)
            self._bind(node.name)
        self.generic_visit(node)

    def visit_MatchStar(self, node):
        if node.name:
            span = self._token_span(node.name, node.lineno or 1, node.col_offset or 0)
            self._add(node.name, self.scope, span, "match", node)
            self._bind(node.name)
        self.generic_visit(node)

    def visit_MatchMapping(self, node):
        if node.rest:
            span = self._token_span(node.rest, node.lineno or 1, node.col_offset or 0)
            self._add(node.rest, self.scope, span, "match", node)
            self._bind(node.rest)
        self.generic_visit(node)

    def visit_TypeVar(self, node):
        self.generic_visit(node)

    # ------------------------------------------------------------- resolve

    def resolve(self, scope, name):
        """The scope that owns ``name`` as seen from ``scope``, or None."""
        current = scope
        first = True
        while current is not None:
            if not first and current.kind == "class":
                current = current.parent
                continue
            if name in current.globals:
                return self.module if name in self.module.bindings else None
            if name in current.nonlocals:
                current = current.parent
                first = False
                continue
            if name in current.bindings:
                return current
            first = False
            current = current.parent
        return None


# ------------------------------------------------------------------ helpers


def _span_dict(path, span, **extra):
    record = {"path": path, "line": span[0], "column": span[1], "endColumn": span[2]}
    record.update(extra)
    return record


def _dedupe(edits):
    seen = set()
    out = []
    for edit in sorted(edits, key=lambda item: (item.get("path", ""), item["line"], item["column"])):
        key = (edit.get("path", ""), edit["line"], edit["column"], edit["endColumn"])
        if key in seen:
            continue
        seen.add(key)
        out.append(edit)
    return out


def _module_path(path):
    body = path[:-3] if path.endswith(".py") else path
    if body.endswith("__init__"):
        body = body[: -len("__init__")].rstrip("/")
    return [part for part in body.split("/") if part]


def _dotted(path):
    return ".".join(_module_path(path))


def _folder(path):
    return path.rsplit("/", 1)[0] if "/" in path else ""


def _module_matches(path, target_path, dotted, same_folder_only):
    """Does the imported dotted name point at target_path?"""
    if not dotted:
        return False
    if dotted == _dotted(target_path):
        return True
    if dotted == (_module_path(target_path) or [""])[-1]:
        return _folder(path) == _folder(target_path) if same_folder_only else True
    return False


def _resolve_relative(importer_path, module, level):
    if not level:
        return module or ""
    parts = _module_path(importer_path)
    if not importer_path.endswith("__init__.py"):
        parts = parts[:-1]
    drop = level - 1
    if drop:
        parts = parts[: max(0, len(parts) - drop)]
    if module:
        parts = parts + module.split(".")
    return ".".join(parts)


def _import_dotted(importer_path, record):
    if record["kind"] == "module":
        return record["module"]
    return _resolve_relative(importer_path, record["module"], record.get("level", 0))


def _token_at(source, line, column):
    """The NAME token under the caret, 1-based line and character column."""
    tokens = _tokens(source)
    target = (line, column - 1)
    fallback = None
    for index, token in enumerate(tokens):
        row, start = token.start
        if row != line:
            continue
        end_col = token.end[1]
        if start <= target[1] < end_col:
            if token.type != tokenize.NAME or keyword.iskeyword(token.string):
                return None, tokens, index
            return token, tokens, index
        if end_col == target[1] and token.type == tokenize.NAME and not keyword.iskeyword(token.string):
            if fallback is None:
                fallback = (token, tokens, index)
    if fallback is not None:
        return fallback
    return None, tokens, -1


def _preceded_by_dot(tokens, index):
    if index <= 0:
        return False
    for back in range(index - 1, -1, -1):
        token = tokens[back]
        if token.type in (tokenize.NL, tokenize.NEWLINE, tokenize.INDENT, tokenize.DEDENT, tokenize.COMMENT):
            continue
        return token.string == "."
    return False


def _string_value(node):
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    if isinstance(node, ast.JoinedStr):
        parts = [value.value for value in node.values if isinstance(value, ast.Constant)]
        return "".join(part for part in parts if isinstance(part, str))
    return None


def _dynamic_refusal(tree, name, module_level, path):
    """Refuse when Python can reach this name without its identifier."""
    for node in ast.walk(tree):
        if isinstance(node, ast.Call):
            function = _func_name(node.func)
            short = function.rsplit(".", 1)[-1]
            if short in ("getattr", "setattr", "delattr", "hasattr"):
                if len(node.args) >= 2 and _string_value(node.args[1]) == name:
                    raise Refusal("dynamic_getattr", name=name, path=path)
            if short in ("globals", "locals", "vars") and not node.args:
                if module_level or short in ("locals", "vars"):
                    raise Refusal("dynamic_names", name=name, path=path)
            if short in ("exec", "eval", "compile") or function in ("ast.parse", "ast.literal_eval"):
                for argument in list(node.args) + [word.value for word in node.keywords]:
                    text = _string_value(argument)
                    if text and _string_word(text, name):
                        raise Refusal("dynamic_code", name=name, path=path)
        if isinstance(node, ast.Call):
            for word in node.keywords:
                if word.arg is not None or not isinstance(word.value, ast.Dict):
                    continue
                for key in word.value.keys:
                    if _string_value(key) == name:
                        raise Refusal("dynamic_kwargs", name=name, path=path)
        if isinstance(node, ast.Subscript):
            if _string_value(node.slice) == name:
                target = _chain(node.value)
                if target and target[-1] in ("kwargs", "kw", "kwds", "options", "params"):
                    raise Refusal("dynamic_kwargs", name=name, path=path)
        if isinstance(node, ast.Assign):
            for target in node.targets:
                chain = _chain(target) if isinstance(target, ast.Name) else None
                if chain and chain[-1] in ("code", "source", "src", "script", "snippet", "program"):
                    text = _string_value(node.value)
                    if text and _string_word(text, name):
                        raise Refusal("dynamic_code", name=name, path=path)
    return None


def _all_strings(analyzer, path, tree, name):
    edits = []
    for node in ast.walk(tree):
        targets = []
        if isinstance(node, ast.Assign):
            targets = node.targets
            value = node.value
        elif isinstance(node, ast.AnnAssign) and node.value is not None:
            targets = [node.target]
            value = node.value
        else:
            continue
        if not any(isinstance(item, ast.Name) and item.id == "__all__" for item in targets):
            continue
        if not isinstance(value, (ast.List, ast.Tuple, ast.Set)):
            continue
        for element in value.elts:
            text = _string_value(element)
            if text != name:
                continue
            line = analyzer._line(element.lineno)
            start = _char_col(line, element.col_offset) + 1
            edits.append(_span_dict(path, (element.lineno, start, start + len(name))))
    return edits


def _top_binding(analyzer, name):
    return name in analyzer.module.bindings


def _module_target_edits(sources, target_path, name):
    """Every edit a module-level rename needs, across the vault."""
    target_source = sources[target_path]
    try:
        target_tree = ast.parse(target_source, filename=target_path)
    except SyntaxError as error:
        raise Refusal("syntax_error", path=target_path, line=(error.lineno or 1))
    target = _Analyzer(target_source).build(target_tree)
    target.path = target_path

    if target.stars:
        star = target.stars[0]
        raise Refusal("star_import", path=target_path, module=star["module"] or ".")

    _dynamic_refusal(target_tree, name, True, target_path)

    edits = []
    for symbol in target.symbols:
        if symbol["name"] != name:
            continue
        if target.resolve(symbol["scope"], name) is target.module:
            edits.append(_span_dict(target_path, symbol["span"]))
    edits.extend(_all_strings(target, target_path, target_tree, name))

    for path in sorted(sources):
        if path == target_path:
            continue
        source = sources[path]
        try:
            tree = ast.parse(source, filename=path)
        except SyntaxError as error:
            raise Refusal("syntax_error", path=path, line=(error.lineno or 1))
        analyzer = _Analyzer(source).build(tree)
        analyzer.path = path

        for star in analyzer.stars:
            dotted = _resolve_relative(path, star["module"], star.get("level", 0))
            if _module_matches(path, target_path, dotted, True):
                raise Refusal("star_import", path=path, module=star["module"] or ".")

        touches_target = False
        for record in analyzer.imports:
            dotted = _import_dotted(path, record)
            if not _module_matches(path, target_path, dotted, True):
                continue
            if record["kind"] == "module":
                expected = record["chain"]
                for attribute in analyzer.attributes:
                    if attribute["name"] != name:
                        continue
                    if attribute["chain"] == expected:
                        touches_target = True
                        edits.append(_span_dict(path, attribute["span"]))
            else:
                if record["source"] != name:
                    continue
                touches_target = True
                edits.append(_span_dict(path, record["source_span"]))
                if not record["asname"]:
                    for symbol in analyzer.symbols:
                        if symbol["name"] != name:
                            continue
                        if symbol["scope"] is not record["scope"]:
                            continue
                        if analyzer.resolve(symbol["scope"], name) is not record["scope"]:
                            continue
                        edits.append(_span_dict(path, symbol["span"]))
        if touches_target:
            _dynamic_refusal(tree, name, True, path)

    return _dedupe(edits)


def _local_edits(analyzer, path, symbol, tree, name):
    target = analyzer.resolve(symbol["scope"], name)
    if target is None:
        raise Refusal("unresolved", name=name)
    kind = target.bindings.get(name) or "local"
    owner = target.name
    _dynamic_refusal(target.node if target.kind == "function" and target.node else tree, name, False, path)
    edits = []
    for item in analyzer.symbols:
        if item["name"] != name:
            continue
        if analyzer.resolve(item["scope"], name) is target:
            edits.append(_span_dict(path, item["span"]))
    return _dedupe(edits), kind, owner


def plan_rename(files, path, line, column):
    """Analyse one rename. Returns an edit list or one refusal."""
    try:
        return _plan(files, path, line, column)
    except Refusal as refusal:
        return {"ok": False, "refusal": {"code": refusal.code, "data": refusal.data}}


def _plan(files, path, line, column):
    sources = {}
    for item in (files.items() if isinstance(files, dict) else files) or []:
        if isinstance(item, tuple) and len(item) == 2:
            item = {"path": item[0], "source": item[1]}
        if not isinstance(item, dict):
            continue
        item_path = item.get("path")
        item_source = item.get("source")
        if isinstance(item_path, str) and isinstance(item_source, str):
            sources[item_path] = item_source
    if path not in sources:
        raise Refusal("missing_file", path=path)

    source = sources[path]
    try:
        tree = ast.parse(source, filename=path)
    except SyntaxError as error:
        raise Refusal("syntax_error", path=path, line=(error.lineno or 1))

    token, tokens, index = _token_at(source, line, column)
    if token is None:
        raise Refusal("no_name")
    name = token.string

    analyzer = _Analyzer(source).build(tree)
    analyzer.path = path
    span = (token.start[0], token.start[1], token.end[1])

    if _preceded_by_dot(tokens, index):
        attribute = next((item for item in analyzer.attributes if item["span"] == span), None)
        if attribute is None:
            raise Refusal("attribute", name=name)
        return _plan_attribute(sources, path, analyzer, attribute, name)

    symbol = next((item for item in analyzer.symbols if item["span"] == span), None)
    if symbol is None:
        symbol = next((item for item in analyzer.symbols if item.get("source_span") == span), None)
    if symbol is None:
        if name in BUILTIN_NAMES:
            raise Refusal("builtin", name=name)
        raise Refusal("unresolved", name=name)

    bound_name = symbol["name"]
    owner_scope = analyzer.resolve(symbol["scope"], bound_name)
    if owner_scope is None:
        if name in BUILTIN_NAMES:
            raise Refusal("builtin", name=name)
        raise Refusal("unresolved", name=name)
    if owner_scope.kind == "class":
        raise Refusal("class_scope", name=bound_name, owner=owner_scope.name)

    imports = [item for item in analyzer.imports if item["scope"] is owner_scope and item["bound"] == bound_name]
    if imports and owner_scope.kind == "module":
        record = imports[0]
        if record["kind"] == "from":
            module_dotted = _import_dotted(path, record)
            target_path = _module_file(sources, path, module_dotted)
            if target_path is None:
                raise Refusal("external_import", name=record["source"], module=module_dotted or ".")
            module_analyzer = _parse_module(sources, target_path)
            if not _top_binding(module_analyzer, record["source"]):
                raise Refusal("external_import", name=record["source"], module=module_dotted or ".")
            return _module_plan(sources, target_path, record["source"])
        # `import pkg.core as name` only binds a local alias: rename it here.
        edits, kind, owner = _local_edits(analyzer, path, symbol, tree, bound_name)
        return {"ok": True, "name": bound_name, "kind": kind, "owner": owner, "edits": edits}

    if owner_scope.kind == "module":
        return _module_plan(sources, path, name, owner_scope.bindings.get(name, "global"))

    edits, kind, owner = _local_edits(analyzer, path, symbol, tree, bound_name)
    return {
        "ok": True,
        "name": bound_name,
        "kind": kind,
        "owner": owner,
        "edits": edits,
    }


def _plan_attribute(sources, path, analyzer, attribute, name):
    chain = attribute["chain"]
    if not chain:
        raise Refusal("attribute", name=name)
    root = chain[0]
    root_scope = analyzer.resolve(attribute["scope"], root)
    record = None
    if root_scope is not None:
        for item in analyzer.imports:
            if item["bound"] != root:
                continue
            if item["scope"] is not root_scope:
                continue
            if item["chain"] == chain:
                record = item
                break
    if record is None:
        raise Refusal("attribute", name=name)
    dotted = _import_dotted(path, record)
    target_path = _module_file(sources, path, dotted)
    if target_path is None:
        raise Refusal("external_import", name=name, module=dotted or ".")
    module_analyzer = _parse_module(sources, target_path)
    if not _top_binding(module_analyzer, name):
        raise Refusal("attribute", name=name)
    return _module_plan(sources, target_path, name, module_analyzer.module.bindings.get(name, "global"))


def _module_plan(sources, target_path, name, kind="global"):
    edits = _module_target_edits(sources, target_path, name)
    if not edits:
        raise Refusal("unresolved", name=name)
    return {
        "ok": True,
        "name": name,
        "kind": kind,
        "owner": "<module>",
        "edits": edits,
    }


def _parse_module(sources, path):
    try:
        tree = ast.parse(sources[path], filename=path)
    except SyntaxError as error:
        raise Refusal("syntax_error", path=path, line=(error.lineno or 1))
    analyzer = _Analyzer(sources[path]).build(tree)
    analyzer.path = path
    return analyzer


def _module_file(sources, importer_path, dotted):
    """The vault file an import points at, or None for an outside module."""
    if not dotted:
        return None
    candidates = []
    for path in sources:
        if not path.endswith(".py"):
            continue
        if _module_matches(importer_path, path, dotted, True):
            candidates.append(path)
    if not candidates:
        return None
    exact = [path for path in candidates if dotted == _dotted(path)]
    if exact:
        return sorted(exact)[0]
    same_folder = [path for path in candidates if _folder(path) == _folder(importer_path)]
    pool = same_folder or candidates
    return sorted(pool)[0]



