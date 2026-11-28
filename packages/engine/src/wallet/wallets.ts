/**
 * Every wallet a test can run with, by id: ours, or a real extension through its driver. A new wallet is a
 * folder of its own with a driver in it, and one line in DRIVERS.
 */
import { WALLET_NAME, type WalletId, type WalletProfileId } from "@dappdrill/core";
import type { ChainController, WalletPolicy } from "../types.js";
import { Wallet } from "./builtin/wallet.js";
import { coinbase } from "./coinbase/driver.js";
import type { WalletDriver } from "./extension/driver.js";
import { ExtensionWallet } from "./extension/wallet.js";
import { metamask } from "./metamask/driver.js";
import { rabby } from "./rabby/driver.js";
import type { SessionWallet } from "./session-wallet.js";
import { trust } from "./trust/driver.js";

export const DRIVERS: WalletDriver[] = [metamask, rabby, coinbase, trust];

export interface WalletStart {
  chains: ChainController;
  accounts?: { A: string; B: string };
  startChainId: number;
  policy?: Partial<WalletPolicy>;
  /** What the DappDrill wallet is listed as in the app. MetaMask when the target names none. */
  brand?: WalletProfileId;
  twoWallets?: boolean;
  /** The storage state the session carries on from, and whether the site was connected then. */
  storageState?: string;
  connected?: boolean;
  log?: (message: string) => void;
}

/** The driver of a real extension. Throws for a wallet that has none yet. */
export function driverFor(id: WalletProfileId): WalletDriver {
  const driver = DRIVERS.find((d) => d.id === id);
  if (!driver) throw new Error(`Tests with ${WALLET_NAME[id]} can't be run yet: DappDrill has no driver for its extension.`);
  return driver;
}

/** The wallet a session runs with. A real extension comes with its build unpacked and a profile ready to launch with. */
export async function sessionWallet(id: WalletId, start: WalletStart): Promise<SessionWallet> {
  if (id === "builtin") return new Wallet({ ...start, profile: start.brand ?? "metamask" });
  return ExtensionWallet.make(driverFor(id), start);
}
