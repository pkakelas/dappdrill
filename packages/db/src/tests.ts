/**
 * Test operations shared by the web app and the worker.
 * Anything that needs a job returns ids; the caller sends the job.
 */
import { and, asc, count, desc, eq, gte, inArray, isNull, lte, max, min, or, sql, type SQL } from "drizzle-orm";
import { canCopy, DEFAULT_WALLET, familyOf, isPhone, linesForWallet, newId, setupForWallet, Suite, Test, WalletId, WalletProfileId, withStart, type Fault, type LineResult, type PhoneWalletId, type TestResult, type TestWithId, type Verdict } from "@dappdrill/core";
import type { Db } from "./client.js";
import { apps, makes, testRuns, tests, type RepairState, type RunStatus, type Trigger } from "./schema/app.js";

export type TestRow = typeof tests.$inferSelect;
export type TestRunRow = typeof testRuns.$inferSelect;

/** The pool, or a transaction on it. */
export type Conn = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Changes the app's row from what it holds now, with the row locked until the change is written, so
 * jobs side by side and the owner's own edits keep what each other wrote. `change` returns nothing to
 * leave the row as it is.
 */
export async function updateApp(db: Db, appId: string, change: (app: typeof apps.$inferSelect) => Partial<typeof apps.$inferInsert> | undefined): Promise<void> {
  await db.transaction(async (tx) => {
    const [app] = await tx.select().from(apps).where(eq(apps.id, appId)).for("update");
    if (!app) throw new Error(`App ${appId} not found`);
    const patch = change(app);
    if (patch) await tx.update(apps).set(patch).where(eq(apps.id, appId));
  });
}

/** Rows of `makes` that are repairs, and those that make tests. */
export const isRepair = sql`${makes.state} -> 'repair' is not null`;
export const isMake = sql`${makes.state} -> 'repair' is null`;

/** The row as the engine's test. Its id is the row's. */
export function testOf(t: TestRow): Test {
  return Test.parse({
    id: t.id,
    name: t.name,
    goal: t.goal,
    details: t.details ?? undefined,
    group: t.group ?? undefined,
    startPath: t.startPath,
    values: t.values,
    steps: t.steps,
    cleanup: t.cleanup,
    fund: t.fund ?? undefined,
    wallet: t.wallet ?? undefined,
  });
}

/** The wallet the test runs with. */
export const rowWallet = (t: Pick<TestRow, "wallet">): WalletId => t.wallet ?? DEFAULT_WALLET;

/** The app's suite: what it keeps with the app, and these tests. */
export function suiteOf(app: Pick<typeof apps.$inferSelect, "suite">, rows: TestRow[]): Suite {
  return Suite.parse({ ...app.suite, tests: rows.map(testOf) });
}

/** The app's tests in order. */
export async function appTests(db: Conn, appId: string): Promise<TestRow[]> {
  return db.select().from(tests).where(eq(tests.appId, appId)).orderBy(asc(tests.position), asc(tests.createdAt));
}

/** Saves a test at the end of the app's list, under a new id. `faults` are what it was kept for failing on. */
export async function addTest(db: Conn, appId: string, test: Test, faults: Fault[] = []): Promise<string> {
  const id = newId("test");
  const wallet = WalletId.optional().parse(test.wallet);
  await db.insert(tests).values({
    id,
    appId,
    name: test.name,
    goal: test.goal,
    details: test.details,
    group: test.group,
    startPath: test.startPath,
    values: test.values,
    steps: test.steps,
    cleanup: test.cleanup,
    fund: test.fund,
    faults,
    wallet: wallet === DEFAULT_WALLET ? null : wallet,
    position: await nextPosition(db, appId),
  });
  return id;
}

/** The brand the app lists the default wallet as. */
const listedAsOf = (app: { settings: { wallets: WalletProfileId[] } }): WalletProfileId => app.settings.wallets[0] ?? "metamask";

/** What a copy takes of its original: all a run reads, with the lines that name the default wallet's brand left for a repair to write for this one. */
const taken = (t: TestRow, wallet: WalletId, listedAs: WalletProfileId) => ({
  goal: t.goal,
  details: t.details,
  startPath: t.startPath,
  values: t.values,
  steps: linesForWallet(t.steps, wallet, listedAs),
  cleanup: linesForWallet(t.cleanup, wallet, listedAs),
  fund: t.fund,
});

