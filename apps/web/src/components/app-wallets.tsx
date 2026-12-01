"use client";

import { brandOf, isPhone, WALLET_NAME, WalletProfileId, type TestWithId } from "@dappdrill/core";
import type { ReactNode } from "react";
import { FieldDescription } from "@/components/ui/field";
import { WalletChips } from "@/components/wallet-chips";

/** The browser wallets of the list, in the order the forms show them. */
export const browserOf = (listed: ReadonlySet<TestWithId>): WalletProfileId[] => WalletProfileId.options.filter((w) => listed.has(w));

/**
 * The wallets an app's users connect with, posted as `wallets` (at least one), then of those in the browser the ones
 * its tests run with too, posted as `testWith`. A wallet on a phone in the list gets tests of its own, made with it.
 * `alsoNote` says what ticking a wallet does to the tests there are; `children` follow the two.
 */
export function AppWallets({
  listed,
  onListed,
  also,
  onAlso,
  disabled,
  alsoNote,
  children,
}: {
  listed: ReadonlySet<TestWithId>;
  onListed: (next: ReadonlySet<TestWithId>) => void;
  also: ReadonlySet<WalletProfileId>;
  onAlso: (next: ReadonlySet<WalletProfileId>) => void;
  disabled?: boolean;
  alsoNote?: ReactNode;
  children?: ReactNode;
}) {
  const browser = browserOf(listed);
  const phones = [...listed].filter(isPhone);
  return (
    <>
      <fieldset id="wallets" className="flex scroll-mt-24 flex-col gap-3">
        <legend className="mb-3 text-sm leading-none font-medium">Wallets in your app</legend>
        <WalletChips also={listed} onChange={onListed} disabled={disabled} name="wallets" builtin={false} phones />
        <FieldDescription>
          {listed.size === 0 ? "Tick the wallets your users connect with, at least one." : `Tests are made with the DappDrill wallet, which goes by ${WALLET_NAME[brandOf([...listed])]} in your app's wallet list.`}
          {phones.length > 0 && ` ${phones.map((w) => WALLET_NAME[w]).join(" and ")} ${phones.length > 1 ? "get tests of their own" : "gets tests of its own"}, made with it on a phone.`}
        </FieldDescription>
      </fieldset>
      {browser.length > 0 && (
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-3 text-sm leading-none font-medium">Tests run with</legend>
          <WalletChips also={also} onChange={onAlso} disabled={disabled} name="testWith" browser={browser} />
          <FieldDescription>
            {alsoNote ?? ([...also].some((w) => listed.has(w)) ? "Tests that connect, sign or refuse run with each wallet ticked too, in its real extension." : "Tick a wallet to run the tests that connect or sign with its real extension too.")}
          </FieldDescription>
        </fieldset>
      )}
      {children}
    </>
  );
}
