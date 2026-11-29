/**
 * A real wallet extension as the session's wallet. The DappDrill wallet is our reading of a wallet; this is
 * the thing itself, driven through its own screens by a driver (driver.ts), one folder per wallet.
 *
 * The extension answers the page on its own. We only see what passes between them (tap.ts) and press its
 * buttons: a connection or a network switch as soon as it asks, when the policy says so, and a signing
 * request when approve() or reject() is called. What can't be done by pressing a button is refused here,
 * with the reason, for every wallet alike.
 */
import type { BrowserContext, Page } from "playwright";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { chainInfo, newId, nowIso, WALLET_NAME, type WalletProfileId, type WalletRequest } from "@dappdrill/core";
import type { ChainController, Hex, WalletPolicy } from "../../types.js";
import { JsonRpcError } from "../../chain/rpc.js";
import type { WithExtension } from "../../browser/launch.js";
import { DEFAULT_POLICY, errorLine, kindOf, type PageSide, type PendingSignRequest, type RequestContext, type SessionWallet } from "../session-wallet.js";
import { unpacked } from "./build.js";
import type { WalletDriver, WalletScreens } from "./driver.js";
import { keptProfile, makeProfile, profileKept, putAway, written } from "./profile.js";
import { TAP_BINDING, tapInitScript, type Tapped } from "./tap.js";

export interface ExtensionStart {
  chains: ChainController;
  /** Hex private keys. Generated when missing. */
  accounts?: { A: string; B: string };
  startChainId: number;
  /** The site was connected in the session this one carries on from. */
  connected?: boolean;
  policy?: Partial<WalletPolicy>;
  twoWallets?: boolean;
  /** The storage state this session carries on from: the wallet's profile was kept beside it. */
  storageState?: string;
  log?: (message: string) => void;
}

type RpcError = { code: number; message: string; data?: unknown };

/** A request the page made and the wallet hasn't answered yet, or one it asked the user about. */
interface Asked {
  req: WalletRequest;
  ctx: RequestContext;
  settled: boolean;
  error?: RpcError;
  done: Promise<void>;
  finish: () => void;
}

/** How long the wallet gets to answer a request it doesn't ask the user about, before the request counts as waiting for one. */
const UNASKED_MS = 300;
const ANSWER_MS = 60_000;

const within = (p: Promise<void>, ms: number) => Promise.race([p.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), ms))]);

// https: a wallet may show itself to no plain-http page but localhost's, as Coinbase Wallet and Trust Wallet do.
const WARM_URL = "https://wallet.dappdrill.test/";
/** Pages of ours a driver asks the wallet from (the one above, the one Trust Wallet's network is chosen from): what they ask is no part of the test. */
const OURS = /^https:\/\/[a-z-]+\.dappdrill\.test\//;
const WARM_PAGE = `<title>Wallet</title><body><script>(async () => {
  for (;;) {
    try { if (window.ethereum) { document.body.textContent = "answered " + (await window.ethereum.request({ method: "eth_chainId" })); return; } } catch (e) {}
    await new Promise((r) => setTimeout(r, 50));
  }
})()</script>`;

export class ExtensionWallet implements SessionWallet {
  readonly id: WalletProfileId;
  readonly profile: WalletProfileId;
  readonly accounts: { A: Hex; B: Hex };
  extension?: WithExtension;

  private readonly name: string;
  private readonly keys: { A: Hex; B: Hex };
  private current: Hex;
  private chain: number;
  private connected = false;
  private readonly pol: WalletPolicy;
  private readonly reqs: WalletRequest[] = [];
  /** Requests the wallet hasn't answered, by document and the tap's id. */
  private readonly open = new Map<string, Asked>();
  /** Requests a user would be asked about, by our id. */
  private readonly asks = new Map<string, Asked>();
  private readonly signQueue: PendingSignRequest[] = [];
  private readonly signWaiters: ((p: PendingSignRequest) => void)[] = [];
  private readonly listeners = new Set<(req: WalletRequest) => void>();
  private readonly toRefuse = new Set<"connect" | "switch">();
  /** The wallet's screen is one: what is done on it is done one thing after another. */
  private turn: Promise<unknown> = Promise.resolve();
  /** When the latest request is known to be asked about, or answered: the policy's answer is on the screen's turn by then. */
  private decided: Promise<unknown> = Promise.resolve();
  private screens!: WalletScreens;
  /** The pages there were before the wallet was ready: none of them is the app's. */
  private readonly before = new Set<Page>();
  private keepAt?: string;
  /** When something was last done on the wallet's screen: an answer, an account, a network. */
  private changedAt = 0;
  private readonly chains: ChainController;
  private readonly log: (m: string) => void;

