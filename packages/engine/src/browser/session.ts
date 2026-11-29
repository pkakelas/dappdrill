/**
 * A Playwright session with the wallet injected and every artifact (video,
 * trace, screenshots, live frames, console, RPC log) collected under artifactsDir.
 */
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { BrowserContext, Page } from "playwright";
import { newId, nowIso, type ConsoleEntry, type DrillEventSink, type DrillTarget, type RpcLogEntry, type WalletProfileId } from "@dappdrill/core";
import type { ChainController, DrillSession, WalletPolicy } from "../types.js";
import { Wallet, type SessionWallet } from "../wallet/controller.js";
import { metamaskExtension } from "../wallet/metamask/extension.js";
import { TAP_BINDING, tapInitScript, type Tapped } from "../wallet/metamask/tap.js";
import { REAL_METAMASK, RealMetaMask, realMetaMask } from "../wallet/metamask/wallet.js";
import { saveTrace, traceEvents, traceWanted, type WalletEvent } from "../wallet/trace.js";
import { BINDING_NAME, walletInitScript, type BridgeRequest, type InjectConfig } from "../wallet/inject.js";
import { toHex } from "../chain/rpc.js";
import { installAccessHeaders, USER_AGENT } from "./access.js";
import { launchContext, type LaunchedContext } from "./launch.js";
import { recordRpc } from "./rpc-log.js";
import { Said } from "./said.js";
import { installResponses, installStorage } from "./setup.js";
import { Traffic } from "./traffic.js";

export interface SessionOptions {
  artifactsDir: string;
  sink: DrillEventSink;
  headless?: boolean;
  /** Record a video (default true). */
  video?: boolean;
  /** Record a Playwright trace (default true). */
  trace?: boolean;
  /** Wallet the page sees as window.ethereum. Defaults to the target's first wallet. */
  wallet?: WalletProfileId;
  /** Also announce a second wallet through EIP-6963 (the "two wallets installed" case). */
  twoWallets?: boolean;
  /** Chain the wallet starts on. Defaults to the first configured chain. */
  startChainId?: number;
  policy?: Partial<WalletPolicy>;
  /** Used in artifact file names. Generated when missing. */
  runId?: string;
  /** What an earlier session saved with saveState, e.g. after the app's setup: browser storage, and whether the wallet was connected. */
  storageState?: string;
  /** Live-view frame interval (default 1500ms); 0 disables. */
  frameIntervalMs?: number;
  log?: (message: string) => void;
}

const VIEWPORT = { width: 1280, height: 800 };
const FRAMES_KEPT = 6;
const BUSY_WINDOW_MS = 6_000;

export interface EngineSession extends DrillSession {
  readonly wallet: SessionWallet;
  readonly id: string;
  /** Count of pointerdown events seen in the page; ties sign requests to clicks. */
  clickSeq(): number;
  /** Mark the session busy so live frames keep flowing (replay calls it per step). */
  touch(): void;
  /** The page's non-RPC requests per host, for explaining a scan that found nothing. */
  readonly traffic: Traffic;
  /** Every line of text the page showed, and when. */
  readonly said: Said;
}

const WalletState = z.object({ connected: z.boolean(), chainId: z.number().int() });
const walletFile = (storageState: string) => `${storageState}.wallet.json`;
/** With the real MetaMask extension, the browser profile it lives in: its accounts, networks and the sites it is connected to. */
const metamaskProfile = (storageState: string) => `${storageState}.metamask`;

/** Saves what a later session needs to carry on from here: browser storage, and the wallet's connection to the site. */
export async function saveState(session: EngineSession, file: string): Promise<void> {
  await session.context.storageState({ path: file, indexedDB: true });
  await writeFile(walletFile(file), JSON.stringify({ connected: session.wallet.isConnected(), chainId: session.wallet.chainId() } satisfies z.infer<typeof WalletState>));
  if (session.wallet instanceof RealMetaMask) await session.wallet.keep(metamaskProfile(file));
}

