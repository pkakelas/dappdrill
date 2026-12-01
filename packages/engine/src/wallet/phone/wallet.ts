/**
 * A wallet on a phone as the session's wallet. The page never talks to it: the app shows a QR code, the scan step
 * opens what it says on the phone (scan), and the wallet asks its user on its own screen. A sign-in is answered
 * as a connection, at once, as the policy says or a refusal a test asked for; anything else waits for approve()
 * or reject(), as an extension's signing requests do.
 *
 * The phone is one of DAPPDRILL_PHONES, the test's own until the session ends. Its wallet is the one `pnpm phone
 * prepare` set up, carried on from session to session and never put back to an earlier state: Xaman counts its
 * calls to its server, and the server takes no number twice, so a wallet loaded from a snapshot asks nothing more.
 * A session brings the wallet to the front, unlocked, with its account, and closes it at the end. What an app's
 * setup leaves of a sign-in is in the page's storage, not on the phone. What was done on the phone is written as
 * phone/<session>.json beside the run's artifacts.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { newId, nowIso, WALLET_NAME, type PhoneWalletId, type WalletRequest } from "@dappdrill/core";
import type { Hex, WalletPolicy } from "../../types.js";
import type { Phone } from "../../phone/adb.js";
import { giveBack, takePhone } from "../../phone/pool.js";
import { DEFAULT_POLICY, type PendingSignRequest, type SessionWallet } from "../session-wallet.js";
import type { WalletStart } from "../wallets.js";
import { xrplAccount } from "../xaman/account.js";
import type { PhoneAsk, PhoneDriver, PhoneScreens } from "./driver.js";

/** How long the wallet gets to ask after a scan. Xaman fetches what it signs from its own server first. */
const ASK_MS = 30_000;

/** A request on the phone's screen that a test answers with approve() or reject(). */
interface Open {
  req: WalletRequest;
  ask: PhoneAsk;
}

export class PhoneWallet implements SessionWallet {
  readonly id: PhoneWalletId;
  readonly profile: PhoneWalletId;
  readonly accounts: { A: string; B: string };
  readonly extension = undefined;

  private readonly name: string;
  private readonly secrets: { A: string; B: string };
  private current: string;
  private readonly chain: number;
  private connected: boolean;
  private readonly pol: WalletPolicy;
  private readonly reqs: WalletRequest[] = [];
  private readonly open = new Map<string, Open>();
  private readonly signQueue: PendingSignRequest[] = [];
  private readonly signWaiters: ((p: PendingSignRequest) => void)[] = [];
  private readonly listeners = new Set<(req: WalletRequest) => void>();
  private readonly toRefuse = new Set<"connect" | "switch">();
  /** The phone's screen is one: what is done on it is done one thing after another. */
  private turn: Promise<unknown> = Promise.resolve();
  private phone?: Phone;
  private screens?: PhoneScreens;
  private readonly said: { at: string; message: string }[] = [];
  private readonly log: (m: string) => void;

  constructor(
    private readonly driver: PhoneDriver,
    private readonly start: WalletStart,
  ) {
    this.id = this.profile = driver.id;
    this.name = WALLET_NAME[driver.id];
    if (start.twoWallets) throw new Error(`Two wallets at once needs the DappDrill wallet: ${this.name} is on a phone.`);
    this.chain = start.startChainId;
    this.pol = { ...DEFAULT_POLICY, ...start.policy };
    this.connected = start.connected ?? false;
    const log = start.log ?? (() => {});
    this.log = (m) => {
      this.said.push({ at: nowIso(), message: m });
      log(`${driver.id}: ${m}`);
    };
    const keys = { A: (start.accounts?.A ?? generatePrivateKey()) as Hex, B: (start.accounts?.B ?? generatePrivateKey()) as Hex };
    const account = (key: Hex) => (driver.family === "xrpl" ? xrplAccount(key) : { address: privateKeyToAccount(key).address as string, secret: key as string });
    const A = account(keys.A);
    const B = account(keys.B);
    this.accounts = { A: A.address, B: B.address };
    this.secrets = { A: A.secret, B: B.secret };
    this.current = this.accounts.A;
  }

  // ------------------------------------------------------------ the phone

  async attach(): Promise<void> {
    const t0 = Date.now();
    const phone = await takePhone();
    this.phone = phone;
    this.log(`on the phone at ${phone.address}`);
    await phone.ready();
    if (!(await phone.shell(`pm path ${this.driver.build.package}`)).trim()) throw new Error(`The phone at ${phone.address} has no ${this.name} on it yet: run \`pnpm phone prepare ${this.id}\` with it.`);
    this.screens = this.driver.open(phone, this.log);
    await this.screens.unlock();
    await this.screens.useAccount({ address: this.accounts.A, secret: this.secrets.A });
    this.log(`ready in ${Date.now() - t0}ms`);
  }

  owns(): boolean {
    return false;
  }

  /** Nothing to keep: the wallet carries on as it is into the next session, and the sign-in is in the page's storage. */
  async keep(): Promise<void> {
    await this.turn;
  }

