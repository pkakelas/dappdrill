"use client";

import { DEFAULT_WALLET, WALLET_NAME, WalletProfileId, type TestWithId, type WalletId } from "@dappdrill/core";
import { Check } from "lucide-react";
import { cx } from "@/components/ui";
import { WalletIcon } from "@/components/web3-icons";
import { PHONE_WALLETS } from "@/lib/wallets";

/**
 * Wallets as chips, ticked in `also`: the browser wallets offered (`browser`, all of them unless told), then with
 * `phones` the wallets on a phone on a row of their own. With `builtin` the DappDrill wallet comes first, always on:
 * tests are made with it. With `name`, each ticked wallet is posted under it.
 */
export function WalletChips<W extends TestWithId>({
  also,
  onChange,
  disabled,
  name,
  phones,
  builtin = true,
  browser = WalletProfileId.options,
}: {
  also: ReadonlySet<W>;
  onChange: (next: ReadonlySet<W>) => void;
  disabled?: boolean;
  name?: string;
  phones?: boolean;
  builtin?: boolean;
  browser?: readonly WalletProfileId[];
}) {
  const chip = (w: WalletId, on: boolean, fixed: boolean) => (
    <label
      key={w}
      title={fixed ? "Tests are made with it" : undefined}
      className={cx(
        "relative flex h-9 items-center gap-2 rounded-full border pr-3 pl-2.5 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
        on ? "border-foreground/25 bg-foreground/[0.05] font-medium" : "text-muted-foreground",
        fixed ? "cursor-default" : "cursor-pointer hover:bg-foreground/[0.035] hover:text-foreground",
      )}
    >
      <input
        type="checkbox"
        className="sr-only"
        name={fixed ? undefined : name}
        value={w}
        checked={on}
        disabled={disabled || fixed}
        onChange={(e) => {
          if (fixed) return;
          const next = new Set(also);
          if (e.target.checked) next.add(w as W);
          else next.delete(w as W);
          onChange(next);
        }}
      />
      <WalletIcon wallet={w} className={cx("size-4", !on && "opacity-60 grayscale")} />
      {WALLET_NAME[w]}
      {on && <Check className="size-3.5 text-muted-foreground" aria-hidden="true" />}
    </label>
  );
  const row = (
    <div className="flex flex-wrap gap-1.5">
      {builtin && chip(DEFAULT_WALLET, true, true)}
      {browser.map((w) => chip(w, also.has(w as W), false))}
    </div>
  );
  if (!phones) return row;
  return (
    <div className="flex flex-col gap-3">
      {row}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1.5 text-sm text-muted-foreground">On a phone</span>
        {PHONE_WALLETS.map((w) => chip(w, also.has(w as W), false))}
      </div>
    </div>
  );
}