export async function createSession(target: DrillTarget, chains: ChainController, opts: SessionOptions): Promise<EngineSession> {
  const id = opts.runId ?? newId("ses");
  const log = opts.log ?? (() => {});
  const dirs = {
    videos: path.join(opts.artifactsDir, "videos"),
    traces: path.join(opts.artifactsDir, "traces"),
    screenshots: path.join(opts.artifactsDir, "screenshots"),
    frames: path.join(opts.artifactsDir, "frames"),
  };
  await Promise.all(Object.values(dirs).map((d) => mkdir(d, { recursive: true })));

  const profile = opts.wallet ?? target.wallets[0] ?? "metamask";
  const configs = chains.configs();
  if (configs.length === 0) throw new Error("createSession needs at least one chain");
  // A wallet remembers the sites it is connected to and the network it was on, so a session that
  // carries on from saved storage does too. Without it the app finds its own sign-in but no wallet.
  const before = opts.storageState ? await readFile(walletFile(opts.storageState), "utf8").then((s) => WalletState.parse(JSON.parse(s)), () => undefined) : undefined;
  const startChainId = opts.startChainId ?? (before && chains.has(before.chainId) ? before.chainId : configs[0]!.id);

  const contextOptions = {
    viewport: VIEWPORT,
    userAgent: USER_AGENT,
    locale: "en-US",
    recordVideo: opts.video === false ? undefined : { dir: dirs.videos, size: VIEWPORT },
    ignoreHTTPSErrors: true,
    storageState: opts.storageState,
  };
  const walletOptions = { chains, accounts: target.accounts, startChainId, policy: opts.policy, log };

  let wallet: Wallet | RealMetaMask;
  let launched: LaunchedContext;
  if (realMetaMask()) {
    if (opts.twoWallets) throw new Error("Two wallets at once needs the injected wallet: with DAPPDRILL_WALLET=metamask-extension the browser has MetaMask alone.");
    // MetaMask's connection to the site is in its profile. Storage saved without one (by a run with the injected wallet) has none.
    const from = opts.storageState && (await stat(metamaskProfile(opts.storageState)).then((s) => s.isDirectory(), () => false)) ? metamaskProfile(opts.storageState) : undefined;
    const real = new RealMetaMask({ ...walletOptions, connected: from ? before?.connected : false, from });
    wallet = real;
    const extension = { path: await metamaskExtension(), profileDir: await real.profileDir(), carried: !!from };
    launched = await launchContext(opts.headless ?? true, contextOptions, extension).catch(async (err) => {
      await real.dispose();
      throw err;
    });
  } else {
    wallet = new Wallet({ ...walletOptions, profile, connected: before?.connected });
    launched = await launchContext(opts.headless ?? true, contextOptions);
  }
  const { context } = launched;
  const close = async () => {
    await launched.close();
    if (wallet instanceof RealMetaMask) await wallet.dispose();
  };
  try {
    // No screenshots in the trace: the video has the pictures, and with them a trace held thousands of frames (over 200 MB, seconds to save).
    if (opts.trace !== false) await context.tracing.start({ screenshots: opts.video === false, snapshots: true });

    const session = new Session(id, target, chains, wallet, close, context, opts, dirs, log);
    await session.init(profile, opts.twoWallets ? otherWallet(profile) : undefined, startChainId);
    return session;
  } catch (err) {
    await close();
    throw err;
  }
}

class Session implements EngineSession {
  readonly console: ConsoleEntry[] = [];
  readonly rpc: RpcLogEntry[] = [];
  readonly traffic = new Traffic();
  readonly said = new Said();
  readonly artifactsDir: string;
  readonly emit: DrillEventSink;
  page!: Page;

  private clicks = 0;
  private lastClicked?: string;
  private lastActivity = Date.now();
  private frameTimer?: NodeJS.Timeout;
  private framing = false;
  private frameFiles: string[] = [];
  private closed = false;
  /** What the wallet's provider told the page, when a trace is kept (wallet/trace.ts). */
  private walletEvents?: WalletEvent[];
  /** With the real MetaMask, every page there was: its own tabs and the empty one the browser starts with are filmed too. */
  private readonly pages: Page[] = [];
  /** How many of them were there before MetaMask was ready: none of those is the app's. */
  private gettingReady = 0;

  constructor(
    readonly id: string,
    readonly target: DrillTarget,
    readonly chains: ChainController,
    readonly wallet: Wallet | RealMetaMask,
    private readonly closeBrowser: () => Promise<void>,
    readonly context: BrowserContext,
    private readonly opts: SessionOptions,
    private readonly dirs: { videos: string; traces: string; screenshots: string; frames: string },
    private readonly log: (m: string) => void,
  ) {
    this.artifactsDir = opts.artifactsDir;
    this.emit = opts.sink;
  }

