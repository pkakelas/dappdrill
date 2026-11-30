import { readdir, readFile, rm } from "node:fs/promises";
import { join, relative } from "node:path";
import type { Test } from "@dappdrill/core";
import { loadTests, writeJson, writeText, type TestsFile } from "../files.js";
import { bundleRuntime } from "../export/runtime.js";
import { SPEC_MARK, renderSpec } from "../export/spec.js";
import { pickTests } from "./util.js";

export interface ExportFlags {
  to: string;
  only?: string;
}

/** The runner's file in the export, beside the config. */
const RUNTIME = "dappdrill.mjs";

/**
 * `dappdrill export`: the tests file as a Playwright project of its own. One spec per test, each line a step
 * named by its sentence; dappdrill.json for where the app is and how a test starts; the runner bundled from
 * DappDrill's source. One way: what is changed in a spec stays there, and the tests file stays what make and
 * repair write. Exporting again writes the specs again.
 */
export async function exportCommand(file: string, flags: ExportFlags): Promise<number> {
  const tests = await loadTests(file);
  const picked = pickTests(tests, flags.only);
  const out = flags.to;

  const deps = await bundleRuntime(join(out, RUNTIME));
  const { tests: _tests, ...rest } = tests;
  await writeJson(join(out, "dappdrill.json"), { ...rest, tests: [] } satisfies TestsFile);
  await writeText(join(out, "playwright.config.ts"), config(tests));
  await writeJson(join(out, "package.json"), { name: "dappdrill-tests", private: true, type: "module", scripts: { test: "playwright test" }, dependencies: deps });
  await writeText(join(out, ".gitignore"), "node_modules/\ntest-results/\nplaywright-report/\n");
  await writeText(join(out, "README.md"), readme(tests));

  const written = new Set<string>();
  for (const test of picked) {
    const path = specPath(test, written);
    written.add(path);
    await writeText(join(out, path), renderSpec(test, `${"../".repeat(path.split("/").length - 1)}${RUNTIME}`));
  }
  const gone = await removeStale(join(out, "tests"), new Set([...written].map((p) => join(out, p))));

  console.log(`Exported ${picked.length} ${picked.length === 1 ? "test" : "tests"} to ${out}${gone ? ` (removed ${gone} spec${gone === 1 ? "" : "s"} of tests no longer in the file)` : ""}. To run them:\n`);
  console.log(`  cd ${out}\n  npm install\n  npx playwright install chromium\n  ${tests.account === "kept" || tests.fund.length ? "DAPPDRILL_KEY=<hex> " : ""}npx playwright test`);
  return 0;
}

/** A name as a file name: "Deposit 100 hUSDC" → "deposit-100-husdc". */
const slugify = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");

/** tests/<group>/<name>.spec.ts, with the wallet in the name of a copy for another one. */
function specPath(test: Test, taken: Set<string>): string {
  const dir = test.group ? `tests/${slugify(test.group)}` : "tests";
  const base = `${slugify(test.name) || "test"}${test.wallet && test.wallet !== "builtin" ? `.${test.wallet}` : ""}`;
  let path = `${dir}/${base}.spec.ts`;
  for (let i = 2; taken.has(path); i++) path = `${dir}/${base}-${i}.spec.ts`;
  return path;
}

/** Removes the specs an earlier export wrote for tests that are gone. A file it didn't write is left alone. */
async function removeStale(dir: string, keep: Set<string>): Promise<number> {
  const files = await readdir(dir, { recursive: true }).catch(() => [] as string[]);
  let gone = 0;
  for (const name of files.filter((f) => f.endsWith(".spec.ts"))) {
    const path = join(dir, name);
    if (keep.has(path) || !(await readFile(path, "utf8")).startsWith(SPEC_MARK)) continue;
    await rm(path);
    gone++;
  }
  return gone;
}

function config(file: TestsFile): string {
  const kept = file.account === "kept";
  return `import { defineConfig } from "playwright/test";

// Written by dappdrill export. Each test opens a browser of its own with the DappDrill wallet in it, as a DappDrill
// run does, so there is nothing to set under \`use\`. Videos and pictures of each line are attached to the report.
export default defineConfig({
  testDir: "tests",
  // A test pays a new account, does the setup, then its lines: minutes, not seconds.
  timeout: 15 * 60_000,
  // A failure is run once more before it counts.
  retries: 1,
  ${kept ? "// A kept account is one user: two tests on it at once would undo each other.\n  workers: 1," : "// Each test runs on a new account of its own, four at a time.\n  workers: 4,\n  fullyParallel: true,"}
  reporter: [["list"], ["html", { open: "never" }]],
});
`;
}

function readme(file: TestsFile): string {
  const key = file.account === "kept" ? "the key of the kept account" : file.fund.length ? "the key that pays each new account" : undefined;
  return `# ${new URL(file.url).host} tests

Exported by DappDrill from its tests file. Each spec in \`tests/\` is one test, and each line of it a step named by its
sentence. The lines are replayed by DappDrill's own runner (\`${RUNTIME}\`), so a test goes here as it does in a DappDrill run:
on the app's real chains, with the DappDrill wallet in the page and every request to sign reviewed.

\`\`\`bash
npm install
npx playwright install chromium
${key ? "DAPPDRILL_KEY=<hex> " : ""}npx playwright test
npx playwright show-report
\`\`\`

- \`dappdrill.json\` says where the app is, its chains, the account the tests run on and the setup each test starts from.
${key ? `- \`DAPPDRILL_KEY\` is ${key}.\n` : ""}- \`DAPPDRILL_URL\` runs the tests on another deploy of the app (a preview). \`DAPPDRILL_HEADERS\` sends headers to the app's own site, one \`Name: value\` per line.
- \`--headed\` shows the browser.
- A test that couldn't be verified (a line that isn't code yet, or no longer fits the page) is skipped, and says why.
  Repair the tests file with \`dappdrill repair\` and export again.
`;
}