  async dispose(): Promise<void> {
    const phone = this.phone;
    if (!phone) return;
    this.phone = this.screens = undefined;
    // Closed, so the next session opens it on its home and not on whatever this test left on its screen.
    await this.turn;
    await phone.shell(`am force-stop ${this.driver.build.package}`).catch(() => {});
    if (this.start.artifactsDir && this.start.sessionId) {
      const dir = path.join(this.start.artifactsDir, "phone");
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, `${this.start.sessionId}.json`), JSON.stringify({ wallet: this.id, phone: phone.address, said: this.said }, null, 2)).catch(() => {});
    }
    giveBack(phone);
  }

  private queued<T>(work: () => Promise<T>): Promise<T> {
    const next = this.turn.then(work, work);
    this.turn = next.catch(() => {});
    return next;
  }

  private ready(): PhoneScreens {
    if (!this.screens) throw new Error(`${this.name} isn't on a phone in this session.`);
    return this.screens;
  }

  // ------------------------------------------------------------ what the phone asks

  /**
   * Opens what a QR code on the page says, as a user scanning it would, and waits for the wallet to ask. A sign-in
   * is answered before this returns; a request to sign is left for the test's wallet step.
   */
  async scan(uri: string): Promise<void> {
    const screens = this.ready();
    const ask = await this.queued(async () => {
      this.log(`scanned ${uri.slice(0, 80)}`);
      await screens.open(uri);
      return screens.asked(ASK_MS, () => false);
    });
    if (!ask) {
      this.log(`asked nothing in ${ASK_MS / 1000}s`);
      return;
    }
    this.log(`asks: ${ask.screen}`);
    const req: WalletRequest = {
      id: newId("req"),
      method: ask.method,
      params: ask.params,
      chainId: this.chain,
      from: this.current,
      wallet: this.id,
      kind: ask.kind,
      at: nowIso(),
      outcome: "pending",
    };
    this.reqs.push(req);
    this.notify(req);
    const open: Open = { req, ask };
    if (ask.kind === "connect") {
      const refuse = this.toRefuse.delete("connect");
      if (refuse || this.pol.autoConnect) {
        await this.answer(open, !refuse);
        if (refuse) this.log("refused to connect, as asked");
        return;
      }
    } else if (this.pol.autoSign) {
      await this.answer(open, true);
      return;
    }
    this.open.set(req.id, open);
    const sign: PendingSignRequest = { request: req, pageUrl: "", clickSeq: 0, wallet: this.id };
    const waiter = this.signWaiters.shift();
    if (waiter) waiter(sign);
    else this.signQueue.push(sign);
  }

  private answer(open: Open, accept: boolean): Promise<void> {
    const { req, ask } = open;
    return this.queued(async () => {
      this.open.delete(req.id);
      if (!accept) {
        await ask.no();
        req.outcome = "rejected";
        req.error = "4001 User rejected the request.";
      } else {
        const yes = await ask.yes();
        if (yes.pressed) {
          req.outcome = "approved";
          if (req.kind === "connect") this.connected = true;
        } else {
          req.outcome = "errored";
          req.error = `${this.name} would not confirm the request${yes.why ? `. It says: ${yes.why}` : "."}`;
        }
      }
      this.notify(req);
    });
  }

  // ------------------------------------------------------------ WalletController

  address(): string {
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

  private take(requestId: string): Open {
    const open = this.open.get(requestId);
    if (!open) throw new Error(`wallet request ${requestId} is not pending`);
    const qi = this.signQueue.findIndex((s) => s.request.id === requestId);
    if (qi >= 0) this.signQueue.splice(qi, 1);
    return open;
  }

  async approve(requestId: string): Promise<unknown> {
    const open = this.take(requestId);
    await this.answer(open, true);
    if (open.req.outcome !== "approved") throw new Error(open.req.error);
    return open.req.result;
  }

  async reject(requestId: string, code = 4001): Promise<void> {
    if (code !== 4001) throw new Error(`${this.name} can only refuse a request as a user does. Answering with ${code} needs the DappDrill wallet.`);
    await this.answer(this.take(requestId), false);
  }

  refuseNext(what: "connect" | "switch"): void {
    if (what === "switch") throw new Error(`${this.name} is asked to switch network by no app: there is nothing to refuse.`);
    this.toRefuse.add(what);
  }

  refusing(what: "connect" | "switch", keep?: false): boolean {
    return keep === false ? this.toRefuse.delete(what) : this.toRefuse.has(what);
  }

  async switchAccount(to: "A" | "B"): Promise<void> {
    if (this.current === this.accounts[to]) return;
    const screens = this.ready();
    await this.queued(() => screens.useAccount({ address: this.accounts[to], secret: this.secrets[to] }));
    this.current = this.accounts[to];
    this.log(`selected account ${to} (${this.accounts[to]})`);
  }

  async switchChain(chainId: number): Promise<void> {
    throw new Error(`Choosing a network in ${this.name} isn't done yet (chain ${chainId}).`);
  }

  async settled(): Promise<void> {
    await this.turn;
  }

  onRequest(cb: (req: WalletRequest) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /** What the phone asks doesn't belong to a page. */
  pageGone(): void {}

  /** The session is closing: what is still on the phone's screen is declined, so the next test finds it clear. */
  async closeAll(): Promise<void> {
    for (const open of [...this.open.values()]) await this.answer(open, false).catch(() => {});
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
