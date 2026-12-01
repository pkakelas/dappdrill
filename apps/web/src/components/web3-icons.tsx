import { WALLET_NAME, WalletProfileId, type ChainInfo, type WalletId } from "@dappdrill/core";
import { Network } from "lucide-react";
import { cx } from "@/components/ui";

// Logos in public/icons come from web3icons (MIT), all but builtin.svg, which is our own wallet's, and xaman.svg, a plain mark in Xaman's blue.
const LOGO = "size-[18px] shrink-0";

const CHAIN_LOGOS: Record<number, string> = {
  1: "ethereum",
  8453: "base",
  42161: "arbitrum",
  10: "optimism",
  137: "polygon",
  56: "bnb",
  11155111: "ethereum",
  84532: "base",
  421614: "arbitrum",
  11155420: "optimism",
};

/** The wallet brands a form offers, in the order it lists them. */
export const WALLETS = WalletProfileId.options.map((id) => ({ id, name: WALLET_NAME[id] }));

/** A logo is decoration: its name is written beside it. */
export function WalletIcon({ wallet, className }: { wallet: WalletId; className?: string }) {
  const logo = wallet === "metamask-mobile" ? "metamask" : wallet;
  return <img src={`/icons/${logo}.svg`} alt="" className={cx(LOGO, className)} />;
}

/** Testnets share their mainnet's logo. Chains we have no logo for get a plain one. */
export function ChainIcon({ chain, className }: { chain: Pick<ChainInfo, "id">; className?: string }) {
  const logo = CHAIN_LOGOS[chain.id];
  if (logo) return <img src={`/icons/${logo}.svg`} alt="" className={cx(LOGO, className)} />;
  return <Network className={cx(LOGO, "text-muted-foreground", className)} aria-hidden="true" />;
}
