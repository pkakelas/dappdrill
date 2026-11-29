"use client";

import type { WalletProfileId } from "@dappdrill/core";
import type { ReactNode } from "react";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { WALLETS, WalletIcon } from "@/components/web3-icons";

export const LISTED_AS = "Listed in your app as";

/** The name our wallet goes by in the app's wallet list, posted as `wallet`. `label` heads the open list. */
export function ListedAsSelect({ id, value, onChange, label }: { id: string; value: WalletProfileId; onChange: (wallet: WalletProfileId) => void; label?: ReactNode }) {
  return (
    <Select name="wallet" value={value} onValueChange={(v) => onChange(v as WalletProfileId)}>
      <SelectTrigger id={id} className="w-full data-[size=default]:h-11">
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper">
        <SelectGroup>
          {label && <SelectLabel className="max-w-60">{label}</SelectLabel>}
          {WALLETS.map((option) => (
            <SelectItem key={option.id} value={option.id}>
              <WalletIcon wallet={option.id} />
              {option.name}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}
