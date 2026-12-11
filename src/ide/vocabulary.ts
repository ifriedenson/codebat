/** Names offered by completion when Python is not running. */
export const PYTHON_KEYWORDS = [
	"False", "None", "True", "and", "as", "assert", "async", "await", "break", "class",
	"continue", "def", "del", "elif", "else", "except", "finally", "for", "from", "global",
	"if", "import", "in", "is", "lambda", "nonlocal", "not", "or", "pass", "raise", "return",
	"try", "while", "with", "yield", "match", "case",
];

export const PYTHON_BUILTINS = [
	"abs", "aiter", "all", "anext", "any", "ascii", "bin", "bool", "breakpoint", "bytearray",
	"bytes", "callable", "chr", "classmethod", "compile", "complex", "delattr", "dict", "dir",
	"divmod", "enumerate", "eval", "exec", "filter", "float", "format", "frozenset", "getattr",
	"globals", "hasattr", "hash", "help", "hex", "id", "input", "int", "isinstance", "issubclass",
	"iter", "len", "list", "locals", "map", "max", "memoryview", "min", "next", "object", "oct",
	"open", "ord", "pow", "print", "property", "range", "repr", "reversed", "round", "set",
	"setattr", "slice", "sorted", "staticmethod", "str", "sum", "super", "tuple", "type", "vars",
	"zip", "Exception", "ValueError", "TypeError", "KeyError", "IndexError", "RuntimeError",
	"StopIteration", "FileNotFoundError", "ZeroDivisionError", "AttributeError", "ImportError",
	"NotImplementedError", "AssertionError", "OSError", "IOError", "NameError",
];

export const STDLIB_MODULES = [
	"abc", "argparse", "array", "ast", "asyncio", "base64", "bisect", "builtins", "calendar",
	"cmath", "collections", "contextlib", "copy", "csv", "dataclasses", "datetime", "decimal",
	"difflib", "enum", "errno", "functools", "gc", "getpass", "glob", "gzip", "hashlib", "heapq",
	"html", "http", "importlib", "inspect", "io", "itertools", "json", "keyword", "linecache",
	"locale", "logging", "math", "mimetypes", "operator", "os", "pathlib", "pickle", "platform",
	"pprint", "profile", "queue", "random", "re", "secrets", "shlex", "shutil", "signal", "site",
	"socket", "sqlite3", "statistics", "string", "struct", "subprocess", "sys", "tarfile",
	"tempfile", "textwrap", "threading", "time", "timeit", "tokenize", "traceback", "types",
	"typing", "unicodedata", "unittest", "urllib", "uuid", "warnings", "weakref", "zipfile", "zoneinfo",
];

/** Completion after `import ` / `from ` only offers modules. */
export const MODULE_HINTS: Record<string, string> = {
	math: "Mathematical functions.",
	csv: "Read and write CSV files.",
	json: "JSON encoder and decoder.",
	os: "Operating system interfaces, including paths.",
	sys: "Interpreter state.",
	pathlib: "Object-oriented filesystem paths.",
	datetime: "Dates and times.",
	re: "Regular expressions.",
	collections: "Specialised containers.",
	itertools: "Iterator building blocks.",
	typing: "Type hints.",
	numpy: "Arrays and numerical work.",
	pandas: "Tables and data analysis.",
	matplotlib: "Plots and figures.",
	scipy: "Scientific computing.",
	sklearn: "Machine learning.",
	statsmodels: "Statistical models.",
	sympy: "Symbolic mathematics.",
	PIL: "Image handling.",
	pytest: "Testing framework.",
	seaborn: "Statistical plots.",
	openpyxl: "Excel files.",
};

export function allCompletionNames(): string[] {
	return [...PYTHON_KEYWORDS, ...PYTHON_BUILTINS, ...STDLIB_MODULES];
}