/**
 * Copies of these tests that run with another wallet, made in one go. A copy has the test's name, group, goal, lines,
 * values, funds and faults, and sits beside it in the list. A copy asked of a copy is one more of its original's,
 * and none is made where the original has one for the wallet already, runs with it itself, or is on another kind
 * of chain than the wallet speaks. When the wallet
 * isn't the one the app lists the default as, the app needs a way in for it of its own: the default setup's
 * lines with the wallet's name, to record in the repair its first run asks for, as are the copy's own lines
 * that name the default's brand. Returns the copies made.
 */
export async function addCopies(db: Conn, appId: string, testIds: string[], wallet: WalletId, { ifTestedWith = false } = {}): Promise<TestRow[]> {
  const asked = WalletId.parse(wallet);
  return db.transaction(async (tx) => {
    // Locked first, so two of these side by side make each copy once and the app's setup for the wallet once.
    const [app] = await tx.select().from(apps).where(eq(apps.id, appId)).for("update");
    if (!app || testIds.length === 0) return [];
    // A make copies a kept test for the wallets the app is tested with as they stand now, not as they stood when it read them.
    if (ifTestedWith && !app.settings.testWith?.includes(asked as TestWithId)) return [];
    const listedAs = listedAsOf(app);
    const picked = await tx
      .select({ id: tests.id, of: tests.variantOf })
      .from(tests)
      .where(and(eq(tests.appId, appId), inArray(tests.id, testIds)));
    const rootIds = [...new Set(picked.map((t) => t.of ?? t.id))];
    if (rootIds.length === 0) return [];
    const roots = await tx
      .select()
      .from(tests)
      .where(and(eq(tests.appId, appId), inArray(tests.id, rootIds)))
      .orderBy(asc(tests.position), asc(tests.createdAt));
    const had = await tx
      .select({ of: tests.variantOf })
      .from(tests)
      .where(and(inArray(tests.variantOf, rootIds), eq(tests.wallet, asked)));
    const missing = roots.filter((t) => rowWallet(t) !== asked && familyOf(rowWallet(t)) === familyOf(asked) && !had.some((h) => h.of === t.id));
    if (missing.length === 0) return [];
    const made = await tx
      .insert(tests)
      .values(missing.map((t) => ({ id: newId("test"), appId, name: t.name, group: t.group, ...taken(t, asked, listedAs), faults: t.faults, position: t.position, wallet: asked, variantOf: t.id })))
      .onConflictDoNothing()
      .returning();
    const setup = app.suite.wallets?.[asked] ? undefined : setupForWallet(app.suite.setup, asked, listedAs);
    if (made.length > 0 && setup)
      await tx
        .update(apps)
        .set({ suite: withStart(app.suite, asked, { setup }) })
        .where(eq(apps.id, appId));
    return made;
  });
}

/**
 * The real wallets the app is tested with, as ticked: a wallet ticked now gets a copy of each test it can do
 * (`canCopy`), and one no longer ticked loses every test that runs with it, copies and its own alike, with their
 * results (a running one is asked to stop). A wallet on a phone ticked now gets tests of its own too, from a look
 * the caller starts for each of `looks`; one on another kind of chain than the app's tests starts from none of
 * their lines. Tests kept later are copied by the make. Done with the app's row locked, so a make copying a test
 * at the same time sees the wallets either before or after. Returns the copies made and how many were deleted.
 */
export async function setTestWith(db: Conn, appId: string, wanted: TestWithId[]): Promise<{ made: TestRow[]; deleted: number; looks: PhoneWalletId[] }> {
  return db.transaction(async (tx) => {
    const [app] = await tx.select().from(apps).where(eq(apps.id, appId)).for("update");
    if (!app) return { made: [], deleted: 0, looks: [] };
    const had = app.settings.testWith ?? [];
    const added = wanted.filter((w) => !had.includes(w));
    const looks = added.filter(isPhone);
    let suite = app.suite;
    for (const w of looks) if (familyOf(w) !== familyOf(DEFAULT_WALLET) && !suite.wallets?.[w]) suite = { ...suite, wallets: { ...suite.wallets, [w]: { apart: true } } };
    await tx
      .update(apps)
      .set({ settings: { ...app.settings, testWith: wanted.length ? wanted : undefined }, suite })
      .where(eq(apps.id, appId));

    const rows = await appTests(tx, appId);
    const gone = had.filter((w) => !wanted.includes(w));
    const dropped = rows.filter((t) => gone.some((w) => w === rowWallet(t))).map((t) => t.id);
    if (dropped.length) {
      await tx
        .update(testRuns)
        .set({ stopRequested: true })
        .where(and(eq(testRuns.appId, appId), inArray(testRuns.testId, dropped), eq(testRuns.status, "running")));
      await tx.delete(tests).where(and(eq(tests.appId, appId), inArray(tests.id, dropped)));
    }

    const made: TestRow[] = [];
    for (const wallet of added) {
      const can = rows.filter((t) => isOriginal(t) && canCopy({ ...t, wallet: rowWallet(t) }, wallet)).map((t) => t.id);
      made.push(...(await addCopies(tx, appId, can, wallet)));
    }
    return { made, deleted: dropped.length, looks };
  });
}

