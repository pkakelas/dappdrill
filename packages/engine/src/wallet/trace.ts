/**
 * A record of what passed between the app and the wallet in a session, kept when DAPPDRILL_WALLET_TRACE=1:
 * every request with its answer, and the events the wallet's provider gave the page. It is the same record
 * whichever wallet the session has, so a run with a real extension can be laid next to one with ours
 * (dev/wallet-trace.ts).
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { BrowserContext } from "playwright";
import { nowIso, type WalletRequest } from "@dappdrill/core";

const BINDING = "__dappdrillWalletEvents";

export interface WalletEvent {
  /** The provider's name as it announced itself (EIP-6963). */
  provider: string;
  event: string;
  data: unknown;
  at: string;
}

export interface WalletTrace {
  /** The session's wallet id. Traces kept before there were ids say "injected" or "metamask-extension". */
  wallet: string;
  requests: WalletRequest[];
  events: WalletEvent[];
}

export const traceWanted = () => !!process.env.DAPPDRILL_WALLET_TRACE && process.env.DAPPDRILL_WALLET_TRACE !== "0";

/** Runs in the page: listens to every provider that announces itself, as an app would. */
function watchEvents(binding: string): void {
  if (window.top !== window || !/^https?:$/.test(location.protocol)) return;
  const watched = new Set<unknown>();
  window.addEventListener("eip6963:announceProvider", (ev) => {
    const { provider, info } = (ev as CustomEvent).detail ?? {};
    if (!provider || typeof provider.on !== "function" || watched.has(provider)) return;
    watched.add(provider);
    for (const event of ["connect", "disconnect", "accountsChanged", "chainChanged"]) {
      provider.on(event, (data: unknown) => void (window as any)[binding]({ provider: String(info?.name), event, data: data instanceof Error ? { code: (data as any).code, message: data.message } : data }));
    }
  });
  window.dispatchEvent(new Event("eip6963:requestProvider"));
}

/** Starts listening in every page of the context. The events come back in the order the page got them. */
export async function traceEvents(context: BrowserContext): Promise<WalletEvent[]> {
  const events: WalletEvent[] = [];
  await context.exposeBinding(BINDING, (source, told: Omit<WalletEvent, "at">) => {
    if (source.frame === source.page.mainFrame()) events.push({ ...told, at: nowIso() });
  });
  await context.addInitScript({ content: `(() => { const __name = (f) => f; (${watchEvents.toString()})(${JSON.stringify(BINDING)}); })();` });
  return events;
}

export async function saveTrace(artifactsDir: string, sessionId: string, trace: WalletTrace): Promise<void> {
  const dir = path.join(artifactsDir, "wallet-trace");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, `${sessionId}.json`), JSON.stringify(trace, null, 1));
}
