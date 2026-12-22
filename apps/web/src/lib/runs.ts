/**
 * Starting and stopping runs and repairs, for whoever asks: a server action for the signed-in user, or an MCP tool
 * for the user its token names. The caller has checked that the user may; nothing here reads a cookie or redirects.
 */
import "server-only";
import { appTests, db, queueRepair, queueRuns, repairAsk, rowWallet, settledRuns, testRuns, tests, type Trigger } from "@dappdrill/db";
import { refusalFor } from "@dappdrill/net";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { enqueue } from "./jobs";
import { startUnwritten, unwritten } from "./lines";
import type { App } from "./session";

/** Queues a run of the tests and returns its batch, when there was anything to queue. `url` runs them against another deploy of the app instead of its own URL. */
export async function startRun(appId: string, testIds: string[], trigger: Trigger = "manual", url?: string): Promise<string | undefined> {
  // A test already queued or running isn't queued twice.
  const busy = testIds.length
    ? await db()
        .select({ id: testRuns.testId })
        .from(testRuns)
        .where(and(inArray(testRuns.testId, testIds), inArray(testRuns.status, ["queued", "running"])))
    : [];
  const ids = testIds.filter((id) => !busy.some((b) => b.id === id));
  const batchId = await queueRuns(db(), appId, ids, trigger, url);
  if (batchId) await enqueue("tests.run", { batchId });
  return batchId;
}

export const allTestIds = async (appId: string) => (await db().select({ id: tests.id }).from(tests).where(eq(tests.appId, appId))).map((t) => t.id);

export const DeployUrl = z
  .string()
  .trim()
  .max(2000)
  .pipe(z.url({ protocol: /^https?$/, error: "Give the deploy's address, starting with http:// or https://." }));

/** The deploy a run is asked against, read: nothing when it is the app's own URL, which is a plain run. An internal address is refused. */
export async function deployOf(app: Pick<App, "url">, url: string): Promise<{ url?: string } | { error: string }> {
  const parsed = DeployUrl.safeParse(url);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "That address couldn't be read." };
  const refused = await refusalFor(parsed.data);
  if (refused) return { error: refused };
  return { url: new URL(parsed.data).href === new URL(app.url).href ? undefined : parsed.data };
}

/**
 * Stops the app's runs: all of them, those of the given tests, or one run (a batch). A batch shares one browser
 * setup, so the worker stops the whole batch a running test is in. Returns how many results were queued or running.
 */
export async function stopRuns(appId: string, only: { testIds?: string[]; batchId?: string } = {}): Promise<number> {
  const scope = and(eq(testRuns.appId, appId), only.testIds ? inArray(testRuns.testId, only.testIds) : undefined, only.batchId ? eq(testRuns.batchId, only.batchId) : undefined);
  const queued = await db()
    .update(testRuns)
    .set({ status: "stopped", finishedAt: new Date() })
    .where(and(scope, eq(testRuns.status, "queued")))
    .returning({ id: testRuns.id });
  const running = await db()
    .update(testRuns)
    .set({ stopRequested: true })
    .where(and(scope, eq(testRuns.status, "running")))
    .returning({ id: testRuns.id });
  return queued.length + running.length;
}

/**
 * Starts a repair: the setups and the resets are written as code again where they need it, then the tests
 * named. With none named, every test whose last result says it needs repairing or that has a line not
 * written as code yet. The tests are run once afterwards.
 */
export async function startRepair(app: App, userId: string, testIds?: string[]): Promise<{ repairId: string } | { error: string }> {
  const rows = await appTests(db(), app.id);
  let ask: { testIds: string[]; then: string[] };
  if (testIds) {
    const own = rows.filter((t) => testIds.includes(t.id)).map((t) => t.id);
    ask = { testIds: own, then: own };
  } else {
    const settled = await settledRuns(
      db(),
      rows.map((t) => t.id),
    );
    const stopped = repairAsk([...settled.values()].flatMap((r) => (r.result ? [{ testId: r.testId, repairable: Boolean(r.result.repairable), steps: r.result.steps }] : [])));
    const waitingOnCode = rows.filter(unwritten).map((t) => t.id);
    // Every test starts with its wallet's setup and reset, so all of that wallet's tests are run again once those are written.
    const startless = rows.filter((t) => startUnwritten(app.suite, rowWallet(t), true)).map((t) => t.id);
    ask = { testIds: [...new Set([...stopped.testIds, ...waitingOnCode])], then: [...new Set([...stopped.then, ...startless, ...waitingOnCode])] };
  }
  if (ask.then.length === 0) return { error: "Nothing needs repairing." };
  const repairId = await queueRepair(db(), app.id, ask, { userId });
  if (!repairId) return { error: "A repair is going for this app already." };
  await enqueue("repair.run", { repairId });
  return { repairId };
}
