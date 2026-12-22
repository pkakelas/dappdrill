/**
 * A suite whose tests are of several wallets is done a wallet at a time, the default's first, each wallet's
 * tests from its own setup and reset in a browser that has it. runSuite and repairSuite both go through here,
 * and what came of the tests is handed back in the suite's own order.
 */
import { DEFAULT_WALLET, isPhone, WALLET_NAME, walletsOf, type Suite, type TestResult, type WalletId } from "@dappdrill/core";
import { unpacked } from "../wallet/extension/build.js";
import { hasPhones } from "../phone/pool.js";
import { driverFor, phoneDriverFor } from "../wallet/wallets.js";

export interface WalletTurn {
  wallet: WalletId;
  /** What the results of its tests say they ran with: the wallet, and the pinned build of a real extension. */
  ran: NonNullable<TestResult["wallet"]>;
  /** Why none of its tests can be done: DappDrill has no driver for its extension yet, or its build couldn't be fetched. */
  cannot?: string;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** One wallet's turn. A real extension's build is fetched here, so a build that can't be had stops this wallet's tests alone. */
async function turnOf(wallet: WalletId): Promise<WalletTurn> {
  // DappDrill's own wallet has no extension, so no build either.
  if (wallet === "builtin") return { wallet, ran: { id: wallet } };
  let ran: WalletTurn["ran"] = { id: wallet };
  // A wallet on a phone is installed on the phones by `pnpm phone prepare`: here there is only a phone to be had.
  if (isPhone(wallet)) {
    try {
      ran = { id: wallet, version: phoneDriverFor(wallet).build.version };
    } catch (e) {
      return { wallet, ran, cannot: message(e) };
    }
    return hasPhones() ? { wallet, ran } : { wallet, ran, cannot: `No phone is set up for ${WALLET_NAME[wallet]} tests: DAPPDRILL_PHONES names none.` };
  }
  try {
    const driver = driverFor(wallet);
    ran = { id: wallet, version: driver.build.version };
    await unpacked(driver.id, driver.build);
    return { wallet, ran };
  } catch (e) {
    return { wallet, ran, cannot: ran.version ? `Tests with ${WALLET_NAME[wallet]} couldn't be run. ${message(e)}` : message(e) };
  }
}

/**
 * `each` for every wallet the suite's tests run with, the default's first, handed what came of that wallet's
 * tests; all of it back in the suite's order. A suite with no tests is the default's: its setup alone.
 */
export async function byWallet<R extends { testId: string }>(suite: Pick<Suite, "tests">, each: (turn: WalletTurn) => Promise<R[]>): Promise<R[]> {
  const used = walletsOf(suite);
  const done = new Map<string, R>();
  for (const wallet of used.length ? used : [DEFAULT_WALLET]) for (const r of await each(await turnOf(wallet))) done.set(r.testId, r);
  return suite.tests.flatMap((t) => done.get(t.id) ?? []);
}
