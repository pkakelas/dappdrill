/**
 * The real MetaMask extension as the session's wallet (DAPPDRILL_WALLET=metamask-extension). The injected
 * wallet is our reading of MetaMask; this is the thing itself, to check that reading against.
 *
 * MetaMask answers the page on its own. We only see what passes between them (tap.ts) and press its buttons
 * (ui.ts): a connection or a network switch as soon as it asks, when the policy says so, and a signing
 * request when approve() or reject() is called. What can't be done by pressing a button, an answer with a
 * made-up error code or a chain it pretends not to know, is refused here with the reason.
 */
import { constants } from "node:fs";
import { cp, mkdtemp, readdir, rename, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { BrowserContext, Page } from "playwright";
import { english, generateMnemonic, generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { chainInfo, newId, nowIso, type WalletRequest } from "@dappdrill/core";
import type { ChainController, Hex, WalletPolicy } from "../../types.js";
import { JsonRpcError } from "../../chain/rpc.js";
import { DEFAULT_POLICY, errorLine, kindOf, type PendingSignRequest, type RequestContext, type SessionWallet } from "../controller.js";
import * as ui from "./ui.js";

export const REAL_METAMASK = "metamask-extension";

/** Whether sessions use the real extension. Any other value than the two we know is a typo worth stopping for. */
export function realMetaMask(): boolean {
  const wallet = process.env.DAPPDRILL_WALLET?.trim();
  if (!wallet || wallet === "injected") return false;
  if (wallet === REAL_METAMASK) return true;
  throw new Error(`DAPPDRILL_WALLET is “${wallet}”. It can be “${REAL_METAMASK}” or “injected” (the default).`);
}

export interface RealMetaMaskOptions {
  chains: ChainController;
  /** Hex private keys. Generated when missing. */
  accounts?: { A: string; B: string };
  startChainId: number;
  /** The site was connected in the session this one carries on from. */
  connected?: boolean;
  policy?: Partial<WalletPolicy>;
  /** The browser profile that session left (see keep), with MetaMask as it was. */
  from?: string;
  log?: (message: string) => void;
}

type RpcError = { code: number; message: string; data?: unknown };

/** A request the page made and MetaMask hasn't answered yet, or one it asked the user about. */
interface Asked {
  req: WalletRequest;
  ctx: RequestContext;
  settled: boolean;
  error?: RpcError;
  done: Promise<void>;
  finish: () => void;
}

/** A message that isn't about a request is MetaMask telling the page its state. */
const isState = (v: unknown): v is { chainId: string; accounts: string[] } =>
  !!v && typeof v === "object" && typeof (v as { chainId?: unknown }).chainId === "string" && Array.isArray((v as { accounts?: unknown }).accounts);

/** How long MetaMask gets to answer a request it doesn't ask the user about, before the request counts as waiting for one. */
const UNASKED_MS = 300;
const ANSWER_MS = 60_000;
/** Not worth carrying to the next session. The browser registers the extension's worker again when its copy is gone. */
const CACHES = ["Default/Cache", "Default/Code Cache", "Default/GPUCache", "Default/Service Worker", "Default/DawnGraphiteCache", "Default/DawnWebGPUCache", "GraphiteDawnCache", "GrShaderCache", "ShaderCache"];

const within = (p: Promise<void>, ms: number) => Promise.race([p.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), ms))]);

export class RealMetaMask implements SessionWallet {
  readonly profile = "metamask" as const;
  readonly accounts: { A: Hex; B: Hex };

  private readonly keys: { A: string; B: string };
  private current: Hex;
  private chain: number;
  private connected: boolean;
  private readonly pol: WalletPolicy;
  private readonly reqs: WalletRequest[] = [];
  /** Requests MetaMask hasn't answered, by document and JSON-RPC id. */
  private readonly open = new Map<string, Asked>();
  /** Requests a user would be asked about, by our id. */
  private readonly asks = new Map<string, Asked>();
  private readonly signQueue: PendingSignRequest[] = [];
  private readonly signWaiters: ((p: PendingSignRequest) => void)[] = [];
  private readonly listeners = new Set<(req: WalletRequest) => void>();
  private readonly toRefuse = new Set<"connect" | "switch">();
  /** MetaMask's screen is one: what is done on it is done one thing after another. */
  private turn: Promise<unknown> = Promise.resolve();
  private mm!: Page;
  private extensionId = "";
  private dir?: string;
  private carried = false;
  private keepAt?: string;
  /** When something was last done on MetaMask's screen: an answer, an account, a network. */
  private changedAt = 0;
  private readonly chains: ChainController;
  private readonly from?: string;
  private readonly log: (m: string) => void;

