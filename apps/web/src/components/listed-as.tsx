"use client";

import type { WalletProfileId } from "@dappdrill/core";
import type { ReactNode } from "react";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { WALLETS, WalletIcon } from "@/components/web3-icons";

/** The name our wallet goes by in the app's wallet list, posted as `wallet`. `label` heads the open list. */
/** `compact` sits in a line of text. */
export function ListedAsSelect({ id, value, onChange, label, compact }: { id: string; value: WalletProfileId; onChange: (wallet: WalletProfileId) => void; label?: ReactNode; compact?: boolean }) {
  return (
    <Select name="wallet" value={value} onValueChange={(v) => onChange(v as WalletProfileId)}>
      <SelectTrigger id={id} size={compact ? "sm" : "default"} className={compact ? "w-fit text-foreground" : "w-full data-[size=default]:h-11"}>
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