/** A test made with the DappDrill wallet, as opposed to a copy for another wallet (or one whose original was deleted). */
export const isOriginal = (t: Pick<TestRow, "wallet" | "variantOf">): boolean => !t.variantOf && rowWallet(t) === DEFAULT_WALLET;

/** These tests with their originals and every copy of those: a test and its copies share their name and their group. */
export async function withCopies(db: Conn, appId: string, testIds: string[]): Promise<string[]> {
  if (testIds.length === 0) return [];
  const picked = await db
    .select({ id: tests.id, of: tests.variantOf })
    .from(tests)
    .where(and(eq(tests.appId, appId), inArray(tests.id, testIds)));
  const roots = [...new Set(picked.map((t) => t.of ?? t.id))];
  if (roots.length === 0) return [];
  const rows = await db
    .select({ id: tests.id })
    .from(tests)
    .where(and(eq(tests.appId, appId), or(inArray(tests.id, roots), inArray(tests.variantOf, roots))));
  return rows.map((r) => r.id);
}

/** Gives these tests a name or a group, and their copies and originals the same. Neither is read by a run, so no test counts as edited. */
export async function nameTests(db: Conn, appId: string, testIds: string[], change: { name?: string; group?: string | null }): Promise<void> {
  const ids = await withCopies(db, appId, testIds);
  if (ids.length === 0 || (change.name === undefined && change.group === undefined)) return;
  await db
    .update(tests)
    .set(change)
    .where(and(eq(tests.appId, appId), inArray(tests.id, ids)));
}

/** The copy's goal, lines and funds replaced with its original's as they are now. False when the original is gone. */
export async function takeOriginalSteps(db: Conn, copyId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [copy] = await tx.select().from(tests).where(eq(tests.id, copyId)).for("update");
    const [original] = copy?.variantOf ? await tx.select().from(tests).where(eq(tests.id, copy.variantOf)) : [];
    const [app] = copy ? await tx.select({ settings: apps.settings }).from(apps).where(eq(apps.id, copy.appId)) : [];
    if (!copy || !original || !app) return false;
    await tx
      .update(tests)
      .set({ ...taken(original, rowWallet(copy), listedAsOf(app)), ...touched() })
      .where(eq(tests.id, copyId));
    return true;
  });
}

const FINISHED: RunStatus[] = ["passed", "failed", "unverified"];

/**
 * A run on the app's own URL. How a test stands reads from these alone: a run against another deploy
 * (a preview, staging) says how that deploy did, and is kept with its batch.
 */
export const onOwnUrl = isNull(testRuns.url);

/** The latest run of each test on the app's own URL, whatever its status, or a run going now wherever it is against. */
export async function latestRuns(db: Db, testIds: string[]): Promise<Map<string, TestRunRow>> {
  return newestRuns(db, testIds, or(onOwnUrl, inArray(testRuns.status, ["queued", "running"])));
}

/** The latest finished result of each test on the app's own URL: what its status reads from. A queued or stopped run doesn't replace it. */
export async function settledRuns(db: Db, testIds: string[]): Promise<Map<string, TestRunRow>> {
  return newestRuns(db, testIds, and(onOwnUrl, inArray(testRuns.status, FINISHED)));
}

/** The latest finished result of each of these tests on the app's own URL, where the test is still as it was then. */
export async function lastResults(db: Db, rows: Pick<TestRow, "id" | "updatedAt">[]): Promise<Record<string, TestResult>> {
  const settled = await settledRuns(
    db,
    rows.map((r) => r.id),
  );
  return Object.fromEntries(
    rows.flatMap(({ id, updatedAt }) => {
      const run = settled.get(id);
      return run?.result && run.createdAt > updatedAt ? [[id, run.result]] : [];
    }),
  );
}