  constructor(opts: RealMetaMaskOptions) {
    if (opts.policy?.unknownChainOnce) throw new Error("Real MetaMask knows the chains it knows: answering a network switch with “unknown chain” needs the injected wallet.");
    this.chains = opts.chains;
    this.chain = opts.startChainId;
    this.connected = opts.connected ?? false;
    this.pol = { ...DEFAULT_POLICY, ...opts.policy };
    this.from = opts.from;
    this.log = opts.log ?? (() => {});
    this.keys = { A: opts.accounts?.A ?? generatePrivateKey(), B: opts.accounts?.B ?? generatePrivateKey() };
    this.accounts = { A: privateKeyToAccount(this.keys.A as Hex).address, B: privateKeyToAccount(this.keys.B as Hex).address };
    this.current = this.accounts.A;
  }

  // ------------------------------------------------------------ the browser's side

  /** The folder the browser keeps its profile in: a copy of the one an earlier session left, or an empty one. */
  async profileDir(): Promise<string> {
    this.dir = await mkdtemp(path.join(os.tmpdir(), "dappdrill-metamask-"));
    if (this.from && (await stat(this.from).then((s) => s.isDirectory(), () => false))) {
      // The browser that wrote it left its lock behind when it was copied while open.
      await cp(this.from, this.dir, { recursive: true, mode: constants.COPYFILE_FICLONE, filter: (src) => !path.basename(src).startsWith("Singleton") });
      this.carried = true;
    }
    return this.dir;
  }

  /** Gets MetaMask ready in the browser that was launched with it: set up from nothing, or unlocked. */
  async start(context: BrowserContext): Promise<void> {
    const t0 = Date.now();
    this.extensionId = await ui.extensionId(context);
    this.mm = await ui.homePage(context, this.extensionId, !this.carried);
    if (this.carried) {
      await ui.unlock(this.mm, this.extensionId);
    } else {
      // The recovery phrase is nobody's: the account the tests use is imported from its key.
      await ui.onboard(this.mm, generateMnemonic(english));
      await ui.importKey(this.mm, this.keys.A);
      await this.network(this.chain);
      this.changedAt = Date.now();
    }
    if (!this.carried) await this.mm.goto(ui.promptUrl(this.extensionId));
    // One screen of MetaMask's is enough, and a second would show the same request: a tab it opens by itself is closed.
    const stray = async (page: Page) => {
      await page.waitForLoadState("domcontentloaded").catch(() => {});
      if (page !== this.mm && page.url().startsWith(`chrome-extension://${this.extensionId}/`)) await page.close().catch(() => {});
    };
    for (const other of context.pages()) await stray(other);
    context.on("page", (page) => void stray(page));
    if (!(await ui.answering(context))) this.log("metamask: no answer to a page in 30s; going on");
    this.log(`metamask: ${this.carried ? "unlocked" : "set up"} in ${Date.now() - t0}ms`);
  }

  /** The session that follows carries on from this profile: it is moved to `to` once the browser has closed. */
  async keep(to: string): Promise<void> {
    this.keepAt = to;
    await this.written();
  }

  /**
   * Waits until MetaMask has written what it was last told. It writes its state a few seconds after a change
   * (2 to 3 measured for a site it was just connected to), and a browser closed before that leaves a profile
   * in which the connection never happened. Nothing tells us the write is done, so: long enough since the
   * change, and its storage folder still for a while.
   */
  private async written(): Promise<void> {
    await this.turn;
    if (!this.dir || !this.changedAt) return;
    const store = path.join(this.dir, "Default", "Local Extension Settings");
    const files = async () => {
      const names = await readdir(store, { recursive: true }).catch(() => [] as string[]);
      const sizes = await Promise.all(names.map((name) => stat(path.join(store, name)).then((s) => `${name} ${s.size}`, () => name)));
      return sizes.sort().join("\n");
    };
    let last = await files();
    let still = Date.now();
    for (const until = this.changedAt + 20_000; Date.now() < until; ) {
      if (Date.now() - this.changedAt >= 4_000 && Date.now() - still >= 2_000) return;
      await new Promise((r) => setTimeout(r, 250));
      const now = await files();
      if (now !== last) [last, still] = [now, Date.now()];
    }
    this.log("metamask: its storage was still being written 20s after the last change; the profile is kept as it is");
  }

