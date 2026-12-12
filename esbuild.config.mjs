import esbuild from "esbuild";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const production = process.argv.includes("--production");
const watch = process.argv.includes("--watch");
const outDir = ".build";

const binaryLoader = {
  ".ttf": "dataurl",
  ".woff": "dataurl",
  ".woff2": "dataurl",
  ".svg": "dataurl",
  ".png": "dataurl",
  	".gif": "dataurl",
	".py": "text",
};

/**
 * Obsidian loads styles.css as the plugin stylesheet. Monaco's CSS is bundled
 * by esbuild into main.css, then combined here. The vendor rules sit inside an
 * @scope whose root is CodeBat's own class, so nothing leaks into other panes.
 * Fonts stay data URLs because the release is only three files.
 */
function scopeMonacoCss(css) {
  const fontFaces = [];
  const withoutFonts = css.replace(/@font-face\{[^{}]*\}/g, (rule) => {
    fontFaces.push(rule);
    return "";
  });
  const scoped = withoutFonts.replace(/:root\{/g, ".codebat-root{");
  return `${fontFaces.join("\n")}\n@scope (.codebat-root) {\n${scoped}\n}`;
}

const stylesPlugin = {
  name: "codebat-styles",
  setup(build) {
    build.onEnd(async (result) => {
      if (result.errors.length > 0) return;
      let monacoCss;
      try {
        monacoCss = await readFile("main.css", "utf8");
      } catch {
        return;
      }
      const appCss = await readFile("src/styles.css", "utf8");
      await writeFile("styles.css", `${scopeMonacoCss(monacoCss)}\n\n${appCss}`);
      await rm("main.css", { force: true });
      console.log("[codebat] wrote styles.css");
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
    loader: binaryLoader,
    logLevel: "warning",
  });
}

await mkdir(outDir, { recursive: true });
await buildAuxiliary("node_modules/monaco-editor/esm/vs/editor/editor.worker.js", workerSources.editor);
await buildAuxiliary("src/runtime/pyodideWorker.ts", workerSources.pyodide);

const mainOptions = {
  entryPoints: ["src/main.ts"],
  outdir: ".",
  entryNames: "main",
  bundle: true,
  format: "cjs",
  platform: "browser",
  target: "es2020",
  external: ["obsidian", "electron"],
  plugins: [stylesPlugin, workerTextPlugin],
  loader: binaryLoader,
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
