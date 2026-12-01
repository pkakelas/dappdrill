import "server-only";
import { MakeState, newId, type Fund, type GoalDetail, type PhoneWalletId, type TestWithId } from "@dappdrill/core";
import { db, isMake, makes } from "@dappdrill/db";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { enqueue } from "./jobs";

/** How many tests a make without a goal writes: one for each of the first goals the look finds. */
const TESTS_PER_MAKE = 20;

/**
 * Starts making tests for the app: with a goal, the one test; without, a look over the app and a test
 * for each goal it finds. The app page shows it live, and `userId` hears by email when it ends. Makes
 * on an app go one at a time: one test waits its turn behind a make that is going, and a look over the
 * whole app isn't started while one is (false). `fund` is what the one test's new account starts with,
 * `group` the heading it is listed under, and `wallets` the other wallets it runs with once it is kept (with
 * none given, those the app is tested with, if the test has to do with the wallet).
 */
export async function startMake(appId: string, userId: string, goal?: string, fund?: Fund[], group?: string, details?: GoalDetail[], wallets?: TestWithId[]): Promise<boolean> {
  const [busy] = await db()
    .select({ id: makes.id })
    .from(makes)
    .where(and(eq(makes.appId, appId), inArray(makes.status, ["queued", "running"]), isMake, isNull(makes.wallet)));
  if (busy && !goal) return false;
  const id = newId("make");
  await db()
    .insert(makes)
    .values({
      id,
      appId,
      goal: goal ?? null,
      count: TESTS_PER_MAKE,
      requestedBy: userId,
      ...(goal && (fund || group || details?.length || wallets) ? { state: MakeState.parse({ fund, group, details: details?.length ? details : undefined, wallets }) } : {}),
    });
  await enqueue("make.run", { makeId: id });
  return true;
}

/**
 * Starts a look over the app with a wallet on a phone, and a test for each goal it finds: the wallet's own tests,
 * on a chain the DappDrill wallet isn't on. One look per wallet at a time (false when one is going).
 */
export async function startLook(appId: string, userId: string, wallet: PhoneWalletId): Promise<boolean> {
  const [busy] = await db()
    .select({ id: makes.id })
    .from(makes)
    .where(and(eq(makes.appId, appId), inArray(makes.status, ["queued", "running"]), isMake, eq(makes.wallet, wallet)));
  if (busy) return false;
  const id = newId("make");
  await db().insert(makes).values({ id, appId, goal: null, count: TESTS_PER_MAKE, wallet, requestedBy: userId });
  await enqueue("make.run", { makeId: id });
  return true;
}
