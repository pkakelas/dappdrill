/**
 * A Playwright session with its wallet (ours in the page, or a real extension) and every artifact (video,
 * trace, screenshots, live frames, console, RPC log) collected under artifactsDir.
 */
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { BrowserContext, Page } from "playwright";
import { DEFAULT_WALLET, isPhone, newId, nowIso, type ConsoleEntry, type DrillEventSink, type DrillTarget, type RpcLogEntry, type WalletId } from "@dappdrill/core";
import type { ChainController, DrillSession, WalletPolicy } from "../types.js";
import type { PageSide, SessionWallet } from "../wallet/session-wallet.js";
import { sessionWallet } from "../wallet/wallets.js";
import { saveTrace, traceEvents, traceWanted, type WalletEvent } from "../wallet/trace.js";
import { installAccessHeaders, USER_AGENT } from "./access.js";
import { launchContext, type LaunchedContext } from "./launch.js";
import { recordRpc } from "./rpc-log.js";
import { Said } from "./said.js";
import { installResponses, installStorage } from "./setup.js";
import { Limits } from "./limits.js";
import { Traffic } from "./traffic.js";

export interface SessionOptions {
  artifactsDir: string;
  sink: DrillEventSink;
  headless?: boolean;
  /** Record a video (default true). */
  video?: boolean;
  /** Record a Playwright trace (default true). */
  trace?: boolean;
  /** The wallet the session runs with: ours (the default) or a real extension. */
  wallet?: WalletId;
  /** Also announce a second wallet through EIP-6963 (the "two wallets installed" case). The DappDrill wallet alone can. */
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
  /** Servers that asked the page to come back later. */
  readonly limits: Limits;
  /** Every line of text the page showed, and when. */
  readonly said: Said;
  /**
   * A new page in the same browser for what comes next, with a video, a trace and a console of its own: a test
   * goes on from its setup without the browser and its wallet being closed and opened again. What the browser
   * holds (storage, the wallet's connection) is as it was left; what the old page alone held is gone.
   */
  carryOn(emit: DrillEventSink): Promise<void>;
}

const WalletState = z.object({ connected: z.boolean(), chainId: z.number().int() });
const walletFile = (storageState: string) => `${storageState}.wallet.json`;

/** Saves what a later session needs to carry on from here: browser storage, and the wallet's connection to the site. */
export async function saveState(session: EngineSession, file: string): Promise<void> {
  await session.context.storageState({ path: file, indexedDB: true });
  await writeFile(walletFile(file), JSON.stringify({ connected: session.wallet.isConnected(), chainId: session.wallet.chainId() } satisfies z.infer<typeof WalletState>));
  await session.wallet.keep(file);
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

  const configs = chains.configs();
  if (configs.length === 0) throw new Error("createSession needs at least one chain");
  // A wallet remembers the sites it is connected to and the network it was on, so a session that
  // carries on from saved storage does too. Without it the app finds its own sign-in but no wallet.
  const before = opts.storageState
    ? await readFile(walletFile(opts.storageState), "utf8").then(
        (s) => WalletState.parse(JSON.parse(s)),
        () => undefined,
      )
    : undefined;
  const startChainId = opts.startChainId ?? (before && chains.has(before.chainId) ? before.chainId : configs[0]!.id);

  const contextOptions = {
    viewport: VIEWPORT,
    userAgent: USER_AGENT,
    locale: "en-US",
    recordVideo: opts.video === false ? undefined : { dir: dirs.videos, size: VIEWPORT },
    ignoreHTTPSErrors: true,
    storageState: opts.storageState,
  };
  const wallet = await sessionWallet(opts.wallet ?? DEFAULT_WALLET, {
    chains,
    accounts: target.accounts,
    startChainId,
    policy: opts.policy,
    brand: target.wallets[0],
    twoWallets: opts.twoWallets,
    storageState: opts.storageState,
    connected: before?.connected,
    log,
    artifactsDir: opts.artifactsDir,
    sessionId: id,
  });
  const launched: LaunchedContext = await launchContext(opts.headless ?? true, contextOptions, wallet.extension).catch(async (err) => {
    await wallet.dispose();
    throw err;
  });
  const { context } = launched;
  const close = async () => {
    await launched.close();
    await wallet.dispose();
  };
  try {
    // No screenshots in the trace: the video has the pictures, and with them a trace held thousands of frames (over 200 MB, seconds to save).
    if (opts.trace !== false) await startTrace(context, opts);

    const session = new Session(id, target, chains, wallet, close, context, opts, dirs, log);
    await session.init();
    return session;
  } catch (err) {
    await close();
    throw err;
  }
}

