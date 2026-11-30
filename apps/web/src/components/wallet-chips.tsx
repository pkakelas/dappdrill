"use client";

import { DEFAULT_WALLET, WALLET_NAME, WalletProfileId, type WalletId } from "@dappdrill/core";
import { Check } from "lucide-react";
import { cx } from "@/components/ui";
import { WalletIcon } from "@/components/web3-icons";

/**
 * The wallets tests run with, as chips: the DappDrill wallet, which tests are made with and is always on, then each
 * real wallet, ticked in `also`. With `name`, each ticked wallet is posted under it.
 */
export function WalletChips({ also, onChange, disabled, name }: { also: ReadonlySet<WalletProfileId>; onChange: (next: ReadonlySet<WalletProfileId>) => void; disabled?: boolean; name?: string }) {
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
          if (e.target.checked) next.add(w as WalletProfileId);
          else next.delete(w as WalletProfileId);
          onChange(next);
        }}
      />
      <WalletIcon wallet={w} className={cx("size-4", !on && "opacity-60 grayscale")} />
      {WALLET_NAME[w]}
      {on && <Check className="size-3.5 text-muted-foreground" aria-hidden="true" />}
    </label>
  );
  return (
    <div className="flex flex-wrap gap-1.5">
      {chip(DEFAULT_WALLET, true, true)}
      {WalletProfileId.options.map((w) => chip(w, also.has(w), false))}
    </div>
  );
}
