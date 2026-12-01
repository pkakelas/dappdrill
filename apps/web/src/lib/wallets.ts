import { isPhone, WalletProfileId, type PhoneWalletId, type TestWithId, type WalletId } from "@dappdrill/core";

/** The wallets one of these families of tests has no test with yet, in the order the forms list wallets. `has` is each family's wallets. */
export function walletsLeft(has: WalletId[][]): WalletProfileId[] {
  return WalletProfileId.options.filter((w) => has.some((wallets) => !wallets.includes(w)));
}

/** The wallets on a phone the forms offer: those DappDrill drives already. */
export const PHONE_WALLETS: PhoneWalletId[] = ["xaman"];

/** The wallets an app's users connect with, as the forms post them (`wallets`, one per ticked wallet), in the order the forms list them. */
export function readWallets(form: FormData): TestWithId[] {
  const ticked = new Set(form.getAll("wallets").map(String));
  return [...WalletProfileId.options, ...PHONE_WALLETS].filter((w) => ticked.has(w));
}

/** The real wallets an app's tests run with too: the browser wallets of `listed` ticked under `testWith`, and every wallet on a phone it lists. */
export function readTestWith(form: FormData, listed: TestWithId[]): TestWithId[] {
  const ticked = new Set(form.getAll("testWith").map(String));
  return listed.filter((w) => isPhone(w) || ticked.has(w));
}

export const NO_WALLETS = "Tick the wallets your users connect with, at least one.";