  async init(profile: WalletProfileId, second: WalletProfileId | undefined, startChainId: number): Promise<void> {
    const { context, wallet } = this;
    wallet.onRequest((request) => {
      this.touch();
      void this.emit({ type: "wallet-request", request });
    });
    if (wallet instanceof RealMetaMask) await this.useMetaMask(wallet);
    else await this.injectWallet(wallet, profile, second, startChainId);
    if (traceWanted()) this.walletEvents = await traceEvents(context);
    for (const content of this.target.initScripts ?? []) await context.addInitScript({ content });
    await installStorage(context, this.target.url, this.target.storage ?? {});
    recordRpc(context, this.chains, (e) => {
      this.rpc.push(e);
      this.touch();
    });
    // Routes registered later run first: fixed responses, then access headers.
    await installAccessHeaders(context, this.target.url, this.target.headers ?? {}, this.target.headersTo);
    await installResponses(context, this.target.responses ?? []);
    this.traffic.install(context);
    await this.said.install(context);

    context.on("page", (p) => this.watchPage(p));
    this.page = await context.newPage();

    const interval = this.opts.frameIntervalMs ?? 1500;
    if (interval > 0) this.frameTimer = setInterval(() => void this.captureFrame(), interval);
  }

  /** Our wallet: the provider goes into every page, and what it is asked comes to node over a binding. */
  private async injectWallet(wallet: Wallet, profile: WalletProfileId, second: WalletProfileId | undefined, startChainId: number): Promise<void> {
    const { context } = this;
    wallet.setRpcHints(() => this.traffic.origins(this.target.url));
    wallet.setEmitter(async (event, args) => {
      await Promise.all(
        context.pages().map((p) =>
          p.evaluate(([e, a]) => (window as any).__dappdrill?.emit(e, a), [event, args] as const).catch(() => {}),
        ),
      );
    });

    // Binding first, then the init script that uses it.
    await context.exposeBinding(BINDING_NAME, async (source, req: BridgeRequest) => {
      this.touch();
      if (req.method === "__click") {
        this.clicks++;
        const label = Array.isArray(req.params) ? req.params[0] : undefined;
        this.lastClicked = typeof label === "string" && label ? label : undefined;
        return { result: null };
      }
      // The wallet script asks for its state first thing in every new document: in the main frame, the
      // page that asked for anything before has been reloaded or left.
      if (req.method === "__state" && source.frame === source.page.mainFrame()) wallet.pageGone(source.page);
      return wallet.handle(req, { pageUrl: source.page.url(), buttonLabel: this.lastClicked, clickSeq: this.clicks, page: source.page });
    });
    // With two wallets installed the later one (the second) takes over window.ethereum, like real extensions do;
    // the dApp must use the EIP-6963 provider the user picked to reach the first.
    const wallets = second
      ? [{ id: second, uuid: crypto.randomUUID() }, { id: profile, uuid: crypto.randomUUID() }]
      : [{ id: profile, uuid: crypto.randomUUID() }];
    const cfg: InjectConfig = {
      wallets,
      chainId: toHex(startChainId),
      accounts: wallet.isConnected() ? [wallet.address()] : [],
      binding: BINDING_NAME,
    };
    await context.addInitScript({ content: walletInitScript(cfg) });
  }

  /** The real extension: MetaMask is set up in its own tab, and what passes between it and the page is listened to. */
  private async useMetaMask(wallet: RealMetaMask): Promise<void> {
    const { context } = this;
    this.pages.push(...context.pages());
    context.on("page", (page) => void this.pages.push(page));
    await wallet.start(context);
    this.gettingReady = this.pages.length;
    await context.exposeBinding(TAP_BINDING, (source, told: Tapped) => {
      this.touch();
      const main = source.frame === source.page.mainFrame();
      if (told.type === "click") {
        this.clicks++;
        this.lastClicked = told.label || undefined;
      } else if (told.type === "document") {
        if (main) wallet.pageGone(source.page);
      } else if (told.type === "message") {
        wallet.tapped(told.doc, told.dir, told.data, { pageUrl: source.page.url(), buttonLabel: this.lastClicked, clickSeq: this.clicks, page: source.page, main });
      }
    });
    await context.addInitScript({ content: tapInitScript() });
  }