const startTrace = (context: BrowserContext, opts: SessionOptions) => context.tracing.start({ screenshots: opts.video === false, snapshots: true });

class Session implements EngineSession {
  readonly console: ConsoleEntry[] = [];
  readonly rpc: RpcLogEntry[] = [];
  readonly traffic = new Traffic();
  readonly limits = new Limits();
  readonly said = new Said();
  readonly artifactsDir: string;
  emit: DrillEventSink;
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
  /** Every page there was: a wallet's own tabs and the empty one the browser starts with are filmed too. */
  private readonly pages: Page[] = [];

  constructor(
    readonly id: string,
    readonly target: DrillTarget,
    readonly chains: ChainController,
    readonly wallet: SessionWallet,
    private readonly closeBrowser: () => Promise<void>,
    readonly context: BrowserContext,
    private readonly opts: SessionOptions,
    private readonly dirs: { videos: string; traces: string; screenshots: string; frames: string },
    private readonly log: (m: string) => void,
  ) {
    this.artifactsDir = opts.artifactsDir;
    this.emit = opts.sink;
  }

  async init(): Promise<void> {
    const { context, wallet } = this;
    wallet.onRequest((request) => {
      this.touch();
      void this.emit({ type: "wallet-request", request });
    });
    this.pages.push(...context.pages());
    context.on("page", (page) => void this.pages.push(page));
    const side: PageSide = {
      touch: () => this.touch(),
      clicked: (label) => {
        this.clicks++;
        this.lastClicked = label || undefined;
      },
      context: (page) => ({ pageUrl: page.url(), buttonLabel: this.lastClicked, clickSeq: this.clicks, page }),
      rpcHints: () => this.traffic.origins(this.target.url),
    };
    await wallet.attach(context, side);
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
    await this.limits.watch(context, this.page);

    const interval = this.opts.frameIntervalMs ?? 1500;
    if (interval > 0) this.frameTimer = setInterval(() => void this.captureFrame(), interval);
  }

  async carryOn(emit: DrillEventSink): Promise<void> {
    await this.wallet.settled?.();
    this.page = await this.context.newPage();
    await this.limits.watch(this.context, this.page);
    // The app's page, and any the app opened beside it. The wallet keeps its own.
    const old = this.context.pages().filter((p) => p !== this.page && !this.wallet.owns(p));
    for (const page of old) await page.close();
    // Closing a page cancels what it still had open in the wallet.
    await this.wallet.settled?.();
    for (const page of old)
      await page
        .video()
        ?.delete()
        .catch((e) => this.log(`the video of a page before was left: ${(e as Error).message}`));
    if (this.opts.trace !== false) {
      await this.context.tracing.stop();
      await startTrace(this.context, this.opts);
    }
    this.console.length = 0;
    this.rpc.length = 0;
    this.lastClicked = undefined;
    this.emit = emit;
    this.touch();
  }

  private watchPage(page: Page): void {
    // An extension's page is not the app: what a wallet logs, and an error of its own, say nothing about the app.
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

  /** `phone`: what was done on the phone, for a wallet on one; written as the wallet lets the phone go. */
  async close(): Promise<{ video?: string; trace?: string; phone?: string }> {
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
      const trace = { wallet: this.wallet.id, requests: this.wallet.requests(), events: this.walletEvents };
      await saveTrace(this.artifactsDir, this.id, trace).catch((e) => this.log(`wallet trace save failed: ${e.message}`));
    }
    await this.context.close().catch(() => {});
    // A recording of the wallet's own tab, or of an empty one, is no part of the test's.
    for (const other of this.pages)
      if (other !== this.page && this.wallet.owns(other))
        await other
          .video()
          ?.path()
          .then(
            (file) => rm(file, { force: true }),
            () => {},
          );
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
    return { video, trace, ...(isPhone(this.wallet.id) ? { phone: path.join("phone", `${this.id}.json`) } : {}) };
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