  constructor(
    private readonly driver: WalletDriver,
    start: ExtensionStart,
  ) {
    this.id = this.profile = driver.id;
    this.name = WALLET_NAME[driver.id];
    if (start.twoWallets) throw new Error(`Two wallets at once needs the DappDrill wallet: the browser has ${this.name} alone.`);
    if (start.policy?.unknownChainOnce) throw new Error(`${this.name} knows the chains it knows: answering a network switch with “unknown chain” needs the DappDrill wallet.`);
    this.chains = start.chains;
    this.chain = start.startChainId;
    this.pol = { ...DEFAULT_POLICY, ...start.policy };
    const log = start.log ?? (() => {});
    this.log = (m) => log(`${driver.id}: ${m}`);
    this.keys = { A: (start.accounts?.A ?? generatePrivateKey()) as Hex, B: (start.accounts?.B ?? generatePrivateKey()) as Hex };
    this.accounts = { A: privateKeyToAccount(this.keys.A).address, B: privateKeyToAccount(this.keys.B).address };
    this.current = this.accounts.A;
  }

  /** The wallet with its build unpacked and its profile made: a copy of the one kept beside the storage state, or an empty one. */
  static async make(driver: WalletDriver, start: ExtensionStart): Promise<ExtensionWallet> {
    const wallet = new ExtensionWallet(driver, start);
    const kept = start.storageState && keptProfile(start.storageState, driver.id);
    // The connection to the site is in the wallet's profile. Storage saved without one (by a run with another wallet) has none.
    const from = kept && (await profileKept(kept)) ? kept : undefined;
    const path = await unpacked(driver.id, driver.build);
    const { dir, carried } = await makeProfile(driver.id, from);
    wallet.connected = carried && (start.connected ?? false);
    wallet.extension = { path, profileDir: dir, carried };
    return wallet;
  }

  // ------------------------------------------------------------ the browser's side

  async attach(context: BrowserContext, side: PageSide): Promise<void> {
    const t0 = Date.now();
    const track = (page: Page) => void this.before.add(page);
    for (const page of context.pages()) track(page);
    context.on("page", track);
    const worker = context.serviceWorkers().find((w) => w.url().startsWith("chrome-extension://")) ?? (await context.waitForEvent("serviceworker", { timeout: 30_000 }));
    this.screens = await this.driver.open(context, new URL(worker.url()).host, this.log);
    if (this.extension?.carried) {
      await this.screens.unlock();
    } else {
      await this.screens.setUp(this.keys.A);
      await this.network(this.chain);
      this.changedAt = Date.now();
    }
    if (!(await this.answering(context))) this.log("no answer to a page in 30s; going on");
    context.off("page", track);
    this.log(`${this.extension?.carried ? "unlocked" : "set up"} in ${Date.now() - t0}ms`);

    await context.exposeBinding(TAP_BINDING, (source, told: Tapped) => {
      if (OURS.test(source.page.url())) return;
      side.touch();
      const main = source.frame === source.page.mainFrame();
      if (told.type === "click") side.clicked(told.label);
      else if (told.type === "document") {
        if (main) this.pageGone(source.page);
      } else if (told.type === "ask") this.asked(`${told.doc}:${told.id}`, told.method, told.params, side.context(source.page));
      else if (told.type === "answer") {
        const asked = this.open.get(`${told.doc}:${told.id}`);
        if (asked) this.answered(asked, told, main);
      } else if (main) {
        if (told.chainId) this.chain = Number.parseInt(told.chainId, 16);
        if (told.accounts) this.selected(told.accounts);
      }
    });
    await context.addInitScript({ content: tapInitScript() });
  }

  /**
   * Waits until the wallet answers a page. For a few seconds after an unlock a wallet may answer nothing, and
   * an app that asked for its accounts in that time would look as if no wallet were connected. A page of ours asks instead.
   */
  private async answering(context: BrowserContext, timeoutMs = 30_000): Promise<boolean> {
    await context.route(WARM_URL, (route) => route.fulfill({ contentType: "text/html", body: WARM_PAGE }));
    const page = await context.newPage();
    try {
      await page.goto(WARM_URL, { waitUntil: "domcontentloaded" });
      return await page.getByText(/^answered 0x/).waitFor({ timeout: timeoutMs }).then(() => true, () => false);
    } finally {
      await page.close().catch(() => {});
      await context.unroute(WARM_URL).catch(() => {});
    }
  }

  owns(page: Page): boolean {
    return this.before.has(page) || !/^https?:/.test(page.url());
  }

  async keep(storageState: string): Promise<void> {
    this.keepAt = keptProfile(storageState, this.driver.id);
    await this.turn;
    if (this.extension && this.changedAt && !(await written(this.extension.profileDir, this.changedAt))) {
      this.log("its storage was still being written 20s after the last change; the profile is kept as it is");
    }
  }

  async dispose(): Promise<void> {
    const dir = this.extension?.profileDir;
    if (!dir) return;
    this.extension = undefined;
    await putAway(dir, this.keepAt);
  }

  /** Selects the network in the wallet, adding it with the run's RPC when the wallet doesn't have it. */
  private network(chainId: number): Promise<void> {
    const name = this.chains.configs().find((c) => c.id === chainId)?.name ?? chainInfo(chainId)?.name ?? `Chain ${chainId}`;
    const rpcUrl = this.chains.has(chainId) ? this.chains.rpcUrl(chainId) : undefined;
    return this.screens.useNetwork({ id: chainId, name, rpcUrl, symbol: chainInfo(chainId)?.nativeSymbol ?? "ETH" });
  }

