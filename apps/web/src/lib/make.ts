import "server-only";
import { MakeState, newId, type Fund, type GoalDetail, type PhoneWalletId, type TestWithId } from "@dappdrill/core";
import { accountOf, db, isMake, makes, type apps } from "@dappdrill/db";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { NO_PAYER, readFund, type FundRow } from "./funds";
import { enqueue } from "./jobs";
import { looksLikeKey } from "./secrets";

/** How many tests a make without a goal writes: one for each of the first goals the look finds. */
const TESTS_PER_MAKE = 20;

/** The heading tests are listed under. Empty: under none. */
export const Group = z.string().trim().max(40, "Keep the group's name to 40 characters.");

const Goal = z.string().trim().min(8, "Say what a user does and what they should see, in a sentence.").max(600);

/** A goal in somebody's words, read: a sentence or so, with no key in it. */
export function readGoal(text: string): { goal: string } | { error: string } {
  const parsed = Goal.safeParse(text);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "The goal couldn't be read." };
  if (looksLikeKey(parsed.data)) return { error: "That looks like a private key. Take it out: this text isn't encrypted." };
  return { goal: parsed.data };
}

/**
 * What a test's new account starts with, as its forms send it: nothing said (null) is what the app sends every
 * new account, no rows is an account that holds nothing. Only an app on new accounts with a key to pay from can say.
 */
export function startsWith(app: typeof apps.$inferSelect, rows: FundRow[] | null | undefined): { fund?: Fund[] } | { error: string } {
  if (!rows || accountOf(app) !== "new") return {};
  const fund = readFund(rows.slice(0, 8), { zero: true });
  if ("error" in fund) return fund;
  if (fund.length > 0 && !app.liveKeyEnc) return { error: NO_PAYER };
  return { fund };
}

export const MAKE_BUSY = "Tests are being made for this app already. Add this one when that's done.";

/**
 * Starts making tests for the app: with a goal, the one test; without, a look over the app and a test
 * for each goal it finds. The app page shows it live, and `userId` hears by email when it ends. Makes
 * on an app go one at a time: one test waits its turn behind a make that is going, and a look over the
 * whole app isn't started while one is (nothing comes back; else the make's id). `fund` is what the one test's new account starts with,
 * `group` the heading it is listed under, and `wallets` the other wallets it runs with once it is kept (with
 * none given, those the app is tested with, if the test has to do with the wallet).
 */
export async function startMake(appId: string, userId: string, goal?: string, fund?: Fund[], group?: string, details?: GoalDetail[], wallets?: TestWithId[]): Promise<string | undefined> {
  const [busy] = await db()
    .select({ id: makes.id })
    .from(makes)
    .where(and(eq(makes.appId, appId), inArray(makes.status, ["queued", "running"]), isMake, isNull(makes.wallet)));
  if (busy && !goal) return undefined;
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
  return id;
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
