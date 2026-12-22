/**
 * What one phone wallet must say about itself: its pinned build and its own screens on a phone. Everything else
 * (the phone, its snapshots, the policy's answers, the phone's log) is the same for every phone wallet and lives
 * beside this file. A driver is a folder of its own under wallet/, listed in wallets.ts.
 */
import type { Family, PhoneWalletId } from "@dappdrill/core";
import type { Phone } from "../../phone/adb.js";
import type { Network } from "../extension/driver.js";

/** The one passcode of every phone wallet on every phone. No secret: the accounts on the phones are test accounts. */
export const PHONE_PASSCODE = "270514";

export interface PhoneBuild {
  version: string;
  /** The Android package. */
  package: string;
  /** The APK files as pulled from a phone that has them from Play (`pnpm phone pull`): a base, and any splits. */
  files: { name: string; sha256: string }[];
  /** Its native code is for arm64 phones only: an x86_64 phone runs it through translation, once it is unpacked (prepare.ts). */
  arm64Only?: boolean;
}

export interface PhoneDriver {
  id: PhoneWalletId;
  family: Family;
  build: PhoneBuild;
  /** The wallet's screens on a phone. Nothing is done on them yet. `log` is the session's, with the wallet's id in front. */
  open(phone: Phone, log: (message: string) => void): PhoneScreens;
}

export interface PhoneScreens {
  /** Prepare only: the wallet's first screens on a fresh install, with PHONE_PASSCODE, and no account. */
  setUp(): Promise<void>;
  /** The wallet in front and unlocked. */
  unlock(): Promise<void>;
  /** Selects the account, importing it from its secret when the wallet doesn't hold it. */
  useAccount(account: { address: string; secret: string }): Promise<void>;
  /** EVM wallets: the network, added when the wallet doesn't have it. */
  useNetwork?(network: Network): Promise<void>;
  /** Opens what a scan read (a wc: URI, a xumm.app/sign link) in the wallet. */
  open(uri: string): Promise<void>;
  /** Waits for the wallet to ask its user something, and says what, read off its screen. Nothing when it asked nothing in time. */
  asked(timeoutMs: number, stop: () => boolean): Promise<PhoneAsk | undefined>;
}

/** One question on the phone's screen. */
export interface PhoneAsk {
  kind: "connect" | "sign";
  /** What the wallet calls it: "SignIn", "Payment", "eth_sendTransaction". */
  method: string;
  /** Read off the screen: the fields it shows, by their labels. */
  params: Record<string, string>;
  /** The screen in a line, for the phone's log. */
  screen: string;
  /** Agrees and confirms (a slide, the passcode). When the wallet won't, says what it shows instead. */
  yes(): Promise<{ pressed: true } | { pressed: false; why?: string }>;
  no(): Promise<void>;
}