  private queued<T>(work: () => Promise<T>): Promise<T> {
    const next = this.turn.then(work, work);
    this.turn = next.catch(() => {}).then(() => void (this.changedAt = Date.now()));
    return next;
  }

  // ------------------------------------------------------------ what passes between the page and the wallet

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
      wallet: this.driver.id,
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
    // A wallet answers at once what it asks nobody about: a site that is connected already, a request it won't take.
    this.decided = within(done, UNASKED_MS).then((answered) => {
      if (answered) return;
      if (req.kind === "sign") return this.pol.autoSign ? this.auto(asked, true) : this.toSign(asked);
      const refuse = this.toRefuse.has(req.kind as "connect" | "switch");
      if (refuse || (req.kind === "connect" ? this.pol.autoConnect : this.pol.autoSwitch)) this.auto(asked, !refuse);
    });
  }

  /** Presses the button without being asked to: the policy's answer, or the refusal a test asked for. */
  private auto(asked: Asked, accept: boolean): void {
    void this.answer(asked, accept, () => {
      if (!accept && asked.req.kind !== "sign" && this.toRefuse.delete(asked.req.kind as "connect" | "switch")) this.log(`refused the request to ${asked.req.kind === "connect" ? "connect" : "switch network"}, as asked`);
    }).catch((e) => this.log(`${asked.req.method}: ${(e as Error).message}`));
  }

  private toSign(asked: Asked): void {
    const sign: PendingSignRequest = { request: asked.req, buttonLabel: asked.ctx.buttonLabel, pageUrl: asked.ctx.pageUrl, clickSeq: asked.ctx.clickSeq, wallet: this.driver.id };
    const waiter = this.signWaiters.shift();
    if (waiter) waiter(sign);
    else this.signQueue.push(sign);
  }

  /** The wallet answered the page. */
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
   * Agrees or refuses on what the wallet asks about this request, and waits for its answer to reach the page.
   * A wallet shows the requests it has in the order they came, and so are they answered here.
   */
  private answer(asked: Asked, accept: boolean, pressed?: () => void): Promise<void> {
    return this.queued(async () => {
      // Adding a network can ask twice: to add it, then to switch to it.
      for (let step = 0; step < (asked.req.kind === "sign" ? 1 : 3) && !asked.settled; step++) {
        const ask = await this.screens.asked(asked.req, () => asked.settled, step ? 5_000 : 30_000);
        if (!ask) break;
        if (!accept) {
          await ask.no();
        } else {
          const yes = await ask.yes();
          if (!yes.pressed) {
            await within(asked.done, 10_000);
            const cantPay = /not enough|insufficient/i.test(yes.why ?? "");
            this.answered(asked, { error: { code: -32603, message: `${cantPay ? "insufficient funds: " : ""}${this.name} would not confirm the request${yes.why ? `. It says: ${yes.why}` : "."}` } }, false);
            return;
          }
        }
        pressed?.();
        await within(asked.done, 3_000);
      }
      if (!asked.settled && !(await within(asked.done, ANSWER_MS))) throw new Error(`${this.name} gave the page no answer to ${asked.req.method}.`);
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
    if (code !== 4001) throw new Error(`${this.name} can only refuse a request as a user does, with 4001. Answering with ${code} needs the DappDrill wallet.`);
    await this.answer(this.take(requestId), false);
  }

  refuseNext(what: "connect" | "switch"): void {
    this.toRefuse.add(what);
  }

  refusing(what: "connect" | "switch", keep?: false): boolean {
    return keep === false ? this.toRefuse.delete(what) : this.toRefuse.has(what);
  }

  /** Selects the account in the wallet. A site that is connected keeps the account it was given until it asks again. */
  async switchAccount(to: "A" | "B"): Promise<void> {
    if (this.current === this.accounts[to]) return;
    await this.queued(() => this.screens.useAccount(this.accounts[to], this.keys[to]));
    if (!this.connected) this.current = this.accounts[to];
    this.log(`selected account ${to} (${this.accounts[to]})`);
  }

  /** Selects the network in the wallet. A site that is connected stays on its own network until it asks to switch. */
  async switchChain(chainId: number): Promise<void> {
    await this.queued(() => this.network(chainId));
    if (!this.connected) this.chain = chainId;
    this.log(`selected chain ${chainId}`);
  }

  async settled(): Promise<void> {
    await this.decided;
    await this.turn;
  }

  onRequest(cb: (req: WalletRequest) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /**
   * The page that asked loaded a new document or closed. Its open requests have nobody left to answer, and
   * the ones the wallet still shows would stand in the way of the next, so they are cancelled.
   */
  pageGone(page: object): void {
    for (const asked of [...this.open.values()]) {
      if (asked.ctx.page !== page) continue;
      if (asked.req.kind === "other") {
        this.left(asked);
        continue;
      }
      this.log(`the page left while ${asked.req.method} was open; cancelled it`);
      void this.queued(async () => {
        const ask = asked.settled ? undefined : await this.screens.asked(asked.req, () => asked.settled, 3_000);
        await ask?.no().catch(() => {});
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