  /** After the browser has closed. */
  async dispose(): Promise<void> {
    const { dir, keepAt } = this;
    if (!dir) return;
    this.dir = undefined;
    if (!keepAt) return rm(dir, { recursive: true, force: true }).catch(() => {});
    for (const cache of CACHES) await rm(path.join(dir, cache), { recursive: true, force: true }).catch(() => {});
    await rm(keepAt, { recursive: true, force: true });
    // A rename can't cross to another disk.
    await rename(dir, keepAt).catch(async () => {
      await cp(dir, keepAt, { recursive: true });
      await rm(dir, { recursive: true, force: true });
    });
  }

  /** Selects the network in MetaMask, adding it with the run's RPC when MetaMask doesn't have it. */
  private async network(chainId: number): Promise<void> {
    if (await ui.selectNetwork(this.mm, chainId)) return;
    if (!this.chains.has(chainId)) throw new Error(`MetaMask has no network with chain id ${chainId}, and the run has no RPC to add it with.`);
    const name = this.chains.configs().find((c) => c.id === chainId)?.name ?? chainInfo(chainId)?.name ?? `Chain ${chainId}`;
    await ui.addNetwork(this.mm, { id: chainId, name, rpcUrl: this.chains.rpcUrl(chainId), symbol: chainInfo(chainId)?.nativeSymbol ?? "ETH" });
    if (!(await ui.selectNetwork(this.mm, chainId))) throw new Error(`MetaMask doesn't list ${name} (chain ${chainId}) after it was added.`);
  }

  private queued<T>(work: () => Promise<T>): Promise<T> {
    const next = this.turn.then(work, work);
    this.turn = next.catch(() => {}).then(() => void (this.changedAt = Date.now()));
    return next;
  }

  // ------------------------------------------------------------ what passes between the page and MetaMask

  /** A message the page sent MetaMask (`out`) or MetaMask sent the page (`in`), as the tap saw it. */
  tapped(doc: string, dir: "out" | "in", data: unknown, ctx: RequestContext & { main: boolean }): void {
    if (!data || typeof data !== "object") return;
    const m = data as { id?: unknown; method?: unknown; params?: unknown; result?: unknown; error?: RpcError };
    const key = `${doc}:${String(m.id)}`;
    if (dir === "out") {
      // metamask_* is the provider talking to its own extension, not the app asking the wallet.
      if (typeof m.method !== "string" || m.id === undefined || m.method.startsWith("metamask_")) return;
      this.asked(key, m.method, m.params, ctx);
      return;
    }
    if (typeof m.method === "string") {
      if (!ctx.main) return;
      if (m.method === "metamask_chainChanged" && isState({ accounts: [], ...(m.params as object) })) this.chain = Number.parseInt((m.params as { chainId: string }).chainId, 16);
      if (m.method === "metamask_accountsChanged" && Array.isArray(m.params)) this.selected(m.params);
      return;
    }
    const asked = this.open.get(key);
    if (asked) return this.answered(asked, m, ctx.main);
    if (ctx.main && isState(m.result)) {
      this.chain = Number.parseInt(m.result.chainId, 16);
      this.selected(m.result.accounts);
    }
  }

  private selected(accounts: unknown[]): void {
    this.connected = accounts.length > 0;
    if (typeof accounts[0] === "string") this.current = accounts[0].toLowerCase() === this.accounts.B.toLowerCase() ? this.accounts.B : this.accounts.A;
  }

  private asked(key: string, method: string, params: unknown, ctx: RequestContext): void {
    const req: WalletRequest = {
      id: newId("req"),
      method,
      params: params ?? [],
      chainId: this.chain,
      from: this.connected ? this.address() : undefined,
      wallet: "metamask",
      kind: kindOf(method),
      at: nowIso(),
      outcome: "pending",
    };
    let finish = () => {};
    const done = new Promise<void>((r) => (finish = r));
    const asked: Asked = { req, ctx, settled: false, done, finish };
    this.open.set(key, asked);
    this.reqs.push(req);
    this.notify(req);
    if (req.kind === "other") return;
    this.asks.set(req.id, asked);
    // MetaMask answers at once what it asks nobody about: a site that is connected already, a request it won't take.
    void within(done, UNASKED_MS).then((answered) => {
      if (answered) return;
      if (req.kind === "sign") return this.pol.autoSign ? this.auto(asked, true) : this.toSign(asked);
      const refuse = this.toRefuse.has(req.kind as "connect" | "switch");
      if (refuse || (req.kind === "connect" ? this.pol.autoConnect : this.pol.autoSwitch)) this.auto(asked, !refuse);
    });
  }

