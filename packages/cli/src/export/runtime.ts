/**
 * DappDrill's runner for exported specs, bundled into one file from the engine's own source
 * (@dappdrill/engine/playwright), so the export needs nothing of DappDrill's to run. What stays outside is
 * installed from npm: Playwright, viem, zod. A run calls no model, so the model backends are left out.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Plugin } from "esbuild";

/** Packages the bundle imports and the export's package.json installs. Anything else it imports is a mistake. */
const EXTERNAL = ["playwright", "patchright", "viem", "zod"];

const NO_MODELS = `const none = () => {
  throw new Error("An exported test calls no model. A line that isn't code yet is written by dappdrill repair.");
};
export const createApiLlm = none;
export const createAgentSdkLlm = none;
`;

/** The engine's model backends (agent/llm.ts imports them) as a module that says there are none. */
const noModels: Plugin = {
  name: "no-models",
  setup(b) {
    b.onResolve({ filter: /^\.\/llm-(api|agent-sdk)\.js$/ }, (args) => (args.importer.endsWith(`${path.sep}agent${path.sep}llm.ts`) ? { path: args.path, namespace: "no-models" } : undefined));
    b.onLoad({ filter: /.*/, namespace: "no-models" }, () => ({ contents: NO_MODELS, loader: "js" }));
  },
};

/** Writes the runner to `outfile` and returns the npm packages it needs, at the versions the engine has installed. */
export async function bundleRuntime(outfile: string): Promise<Record<string, string>> {
  const entry = fileURLToPath(import.meta.resolve("@dappdrill/engine/playwright"));
  const result = await build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    external: EXTERNAL.flatMap((p) => [p, `${p}/*`]),
    plugins: [noModels],
    banner: { js: "// DappDrill's runner, written by `dappdrill export` from DappDrill's source. Don't edit it: export again." },
    metafile: true,
    logLevel: "silent",
  });
  const imports = Object.values(result.metafile.outputs).flatMap((o) => o.imports.filter((i) => i.external && !i.path.startsWith("node:")).map((i) => i.path));
  const packages = [...new Set(imports.map((i) => (i.startsWith("@") ? i.split("/").slice(0, 2) : i.split("/").slice(0, 1)).join("/")))];
  const stray = packages.filter((p) => !EXTERNAL.includes(p));
  if (stray.length) throw new Error(`The runner would need ${stray.join(", ")}, which an export doesn't install.`);
  // The very versions DappDrill runs with: a newer Playwright wants a browser of its own, and may act otherwise.
  const engine = path.join(path.dirname(entry), "..", "..");
  const version = async (p: string) => (JSON.parse(await readFile(path.join(engine, "node_modules", p, "package.json"), "utf8")) as { version: string }).version;
  return Object.fromEntries(await Promise.all(packages.sort().map(async (p) => [p, await version(p)] as const)));
}
