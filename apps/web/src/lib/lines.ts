import { DEFAULT_WALLET, isCode, startOf, type Action, type Check, type Suite, type WalletId } from "@dappdrill/core";
import type { RepairState } from "@dappdrill/db";

export { isCode };

type Line = Action | Check;

/** A test with a line that isn't code yet. */
export const unwritten = (test: { steps: Line[]; cleanup: Line[] }): boolean => ![...test.steps, ...test.cleanup].every(isCode);

/** What the tests of this wallet start with has a line that isn't code yet: the setup, and the reset where `reset` says it is done. */
export function startUnwritten(suite: Pick<Suite, "setup" | "reset" | "wallets">, wallet: WalletId, reset: boolean): boolean {
  const start = startOf(suite, wallet);
  return ![...(start.setup?.steps ?? []), ...(reset ? (start.reset?.steps ?? []) : [])].every(isCode);
}

/** A wallet with a setup of its own that was never recorded: tests were copied for it, and nothing has been done with it in the app yet. */
export function neverSetUp(suite: Pick<Suite, "wallets">, wallet: WalletId): boolean {
  const steps = suite.wallets?.[wallet]?.setup?.steps ?? [];
  return steps.length > 0 && !steps.some(isCode);
}

/**
 * The wallets a repair sets up for the first time, when that is all it is for: every test it repairs or runs
 * afterwards is of a wallet that was never set up. None for a repair of anything else, which is a repair.
 */
export function firstSetups(suite: Pick<Suite, "wallets">, repair: Pick<RepairState, "tests" | "then">, tests: { id: string; wallet: WalletId | null }[]): WalletId[] {
  const ids = new Set([...repair.then, ...repair.tests.map((t) => t.testId)]);
  const wallets = [...new Set(tests.filter((t) => ids.has(t.id)).map((t) => t.wallet ?? DEFAULT_WALLET))];
  return wallets.length > 0 && wallets.every((w) => neverSetUp(suite, w)) ? wallets : [];
}