async function newestRuns(db: Db, testIds: string[], extra?: SQL): Promise<Map<string, TestRunRow>> {
  if (testIds.length === 0) return new Map();
  const rows = await db
    .selectDistinctOn([testRuns.testId])
    .from(testRuns)
    .where(and(inArray(testRuns.testId, testIds), extra))
    .orderBy(testRuns.testId, desc(testRuns.createdAt));
  return new Map(rows.map((r) => [r.testId, r]));
}

/** How each test's latest finished runs on the app's own URL went, newest first, up to `n` a test. */
export async function recentOutcomes(db: Db, testIds: string[], n = 10): Promise<Map<string, RunStatus[]>> {
  if (testIds.length === 0) return new Map();
  const ranked = db
    .select({ testId: testRuns.testId, status: testRuns.status, nth: sql<number>`row_number() over (partition by ${testRuns.testId} order by ${testRuns.createdAt} desc)`.as("nth") })
    .from(testRuns)
    .where(and(inArray(testRuns.testId, testIds), onOwnUrl, inArray(testRuns.status, FINISHED)))
    .as("ranked");
  const rows = await db.select().from(ranked).where(lte(ranked.nth, n)).orderBy(ranked.testId, ranked.nth);
  const by = new Map<string, RunStatus[]>();
  for (const r of rows) by.set(r.testId, [...(by.get(r.testId) ?? []), r.status]);
  return by;
}

export interface Batch {
  batchId: string;
  trigger: Trigger;
  total: number;
  passed: number;
  failed: number;
  unverified: number;
  active: number;
  startedAt: Date;
  finishedAt: Date | null;
  /** Another deploy of the app the batch ran against, when it didn't run against the app's own URL. */
  url: string | null;
  /** The one test it ran, when it ran only one: its name and the wallet it runs with. */
  only: { name: string; wallet: WalletId } | null;
}

/** The app's runs (batches of results), newest first. Nothing is stored for a batch beyond its results. */
export async function listBatches(db: Db, appId: string, limit = 50): Promise<Batch[]> {
  const n = (status: RunStatus[]) => sql<number>`count(*) filter (where ${inArray(testRuns.status, status)})`.mapWith(Number);
  const rows = await db
    .select({
      batchId: testRuns.batchId,
      trigger: min(testRuns.trigger),
      total: count(),
      passed: n(["passed"]),
      failed: n(["failed"]),
      unverified: n(["unverified"]),
      active: n(["queued", "running"]),
      startedAt: min(testRuns.createdAt),
      finishedAt: max(testRuns.finishedAt),
      url: min(testRuns.url),
      name: min(tests.name),
      wallet: min(tests.wallet),
    })
    .from(testRuns)
    .innerJoin(tests, eq(tests.id, testRuns.testId))
    .where(eq(testRuns.appId, appId))
    .groupBy(testRuns.batchId)
    .orderBy(desc(min(testRuns.createdAt)))
    .limit(limit);
  return rows.map(({ name, wallet, ...r }) => ({
    ...r,
    only: r.total === 1 && name ? { name, wallet: (wallet as WalletId | null) ?? DEFAULT_WALLET } : null,
    trigger: (r.trigger ?? "manual") as Trigger,
    startedAt: new Date(r.startedAt as unknown as string),
    finishedAt: r.active > 0 || !r.finishedAt ? null : new Date(r.finishedAt as unknown as string),
  }));
}

export type RunSummary = Awaited<ReturnType<typeof runHistory>>[number];

/** An app's finished runs since `since`, newest first, without the heavy result. */
export async function runHistory(db: Db, appId: string, since: Date) {
  return db
    .select({
      id: testRuns.id,
      testId: testRuns.testId,
      status: testRuns.status,
      createdAt: testRuns.createdAt,
      startedAt: testRuns.startedAt,
      finishedAt: testRuns.finishedAt,
      costUsd: sql<number | null>`(${testRuns.result}->>'costUsd')::real`,
      verdicts: sql<Verdict[]>`coalesce((select jsonb_agg(r->>'verdict') from jsonb_array_elements(${testRuns.result}->'signingReviews') r), '[]'::jsonb)`,
    })
    .from(testRuns)
    .where(and(eq(testRuns.appId, appId), gte(testRuns.createdAt, since), inArray(testRuns.status, FINISHED)))
    .orderBy(desc(testRuns.createdAt));
}

