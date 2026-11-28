import { isCode, startOf, type Action, type Check, type Suite, type WalletId } from "@dappdrill/core";

export { isCode };

type Line = Action | Check;

/** A test with a line that isn't code yet. */
export const unwritten = (test: { steps: Line[]; cleanup: Line[] }): boolean => ![...test.steps, ...test.cleanup].every(isCode);

/** What the tests of this wallet start with has a line that isn't code yet: the setup, and the reset where `reset` says it is done. */
export function startUnwritten(suite: Pick<Suite, "setup" | "reset" | "wallets">, wallet: WalletId, reset: boolean): boolean {
  const start = startOf(suite, wallet);
  return ![...(start.setup?.steps ?? []), ...(reset ? (start.reset?.steps ?? []) : [])].every(isCode);
}