  /** Presses the button without being asked to: the policy's answer, or the refusal a test asked for. */
  private auto(asked: Asked, accept: boolean): void {
    void this.answer(asked, accept, () => {
      if (!accept && asked.req.kind !== "sign" && this.toRefuse.delete(asked.req.kind as "connect" | "switch")) this.log(`metamask: refused the request to ${asked.req.kind === "connect" ? "connect" : "switch network"}, as asked`);
    }).catch((e) => this.log(`metamask: ${asked.req.method}: ${(e as Error).message}`));
  }

  private toSign(asked: Asked): void {
    const sign: PendingSignRequest = { request: asked.req, buttonLabel: asked.ctx.buttonLabel, pageUrl: asked.ctx.pageUrl, clickSeq: asked.ctx.clickSeq, wallet: "metamask" };
    const waiter = this.signWaiters.shift();
    if (waiter) waiter(sign);
    else this.signQueue.push(sign);
  }

  /** MetaMask answered the page. */
  private answered(asked: Asked, m: { result?: unknown; error?: RpcError }, main: boolean): void {
    const { req } = asked;
    for (const [key, a] of this.open) if (a === asked) this.open.delete(key);
    const qi = this.signQueue.findIndex((s) => s.request === req);
    if (qi >= 0) this.signQueue.splice(qi, 1);
    asked.settled = true;
    asked.error = m.error;
    req.outcome = m.error ? (m.error.code === 4001 ? "rejected" : "errored") : "approved";
    req.result = m.error ? undefined : m.result;
    req.error = m.error ? errorLine(m.error) : undefined;
    if (!m.error && main) {
      if (req.method === "eth_requestAccounts" && Array.isArray(m.result)) this.selected(m.result);
      const to = (Array.isArray(req.params) ? (req.params[0] as { chainId?: unknown } | undefined) : undefined)?.chainId;
      if (req.kind === "switch" && typeof to === "string") req.chainId = this.chain = Number.parseInt(to, 16);
    }
    asked.finish();
    this.notify(req);
  }

  /**
   * Presses Confirm or Cancel on what MetaMask asks about this request, and waits for its answer to reach the
   * page. MetaMask shows the requests it has in the order they came, and so are they answered here.
   */
  private answer(asked: Asked, accept: boolean, pressed?: () => void): Promise<void> {
    return this.queued(async () => {
      // Adding a network asks twice: to add it, then to switch to it.
      for (let step = 0; step < (asked.req.kind === "sign" ? 1 : 3) && !asked.settled; step++) {
        const ask = await ui.asked(this.mm, this.extensionId, () => asked.settled, step ? 5_000 : 30_000);
        if (!ask) break;
        if (accept && asked.req.method === "eth_sendTransaction") {
          // Never in the way of the answer: a fee left as MetaMask offered it is what a user gets too.
          const room = await ui.feeHeadroom(this.mm).catch((e) => void this.log(`metamask: the network fee was left as offered: ${(e as Error).message.split("\n")[0]}`));
          if (room) this.log(`metamask: only the gas price of the moment was offered as the fee on chain ${asked.req.chainId}: ${room}`);
        }
        if (!accept) {
          await ask.no.click();
        } else if (!(await ask.yes.click({ timeout: 20_000 }).then(() => true, () => false))) {
          // MetaMask keeps its button shut on what its security check flags and on what the account can't pay for.
          const why = await ui.warning(this.mm);
          await ask.no.click().catch(() => {});
          await within(asked.done, 10_000);
          const cantPay = /not enough|insufficient/i.test(why ?? "");
          this.answered(asked, { error: { code: -32603, message: `${cantPay ? "insufficient funds: " : ""}MetaMask would not confirm the request${why ? `. It says: ${why}` : "."}` } }, false);
          return;
        }
        pressed?.();
        await within(asked.done, 3_000);
      }
      if (!asked.settled && !(await within(asked.done, ANSWER_MS))) throw new Error(`MetaMask gave the page no answer to ${asked.req.method}.`);
    });
  }

  // ------------------------------------------------------------ WalletController

