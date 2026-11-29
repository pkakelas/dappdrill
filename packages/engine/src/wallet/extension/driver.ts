/**
 * What one wallet extension must say about itself: its pinned build and its own screens. Everything else a
 * real extension needs (the build fetched, the profile, the tap, the policy's answers) is the same for every
 * wallet and lives beside this file. A driver is a folder of its own under wallet/, listed in wallets.ts.
 */
import type { BrowserContext } from "playwright";
import type { WalletProfileId, WalletRequest } from "@dappdrill/core";
import type { Hex } from "../../types.js";
import type { Build } from "./build.js";

export interface WalletDriver {
  id: WalletProfileId;
  build: Build;
  /** The wallet's screens in a browser launched with it. Nothing is done on them yet. `log` is the session's, with the wallet's id in front. */
  open(context: BrowserContext, extensionId: string, log: (message: string) => void): Promise<WalletScreens>;
}

export interface Network {
  id: number;
  name: string;
  /** Missing when the run has no RPC of the chain: only a network the wallet knows already can be used then. */
  rpcUrl?: string;
  symbol: string;
}

export interface WalletScreens {
  /** First run: a wallet whose account is this key. */
  setUp(key: Hex): Promise<void>;
  /** A profile carried from an earlier session: unlocked, ready to be asked. */
  unlock(): Promise<void>;
  /** Selects the account, importing its key when the wallet doesn't hold it. Ends ready to be asked. */
  useAccount(address: Hex, key: Hex): Promise<void>;
  /** Selects the network, adding it when the wallet doesn't have it. Ends ready to be asked. */
  useNetwork(network: Network): Promise<void>;
  /** Waits for the wallet to ask about this request. Undefined when `over()` says it was answered unasked, or nothing was asked in time. */
  asked(request: WalletRequest, over: () => boolean, timeoutMs: number): Promise<Ask | undefined>;
}

/** One question the wallet put on its screen. */
export interface Ask {
  /** Presses what agrees. When the wallet keeps that shut, presses what refuses instead and returns what the wallet says about it. */
  yes(): Promise<{ pressed: true } | { pressed: false; why?: string }>;
  no(): Promise<void>;
}
