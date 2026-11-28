"use client";

import { WALLET_NAME, type WalletProfileId } from "@dappdrill/core";
import { Wallet } from "lucide-react";
import { DropdownMenuItem, DropdownMenuLabel, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from "@/components/ui/dropdown-menu";
import { WalletIcon } from "@/components/web3-icons";

/** The words of every way to test with another wallet. */
export const ANOTHER_WALLET = "Test with another wallet";

/** The wallets left to test with, in a menu's submenu: picking one is `onPick`. */
export function WalletSubmenu({ left, disabled, onPick }: { left: WalletProfileId[]; disabled?: boolean; onPick: (wallet: WalletProfileId) => void }) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger disabled={disabled}>
        <Wallet aria-hidden="true" />
        {ANOTHER_WALLET}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="min-w-44">
        <WalletItems left={left} onPick={onPick} />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

/** One item for each wallet left, or a line saying there is none. */
export function WalletItems({ left, none = "It has a copy for every wallet.", onPick }: { left: WalletProfileId[]; none?: string; onPick: (wallet: WalletProfileId) => void }) {
  if (left.length === 0) return <DropdownMenuLabel className="max-w-56 font-normal text-muted-foreground">{none}</DropdownMenuLabel>;
  return left.map((w) => (
    <DropdownMenuItem key={w} onSelect={() => onPick(w)}>
      <WalletIcon wallet={w} className="size-4" />
      {WALLET_NAME[w]}
    </DropdownMenuItem>
  ));
}