  address(): Hex {
    return this.current;
  }
  chainId(): number {
    return this.chain;
  }
  policy(): WalletPolicy {
    return { ...this.pol };
  }
  requests(): WalletRequest[] {
    return [...this.reqs];
  }
  isConnected(): boolean {
    return this.connected;
  }
  peekSigns(): PendingSignRequest[] {
    return [...this.signQueue];
  }

  nextSign(timeoutMs: number): Promise<PendingSignRequest> {
    const queued = this.signQueue.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const i = this.signWaiters.indexOf(waiter);
        if (i >= 0) this.signWaiters.splice(i, 1);
        reject(new Error(`the dApp sent no signing request within ${Math.round(timeoutMs / 1000)}s`));
      }, timeoutMs);
      const waiter = (p: PendingSignRequest) => {
        clearTimeout(timer);
        resolve(p);
      };
      this.signWaiters.push(waiter);
    });
  }

  private take(requestId: string): Asked {
    const asked = this.asks.get(requestId);
    if (!asked) throw new Error(`wallet request ${requestId} is not pending`);
    const qi = this.signQueue.findIndex((s) => s.request.id === requestId);
    if (qi >= 0) this.signQueue.splice(qi, 1);
    return asked;
  }

  async approve(requestId: string): Promise<unknown> {
    const asked = this.take(requestId);
    await this.answer(asked, true);
    if (asked.error) throw new JsonRpcError(asked.error.code, asked.error.message, asked.error.data);
    return asked.req.result;
  }

  async reject(requestId: string, code = 4001): Promise<void> {
    if (code !== 4001) throw new Error(`Real MetaMask can only refuse a request as a user does, with 4001. Answering with ${code} needs the injected wallet.`);
    await this.answer(this.take(requestId), false);
  }

  refuseNext(what: "connect" | "switch"): void {
    this.toRefuse.add(what);
  }

  refusing(what: "connect" | "switch", keep?: false): boolean {
    return keep === false ? this.toRefuse.delete(what) : this.toRefuse.has(what);
  }

  /** Selects the account in MetaMask. A site that is connected keeps the account it was given until it asks again. */
  async switchAccount(to: "A" | "B"): Promise<void> {
    if (this.current === this.accounts[to]) return;
    await this.queued(async () => {
      if (!(await ui.selectAccount(this.mm, this.accounts[to]))) await ui.importKey(this.mm, this.keys[to]);
      await this.mm.goto(ui.promptUrl(this.extensionId));
    });
    if (!this.connected) this.current = this.accounts[to];
    this.log(`metamask: selected account ${to} (${this.accounts[to]})`);
  }

  /** Selects the network in MetaMask. A site that is connected stays on its own network until it asks to switch. */
  async switchChain(chainId: number): Promise<void> {
    await this.queued(async () => {
      await this.network(chainId);
      await this.mm.goto(ui.promptUrl(this.extensionId));
    });
    if (!this.connected) this.chain = chainId;
    this.log(`metamask: selected chain ${chainId}`);
  }

  onRequest(cb: (req: WalletRequest) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /**
   * The page that asked loaded a new document or closed. Its open requests have nobody left to answer, and
   * the ones MetaMask still shows would stand in the way of the next, so they are cancelled.
   */
  pageGone(page: object): void {
    for (const asked of [...this.open.values()]) {
      if (asked.ctx.page !== page) continue;
      if (asked.req.kind === "other") {
        this.left(asked);
        continue;
      }
      this.log(`metamask: the page left while ${asked.req.method} was open; cancelled it`);
      void this.queued(async () => {
        const ask = asked.settled ? undefined : await ui.asked(this.mm, this.extensionId, () => asked.settled, 3_000);
        await ask?.no.click().catch(() => {});
        this.left(asked);
      }).catch(() => {});
    }
  }

  private left(asked: Asked): void {
    if (!asked.settled) this.answered(asked, { error: { code: 4001, message: "The page that asked was reloaded or left." } }, false);
  }

  /** The session is closing: nothing more will be answered. */
  async closeAll(): Promise<void> {
    for (const asked of [...this.open.values()]) if (asked.req.kind !== "other") this.answered(asked, { error: { code: 4001, message: "User rejected the request." } }, false);
  }

  private notify(req: WalletRequest): void {
    for (const cb of this.listeners) {
      try {
        cb(req);
      } catch {
        /* a listener must not break the wallet */
      }
    }
  }
}
