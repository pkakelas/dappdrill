/**
 * DappDrill's runner as a Playwright Test fixture, for tests exported as spec files. `drill(test)` runs a test
 * the way `dappdrill run` does (a clean start on its own account, the lines replayed by code, no model), each
 * line a step named by its sentence. The app, its chains, the account and the setup come from dappdrill.json
 * beside playwright.config; the key from $DAPPDRILL_KEY. Passed is passed and Failed is failed; Couldn't verify
 * is a skipped test that says why, since Playwright has no third outcome.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test as base, type TestInfo } from "playwright/test";
import type { z } from "zod";
import { DrillTarget, Test, TestsFile, VERDICT_LABEL, walletOf, type DrillEventSink, type Fund, type LineResult, type Suite, type TestResult, type WalletId } from "@dappdrill/core";
import { openSuite, type OpenSuite } from "../run/suite.js";

/** The file beside playwright.config that says where the app is and how its tests start. */
export const CONFIG_FILE = "dappdrill.json";

/** A test as a spec writes it. Its name is the test's title, and so is its goal unless it has one. */
export type DrillTest = Omit<z.input<typeof Test>, "id" | "name" | "goal"> & { goal?: string };

interface Drill {
  /** The suite each wallet's tests run in, opened by the first test of that wallet in this worker. */
  open(wallet: WalletId, fund?: Fund[]): Promise<OpenSuite>;
  /** Where the runs' videos and pictures go. */
  dir: string;
}

export const test = base.extend<{ drill: (test: DrillTest) => Promise<void> }, { dappdrill: Drill }>({
  dappdrill: [
    async ({ headless }, use, workerInfo) => {
      const root = workerInfo.config.configFile ? path.dirname(workerInfo.config.configFile) : process.cwd();
      const file = await loadConfig(path.join(root, CONFIG_FILE));
      const { url: _url, chains: _chains, account: _account, fund: _fund, ...suite } = file;
      const target = targetOf(file);
      const dir = path.join(workerInfo.project.outputDir, "dappdrill", `worker-${workerInfo.workerIndex}`);
      const opened = new Map<WalletId, Promise<OpenSuite>>();
      const open = (wallet: WalletId, fund?: Fund[]) => {
        let suiteOf = opened.get(wallet);
        if (!suiteOf) opened.set(wallet, (suiteOf = openSuite({ target, suite: suite satisfies Suite, artifactsDir: dir, headless }, warn, { wallet, fund })));
        return suiteOf;
      };
      await use({ open, dir });
      // What the new accounts still hold goes back to the key.
      for (const suiteOf of opened.values()) await (await suiteOf.catch(() => undefined))?.close();
    },
    { scope: "worker" },
  ],
  drill: async ({ dappdrill }, use, testInfo) => {
    await use(async (written) => {
      const test = Test.parse({ ...written, id: testInfo.testId, name: testInfo.title, goal: written.goal ?? testInfo.title });
      const suite = await dappdrill.open(walletOf(test), test.fund);
      const result = await suite.run(test, { wrap: (sentence, go) => step(sentence, go, dappdrill.dir) });
      await report(testInfo, result, dappdrill.dir);
    });
  },
});

async function loadConfig(file: string): Promise<TestsFile> {
  const raw = await readFile(file, "utf8").catch((e: Error) => {
    throw new Error(`Can't read ${file}, which says where the app is: ${e.message}`);
  });
  return TestsFile.parse(JSON.parse(raw));
}

/** The app as the file says, at $DAPPDRILL_URL when that is set (a preview deploy), with the key in $DAPPDRILL_KEY. */
function targetOf(file: TestsFile): DrillTarget {
  const fundedKey = process.env.DAPPDRILL_KEY || undefined;
  if (file.account === "kept" && !fundedKey) throw new Error("A kept account needs its key: set DAPPDRILL_KEY.");
  if (file.account === "new" && file.fund.length && !fundedKey) throw new Error("New accounts are sent funds from a key: set DAPPDRILL_KEY.");
  return DrillTarget.parse({ url: process.env.DAPPDRILL_URL || file.url, chains: file.chains, account: file.account, fundedKey, fund: file.fund, headers: headersOf(process.env.DAPPDRILL_HEADERS) });
}

/** One header per line, "Name: value", for the app's own site only (a bot-protection bypass). */
function headersOf(lines = ""): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const line of lines.split("\n").filter((l) => l.trim())) {
    const m = /^\s*([^:\s]+)\s*:\s*(.*?)\s*$/.exec(line);
    if (!m || !m[2]) throw new Error(`Bad header in DAPPDRILL_HEADERS "${line.split(":")[0]}…": expected "Name: value"`);
    headers[m[1]!.toLowerCase()] = m[2];
  }
  return headers;
}

const warn: DrillEventSink = (event) => {
  if (event.type === "log" && event.level !== "info") console.error(`[dappdrill] ${event.message}`);
};

/** A line as a step: red when it failed, skipped when it couldn't be told or wasn't reached, with the page after it. */
async function step(title: string, go: () => Promise<LineResult>, dir: string): Promise<void> {
  let result: LineResult | undefined;
  try {
    await base.step(title, async (info) => {
      result = await go();
      if (result.screenshot) await info.attach("page", { path: path.join(dir, result.screenshot) }).catch(() => {});
      if (result.status === "fail") throw failure(result.note || "It didn't work.");
      if (result.status === "pass") return;
      await info.attach(result.status === "skipped" ? "not reached" : "couldn't verify", { body: result.note || "Not reached." });
      info.skip();
    });
  } catch (e) {
    // A line that didn't pass is the run's to weigh, as in any DappDrill run. One that broke is passed on.
    if (!result) throw e;
  }
}

/** An error whose stack starts in the spec, so the report shows the test's own code and not the runner's. */
function failure(message: string): Error {
  const e = new Error(message);
  const own = fileURLToPath(import.meta.url);
  e.stack = (e.stack ?? "")
    .split("\n")
    .filter((line, i) => i === 0 || !line.includes(own))
    .join("\n");
  return e;
}

async function report(info: TestInfo, r: TestResult, dir: string): Promise<void> {
  if (r.video) await info.attach("video", { path: path.join(dir, r.video), contentType: "video/webm" }).catch(() => {});
  for (const [name, value] of Object.entries(r.values)) info.annotations.push({ type: "value", description: `${name} = ${value}` });
  for (const s of r.signingReviews) if (s.verdict !== "consistent") info.annotations.push({ type: VERDICT_LABEL[s.verdict], description: `${s.title}. ${s.summary}` });
  if (r.outcome === "failed") throw failure(r.reason ?? "Failed.");
  if (r.outcome === "unverified") base.skip(true, `Couldn't verify: ${r.reason ?? "a line couldn't be told."}${r.repairable ? " Needs repairing: run dappdrill repair." : ""}`);
}