/**
 * Queued results for these tests of the app, as one batch (a run). `url` runs the batch against
 * another deploy of the app (a preview, staging) instead of its own URL.
 */
export async function queueRuns(db: Db, appId: string, testIds: string[], trigger: Trigger, url?: string): Promise<string | undefined> {
  if (testIds.length === 0) return undefined;
  const rows = await db
    .select({ id: tests.id })
    .from(tests)
    .where(and(eq(tests.appId, appId), inArray(tests.id, testIds)));
  if (rows.length === 0) return undefined;
  const batchId = newId("batch");
  await db.insert(testRuns).values(rows.map((r) => ({ id: newId("run"), appId, testId: r.id, batchId, trigger, url: url ?? null })));
  return batchId;
}

/**
 * Stops the app's runs: all of them, those of the given tests, or one run (a batch). A batch shares one start, so the
 * worker stops the whole batch a stopped test is in. A queued test may be in a batch the worker has taken already and
 * hasn't come to yet, so it gets the flag as well: the worker goes by that alone. Returns how many were queued or running.
 */
export async function stopRuns(db: Conn, appId: string, only: { testIds?: string[]; batchId?: string } = {}): Promise<number> {
  const scope = and(eq(testRuns.appId, appId), only.testIds ? inArray(testRuns.testId, only.testIds) : undefined, only.batchId ? eq(testRuns.batchId, only.batchId) : undefined);
  const queued = await db
    .update(testRuns)
    .set({ status: "stopped", stopRequested: true, finishedAt: new Date() })
    .where(and(scope, eq(testRuns.status, "queued")))
    .returning({ id: testRuns.id });
  const running = await db
    .update(testRuns)
    .set({ stopRequested: true })
    .where(and(scope, eq(testRuns.status, "running")))
    .returning({ id: testRuns.id });
  return queued.length + running.length;
}

/** What a repair is asked for: the tests to write again, and the tests to run once it is done. */
export interface RepairAsk {
  testIds: string[];
  then: string[];
}

/**
 * What to repair after these results. A test that stopped on a line of its own is repaired. One that never
 * reached its lines stopped in the setup or the reset, which every repair does first, so it is only run again.
 */
export function repairAsk(results: { testId: string; repairable: boolean; steps: Pick<LineResult, "status">[] }[]): RepairAsk {
  const stopped = results.filter((r) => r.repairable);
  return { testIds: stopped.filter((r) => r.steps.some((s) => s.status !== "skipped")).map((r) => r.testId), then: stopped.map((r) => r.testId) };
}

/**
 * A queued repair for the app, as a row of `makes`. Nothing is queued while another repair of the app is
 * queued or running, or when the ask is empty. `afterBatch` is the run that asked for it; `userId` the person who did.
 */
export async function queueRepair(db: Db, appId: string, ask: RepairAsk, by: { afterBatch?: string; userId?: string } = {}): Promise<string | undefined> {
  if (ask.then.length === 0 && ask.testIds.length === 0) return undefined;
  const [busy] = await db
    .select({ id: makes.id })
    .from(makes)
    .where(and(eq(makes.appId, appId), inArray(makes.status, ["queued", "running"]), isRepair))
    .limit(1);
  if (busy) return undefined;
  const rows = await db.select({ id: tests.id, name: tests.name }).from(tests).where(eq(tests.appId, appId)).orderBy(asc(tests.position), asc(tests.createdAt));
  const repair: RepairState = {
    afterBatch: by.afterBatch,
    tests: rows.filter((t) => ask.testIds.includes(t.id)).map((t) => ({ testId: t.id, name: t.name, status: "waiting" })),
    then: rows.filter((t) => ask.then.includes(t.id) || ask.testIds.includes(t.id)).map((t) => t.id),
  };
  const id = newId("repair");
  await db.insert(makes).values({ id, appId, count: repair.tests.length, state: { stage: "making", goals: [], repair }, requestedBy: by.userId ?? null });
  return id;
}

/** The position after the app's last test. */
async function nextPosition(db: Conn, appId: string): Promise<number> {
  const [row] = await db
    .select({ n: max(tests.position) })
    .from(tests)
    .where(eq(tests.appId, appId));
  return (row?.n ?? -1) + 1;
}

/** Bumps updated_at; used with every edit of a test. */
export const touched = () => ({ updatedAt: sql`now()` });
