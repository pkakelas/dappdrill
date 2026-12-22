/**
 * Servers that told the page to come back later: a 429 with a Retry-After. The page itself only sees a failed
 * request when the browser's own question before it (a CORS preflight) is what was refused, so this listens to the
 * browser. An app whose sign-in service answers so is not broken: it was asked too often, by our own runs.
 */
import type { BrowserContext, Page } from "playwright";

export interface Limit {
  host: string;
  /** When it may be asked again, in ms since the epoch. */
  until: number;
}

/** A shorter time than this is over before anybody notices, and is what a busy RPC asks for. */
const FROM_S = 10;

/** The seconds, or the date, a Retry-After names, as a time. */
export function retryAt(value: string | undefined, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const at = /^\s*\d+\s*$/.test(value) ? now + Number(value) * 1000 : Date.parse(value);
  return at >= now + FROM_S * 1000 ? at : undefined;
}

export class Limits {
  private latest?: Limit;

  /** Listens to one page. A page that is gone, or a browser that won't be listened to, tells nothing. */
  async watch(context: BrowserContext, page: Page): Promise<void> {
    try {
      const cdp = await context.newCDPSession(page);
      cdp.on("Network.responseReceived", ({ response }) => this.answered(response.url, response.status, response.headers));
      await cdp.send("Network.enable");
    } catch {}
  }

  answered(url: string, status: number, headers: Record<string, string>): void {
    if (status !== 429) return;
    const until = retryAt(Object.entries(headers).find(([name]) => name.toLowerCase() === "retry-after")?.[1]);
    if (until && until > (this.latest?.until ?? 0)) this.latest = { host: new URL(url).host, until };
  }

  /** The one that asked for the longest wait. */
  last(): Limit | undefined {
    return this.latest;
  }
}
