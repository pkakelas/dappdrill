/**
 * What a session needs of its wallet, whichever it is: ours in the page (builtin/) or a real extension
 * (extension/). The session treats every wallet through this one interface; wallets.ts makes them.
 */
import type { BrowserContext, Page } from "playwright";
import { SIGN_METHODS, type WalletId, type WalletProfileId, type WalletRequest } from "@dappdrill/core";
import type { PendingSign, WalletController, WalletPolicy } from "../types.js";
import type { WithExtension } from "../browser/launch.js";

/** What the session tells the wallet about the page when a request arrives. */
export interface RequestContext {
  pageUrl: string;
  buttonLabel?: string;
  /** Number of clicks seen so far; two sign requests with the same value came from one click. */
  clickSeq: number;
  /** The page that asked: the same object across its navigations (see pageGone). */
  page?: object;
}

export interface PendingSignRequest extends PendingSign {
  clickSeq: number;
  /** Which wallet the dApp used (matters in two-wallets mode). */
  wallet: WalletProfileId;
}

/** The session's side of the page, handed to the wallet when it attaches. */
export interface PageSide {
  /** Something happened in the page: live frames keep flowing. */
  touch(): void;
  /** The page was clicked, on what has this label. */
  clicked(label: string | undefined): void;
  /** What a request from this page comes with. */
  context(page: Page): RequestContext;
  /** Hosts the page called: where to look for an RPC of a chain the app never offered one for. */
  rpcHints(): string[];
}

export interface SessionWallet extends WalletController {
  readonly id: WalletId;
  /** The extension the browser must be launched with. None for a wallet that lives in the page. */
  readonly extension?: WithExtension;
  /** Gets the wallet ready in the launched browser and starts listening to what the page asks it. Before any page of the app. */
  attach(context: BrowserContext, side: PageSide): Promise<void>;
  /** A page of the wallet's own, which is no part of the test. */
  owns(page: Page): boolean;
  /** Whether the site holds a connection to the wallet. */
  isConnected(): boolean;
  /** Signing requests waiting for an answer, without taking them. */
  peekSigns(): PendingSignRequest[];
  nextSign(timeoutMs: number): Promise<PendingSignRequest>;
  /** The page loaded a new document or closed: what it asked has nobody left to answer. */
  pageGone(page: object): void;
  /**
   * Resolves once the wallet is done with what it does on its own after answering the page: a wallet that puts
   * a site on its network only once it is connected. None for a wallet that does nothing after answering.
   */
  settled?(): Promise<void>;
  /** The session is closing. */
  closeAll(): Promise<void>;
  /** The session that carries on from this storage state carries on with this wallet too. While the browser is open. */
  keep(storageState: string): Promise<void>;
  /** After the browser has closed. */
  dispose(): Promise<void>;
}

export const DEFAULT_POLICY: WalletPolicy = { autoConnect: true, autoSwitch: true, unknownChainOnce: false, autoSign: false };

/** A wallet wraps what the node said (a revert, a nonce) as "Internal JSON-RPC error" with the reason in data; keep the reason. */
export function errorLine(error: { code: number; message: string; data?: unknown }): string {
  const inner = (error.data as { message?: unknown } | undefined)?.message;
  const reason = typeof inner === "string" && inner && !error.message.includes(inner) ? `: ${inner.slice(0, 300)}` : "";
  return `${error.code} ${error.message.replace(/\.$/, reason ? "" : ".")}${reason}`;
}

export function kindOf(method: string): WalletRequest["kind"] {
  if (method === "eth_requestAccounts" || method === "wallet_requestPermissions") return "connect";
  if (method === "wallet_switchEthereumChain" || method === "wallet_addEthereumChain") return "switch";
  if ((SIGN_METHODS as readonly string[]).includes(method)) return "sign";
  return "other";
}
