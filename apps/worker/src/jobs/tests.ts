import path from "node:path";
import { and, eq, inArray } from "drizzle-orm";
import { LineResult, walletOf, whyStopped, type DrillEventSink, type Test, type TestResult } from "@dappdrill/core";
import { accountOf, appTests, lastResults, testRuns, type Db, type TestRunRow } from "@dappdrill/db";
import type { Engine } from "@dappdrill/engine/fake";
import type { PgBoss } from "pg-boss";
import { artifactsDir } from "../artifacts.js";
import { errorMessage, logger, type Logger } from "../log.js";
import { notifyBatch } from "../notify/index.js";
import { QUEUES, type TestsJob } from "../queues.js";
import { appSuite, buildTarget, loadApp, type AppRow } from "../target.js";
import { repairAfter } from "./repair.js";
import { stopSignal, throttle } from "./stop.js";
import { appTurn } from "./turn.js";

const FRAME_EVERY_MS = 1000;

/**
 * tests.run: run a batch of tests, in the order they show on the page: several at the same time on new
 * accounts, one after another on a kept one. No model is used: a test that stopped on a line that isn't
 * code, or whose recording no longer fits the page, is handed to a repair afterwards.
 */
export async function runTestBatch(db: Db, engine: Engine, boss: PgBoss, batchId: string, signal: AbortSignal): Promise<void> {
  const log = logger(`batch ${batchId}`);
  const runs = await db.select().from(testRuns).where(and(eq(testRuns.batchId, batchId), eq(testRuns.status, "queued")));
  if (runs.length === 0) return log.warn("nothing queued; skipping");
  const app = await loadApp(db, runs[0]!.appId);

  // A kept account is one account: jobs on it go one at a time, and the rest wait their turn (the runs stay queued).
  const kept = accountOf(app) === "kept";
  const lock = kept ? await appTurn(db, boss, app.id, QUEUES.tests, { batchId } satisfies TestsJob, log) : undefined;
  if (kept && !lock) return;
  let results: TestResult[] = [];
  try {
    results = await runBatch(db, engine, app, runs, batchId, signal, log);
  } finally {
    await lock?.release();
  }
  // Once, and never after the run a repair asked for itself: what it couldn't repair stays for a person to look at.
  if (runs[0]!.trigger !== "repair") await repairAfter(db, boss, app.id, batchId, results).catch((e) => log.warn(`could not start a repair: ${errorMessage(e)}`));
}

