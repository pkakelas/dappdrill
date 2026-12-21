import { WalletProfileId, type PhoneWalletId, type TestWithId, type WalletId } from "@dappdrill/core";

/** The name our wallet goes by in a new app, until someone picks another. */
export const LISTED_FIRST: WalletProfileId = "metamask";

/** The wallets one of these families of tests has no test with yet, in the order the forms list wallets. `has` is each family's wallets. */
export function walletsLeft(has: WalletId[][]): WalletProfileId[] {
  return WalletProfileId.options.filter((w) => has.some((wallets) => !wallets.includes(w)));
}

/** The wallets on a phone the forms offer: those DappDrill drives already. */
export const PHONE_WALLETS: PhoneWalletId[] = ["xaman"];

/** The real wallets an app's tests run with too, as the forms post them (`testWith`, one per ticked wallet). */
export function readTestWith(form: FormData): TestWithId[] {
  const ticked = new Set(form.getAll("testWith").map(String));
  return [...WalletProfileId.options, ...PHONE_WALLETS].filter((w) => ticked.has(w));
}
