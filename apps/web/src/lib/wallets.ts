import { WalletProfileId, type WalletId } from "@dappdrill/core";

/** The name our wallet goes by in a new app, until someone picks another. */
export const LISTED_FIRST: WalletProfileId = "metamask";

/**
 * Whether a test has to do with the wallet, so that another wallet could make it go another way: a line answers
 * the wallet (approves, refuses) or checks what it signed or sent, or the test is about connecting it. A test whose
 * only word on the wallet is that nothing was asked of it doesn't. A guess for what to offer first, never a rule.
 */
export function usesWallet(test: { name: string; steps: unknown[] }): boolean {
  if (/\b(dis)?connect|\bwallet\b/i.test(test.name)) return true;
  return test.steps.some((step) => {
    const s = step as { do?: string; run?: { kind?: string }[]; expect?: unknown };
    if (s.run?.some((r) => r.kind === "wallet" || r.kind === "refuse")) return true;
    if (s.do && /\b(dis)?connect/i.test(s.do)) return true;
    return asksSigned(s.expect);
  });
}

function asksSigned(expect: unknown): boolean {
  const e = expect as { kind?: string; of?: unknown[] } | undefined;
  if (!e) return false;
  if (e.kind === "signed" || e.kind === "mined") return true;
  return Boolean(e.of?.some(asksSigned));
}

/** The wallets one of these families of tests has no test with yet, in the order the forms list wallets. `has` is each family's wallets. */
export function walletsLeft(has: WalletId[][]): WalletProfileId[] {
  return WalletProfileId.options.filter((w) => has.some((wallets) => !wallets.includes(w)));
}