/** Runs the batch and returns the results of the tests that finished. */
async function runBatch(db: Db, engine: Engine, app: AppRow, runs: TestRunRow[], batchId: string, shutdown: AbortSignal, log: Logger): Promise<TestResult[]> {
  const runOf = new Map(runs.map((r) => [r.testId, r]));
  /** The batch's tests, read inside the try below: one that can't be read ends the batch with why rather than leaving it queued. */
  let byId = new Map<string, Test>();
  const dir = artifactsDir("runs", batchId);
  // One write at a time, in the order they were asked for: a line's progress never lands after the test's result.
  let writes: Promise<unknown> = Promise.resolve();
  const setRun = (testId: string, patch: Partial<TestRunRow>): Promise<unknown> =>
    (writes = writes.catch(() => {}).then(() => db.update(testRuns).set(patch).where(eq(testRuns.id, runOf.get(testId)!.id))));
  /** Progress on the way: the page shows it, and a run goes on without it. */
  const progress = (testId: string, patch: Partial<TestRunRow>) => void setRun(testId, patch).catch((e) => log.warn(`could not save a run's progress: ${errorMessage(e)}`));

  // Stopping any of the tests taken here stops them all: they share one start. One stopped before the batch was taken
  // isn't among them. With none of them left the app was deleted, and its flags with it.
  const mine = runs.map((r) => r.id);
  const stop = stopSignal(async () => {
    const left = await db.select({ stop: testRuns.stopRequested }).from(testRuns).where(inArray(testRuns.id, mine));
    return left.length === 0 || left.some((r) => r.stop);
  }, log);
  const signal = AbortSignal.any([shutdown, stop.signal]);

  /** The tests running now: the lines of each so far, and its latest picture on its way to the page. */
  const running = new Map<string, { steps: LineResult[]; frame: ReturnType<typeof throttle<string>> }>();
  const sink: DrillEventSink = (event) => {
    if (event.type === "log" && event.level !== "info") log[event.level](event.message);
    else if (event.type === "frame") {
      // A frame says whose page it shows. One that doesn't is the only running test's.
      const testId = event.testId ?? (running.size === 1 ? [...running.keys()][0] : undefined);
      if (testId) running.get(testId)?.frame.push(path.relative(dir, event.path));
    }
  };

  const done = new Map<string, TestResult>();
  /** Results on their way to their rows. The engine doesn't wait for them, and what follows the run reads the rows. */
  const saving: Promise<unknown>[] = [];
  // A batch may run against another deploy of the app (a preview, staging) instead of its own URL.
  const url = runs[0]!.url ?? undefined;
  let broke: string | undefined;
  try {
    // Page order.
    const rows = (await appTests(db, app.id)).filter((t) => runOf.has(t.id));
    const suite = appSuite(app, rows);
    // How a test did on the app's own URL says nothing about another deploy.
    const last = url ? undefined : await lastResults(db, rows);
    byId = new Map(suite.tests.map((t) => [t.id, t]));
    log.info(`started: ${suite.tests.length} tests on ${url ?? app.url}`);
    await engine.runSuite({ target: await buildTarget(db, app, "tests", url), suite, artifactsDir: dir, signal, last }, sink, {
      onStart: (testId) => {
        // A test that failed starts a second time: its lines begin again.
        const before = running.get(testId);
        const now = { steps: byId.get(testId)!.steps.map((line) => LineResult.parse({ status: "skipped", by: line.by })), frame: before?.frame ?? throttle(FRAME_EVERY_MS, (file: string) => setRun(testId, { liveFrame: file })) };
        running.set(testId, now);
        progress(testId, { status: "running", ...(before ? {} : { startedAt: new Date() }), result: soFar(byId.get(testId)!, now.steps) });
      },
      onLine: (testId, index, line) => {
        const now = testId ? running.get(testId) : undefined;
        if (!testId || !now) return;
        now.steps[index] = line;
        progress(testId, { result: soFar(byId.get(testId)!, now.steps) });
      },
      onTest: (ran) => {
        // The wallet it ran with is kept with the result, said by the engine or not.
        const result: TestResult = { ...ran, wallet: ran.wallet ?? { id: walletOf(byId.get(ran.testId)!) } };
        done.set(result.testId, result);
        const was = running.get(result.testId);
        running.delete(result.testId);
        saving.push(
          (async () => {
            await was?.frame.flush();
            await setRun(result.testId, { status: result.outcome, result, finishedAt: new Date() });
            log.info(`${byId.get(result.testId)!.name}: ${result.outcome}${result.repairable ? ", needs repairing" : ""}`);
          })().catch((e) => log.warn(`could not save a result: ${errorMessage(e)}`)),
        );
      },
    });
  } catch (e) {
    if (!signal.aborted) {
      broke = errorMessage(e);
      log.error("failed", e);
    }
  } finally {
    stop.end();
  }
  await Promise.all(saving);
  await Promise.all([...running.values()].map((r) => r.frame.flush()));
  await finishLeftovers(db, [...runOf.values()].filter((r) => !done.has(r.testId)), broke, byId);

  await notifyBatch(db, app, batchId, url).catch((e) => log.warn(`notifications failed: ${errorMessage(e)}`));
  // A batch against another deploy says nothing about the app's own tests: nothing is repaired for it.
  return url ? [] : [...done.values()];
}

/** A result for a test still running: the lines done so far. The row's status says it is running. */
const soFar = (test: Pick<Test, "id" | "wallet">, steps: LineResult[]): TestResult => ({ testId: test.id, wallet: { id: walletOf(test) }, outcome: "unverified", steps, values: {}, cleanup: [], reset: [], repairable: false, signingReviews: [], rerun: false, durationMs: 0, costUsd: 0 });

/**
 * Runs the engine never finished. Stopped when somebody stopped the batch or the worker shut down;
 * Couldn't verify, with why, when our side broke. The lines already done are kept.
 */
async function finishLeftovers(db: Db, left: TestRunRow[], broke: string | undefined, byId: Map<string, Test>): Promise<void> {
  if (left.length === 0) return;
  for (const row of await db.select({ id: testRuns.id, testId: testRuns.testId, result: testRuns.result }).from(testRuns).where(inArray(testRuns.id, left.map((r) => r.id)))) {
    const result: TestResult | null = broke ? { ...(row.result ?? soFar(byId.get(row.testId) ?? { id: row.testId }, [])), outcome: "unverified", reason: whyStopped(broke) } : row.result;
    await db.update(testRuns).set({ status: broke ? "unverified" : "stopped", result, finishedAt: new Date() }).where(eq(testRuns.id, row.id));
  }
}