  private watchPage(page: Page): void {
    // An extension's page is not the app: what MetaMask logs, and an error of its own, say nothing about the app.
    const theApps = () => !page.url().startsWith("chrome-extension:");
    this.said.watchDialogs(page);
    page.on("close", () => this.wallet.pageGone(page));
    page.on("console", (msg) => {
      if (!theApps()) return;
      const type = msg.type();
      const level: ConsoleEntry["level"] = type === "error" ? "error" : type === "warning" ? "warn" : type === "info" ? "info" : "log";
      this.console.push({ level, text: msg.text().slice(0, 2000), at: nowIso() });
      this.touch();
    });
    page.on("pageerror", (err) => {
      if (!theApps()) return;
      this.console.push({ level: "pageerror", text: `${err.name}: ${err.message}`.slice(0, 2000), at: nowIso() });
      this.touch();
    });
    page.on("framenavigated", (f) => {
      if (f === page.mainFrame()) this.touch();
    });
  }

  clickSeq(): number {
    return this.clicks;
  }

  touch(): void {
    this.lastActivity = Date.now();
  }

  lastClickedLabel(): string | undefined {
    return this.lastClicked;
  }

  async screenshot(name: string): Promise<string> {
    const file = `${this.id}-${name.replace(/[^\w.-]+/g, "_")}.png`;
    const abs = path.join(this.dirs.screenshots, file);
    await this.page.screenshot({ path: abs, fullPage: false, timeout: 10_000 }).catch((e) => this.log(`screenshot ${name} failed: ${e.message}`));
    return path.relative(this.artifactsDir, abs);
  }

  private async captureFrame(): Promise<void> {
    if (this.framing || this.closed || this.page.isClosed()) return;
    if (Date.now() - this.lastActivity > BUSY_WINDOW_MS) return;
    this.framing = true;
    try {
      const file = path.join(this.dirs.frames, `${this.id}-${Date.now()}.jpg`);
      await this.page.screenshot({ path: file, type: "jpeg", quality: 55, timeout: 5_000 });
      this.frameFiles.push(file);
      while (this.frameFiles.length > FRAMES_KEPT) await rm(this.frameFiles.shift()!, { force: true });
      await this.emit({ type: "frame", path: path.relative(this.artifactsDir, file), url: this.page.url(), at: nowIso() });
    } catch {
      /* page mid-navigation or closed */
    } finally {
      this.framing = false;
    }
  }

  async close(): Promise<{ video?: string; trace?: string }> {
    if (this.closed) return {};
    this.closed = true;
    if (this.frameTimer) clearInterval(this.frameTimer);
    await this.wallet.closeAll();

    let trace: string | undefined;
    if (this.opts.trace !== false) {
      const abs = path.join(this.dirs.traces, `${this.id}.zip`);
      await this.context.tracing.stop({ path: abs }).catch((e) => this.log(`trace save failed: ${e.message}`));
      trace = path.relative(this.artifactsDir, abs);
    }

    const videoHandle = this.opts.video === false ? null : this.page.video();
    if (this.walletEvents) {
      const trace = { wallet: this.wallet instanceof RealMetaMask ? REAL_METAMASK : "injected", requests: this.wallet.requests(), events: this.walletEvents };
      await saveTrace(this.artifactsDir, this.id, trace).catch((e) => this.log(`wallet trace save failed: ${e.message}`));
    }
    await this.context.close().catch(() => {});
    // A recording of MetaMask's own tab, or of an empty one, is no part of the test's.
    for (const [i, other] of this.pages.entries()) if (i < this.gettingReady || (other !== this.page && !/^https?:/.test(other.url()))) await other.video()?.path().then((file) => rm(file, { force: true }), () => {});
    let video: string | undefined;
    if (videoHandle) {
      try {
        const tmp = await videoHandle.path();
        const abs = path.join(this.dirs.videos, `${this.id}.webm`);
        await rename(tmp, abs);
        video = path.relative(this.artifactsDir, abs);
      } catch (e) {
        this.log(`video save failed: ${(e as Error).message}`);
      }
    }
    await this.closeBrowser().catch(() => {});
    await pruneFrames(this.dirs.frames, this.id);
    return { video, trace };
  }
}

async function pruneFrames(dir: string, id: string): Promise<void> {
  try {
    const files = (await readdir(dir)).filter((f) => f.startsWith(`${id}-`)).sort();
    for (const f of files.slice(0, Math.max(0, files.length - 1))) await rm(path.join(dir, f), { force: true });
  } catch {
    /* nothing to prune */
  }
}

function otherWallet(profile: WalletProfileId): WalletProfileId {
  return profile === "metamask" ? "rabby" : "metamask";
}
