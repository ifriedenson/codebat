import esbuild from "esbuild";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";

const production = process.argv.includes("--production");
const watch = process.argv.includes("--watch");
const outDir = ".build";

const MIME_BY_EXT = {
  ".ttf": "font/ttf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".gif": "image/gif",
};

/**
 * Monaco ships CSS that references a codicon font by relative path. The plugin
 * must be a single main.js, so CSS is inlined into a style tag and font/icon
 * references become data URLs.
 */
async function inlineCssUrls(css, directory) {
  const matches = [...css.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)];
  if (matches.length === 0) return css;
  let out = "";
  let cursor = 0;
  for (const match of matches) {
    const reference = match[2];
    out += css.slice(cursor, match.index);
    cursor = match.index + match[0].length;
    if (/^(data:|https?:|#)/.test(reference)) {
      out += match[0];
      continue;
    }
    const file = path.resolve(directory, reference.split(/[?#]/)[0]);
    try {
      const bytes = await readFile(file);
      const mime = MIME_BY_EXT[path.extname(file).toLowerCase()] ?? "application/octet-stream";
      out += `url("data:${mime};base64,${bytes.toString("base64")}")`;
    } catch {
      out += match[0];
    }
  }
  return out + css.slice(cursor);
}

const inlineCssPlugin = {
  name: "codebat-inline-css",
  setup(build) {
    build.onLoad({ filter: /\.css$/ }, async (args) => {
      const css = await inlineCssUrls(await readFile(args.path, "utf8"), path.dirname(args.path));
      const id = path.relative(process.cwd(), args.path).split(path.sep).join("/");
      return {
        loader: "js",
        contents: `
const id = ${JSON.stringify(id)};
const css = ${JSON.stringify(css)};
if (typeof document !== "undefined" && !document.querySelector('style[data-codebat-css="' + id + '"]')) {
  const style = document.createElement("style");
  style.setAttribute("data-codebat-css", id);
  style.textContent = css;
  document.head.appendChild(style);
}
export default css;
`,
      };
    });
  },
};

const workerSources = {
  pyodide: path.join(outDir, "pyodide-worker.js"),
  editor: path.join(outDir, "editor.worker.js"),
};

const workerTextPlugin = {
  name: "codebat-worker-text",
  setup(build) {
    build.onResolve({ filter: /^virtual:codebat-worker:/ }, (args) => ({
      path: args.path.slice("virtual:codebat-worker:".length),
      namespace: "codebat-worker-text",
    }));
    build.onLoad({ filter: /.*/, namespace: "codebat-worker-text" }, async (args) => {
      const file = workerSources[args.path];
      if (!file) throw new Error(`Unknown worker "${args.path}"`);
      const text = await readFile(file, "utf8");
      return { contents: `export default ${JSON.stringify(text)};`, loader: "js" };
    });
  },
};

async function buildAuxiliary(entry, outfile) {
  await esbuild.build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2020",
    minify: production,
    legalComments: "none",
    logLevel: "warning",
  });
}

await mkdir(outDir, { recursive: true });
await buildAuxiliary("node_modules/monaco-editor/esm/vs/editor/editor.worker.js", workerSources.editor);
await buildAuxiliary("src/runtime/pyodideWorker.ts", workerSources.pyodide);

const mainOptions = {
  entryPoints: ["src/main.ts"],
  outfile: "main.js",
  bundle: true,
  format: "cjs",
  platform: "browser",
  target: "es2020",
  external: ["obsidian", "electron"],
  plugins: [inlineCssPlugin, workerTextPlugin],
  minify: production,
  sourcemap: false,
  legalComments: "none",
  logLevel: "info",
  define: {
    "process.env.NODE_ENV": JSON.stringify(production ? "production" : "development"),
  },
};

if (watch) {
  const context = await esbuild.context(mainOptions);
  await context.watch();
  console.log("[codebat] watching src/ (workers are rebuilt on restart)");
} else {
  await esbuild.build(mainOptions);
  console.log("[codebat] built main.js");
}
