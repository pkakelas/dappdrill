/**
 * Page-side listener for real MetaMask. The extension's provider talks to its content script over
 * window.postMessage, so everything the page asks the wallet, every answer and every event passes by here,
 * whether the app uses window.ethereum or the provider it found through EIP-6963. Each message is handed
 * to node over the binding, unchanged. Nothing is held back or altered: MetaMask answers the page itself.
 *
 * Runs inside the page, so it must stay self-contained (see inject.ts).
 */
import { watchClicks } from "../clicks.js";

/** What the tap hands to node. */
export type Tapped =
  /** A new document: what the page before it asked is left without anyone to answer. */
  | { type: "document" }
  | { type: "click"; label?: string }
  /** A message between the page (`out`) and MetaMask (`in`). `doc` tells documents apart: JSON-RPC ids start again in each. */
  | { type: "message"; doc: string; dir: "out" | "in"; data: unknown };

export const TAP_BINDING = "__dappdrillTap";

export function tapMetaMask(binding: string, watchClicks: (report: (label: string | undefined) => void) => void): void {
  // MetaMask's own pages are closed to scripts, and nothing in them is the app's.
  if (!/^https?:$/.test(location.protocol)) return;
  const w = window as any;
  if (w.__dappdrillTapped) return;
  w.__dappdrillTapped = true;
  const tell = (what: unknown) => {
    try {
      void Promise.resolve(w[binding](what)).catch(() => {});
    } catch {
      /* the binding isn't there in a frame that is going away */
    }
  };
  const doc = Math.random().toString(36).slice(2, 10);
  if (window.top === window) tell({ type: "document" });
  window.addEventListener("message", (ev) => {
    if (ev.source !== window) return;
    const m = ev.data;
    if (!m || typeof m !== "object" || !m.data || typeof m.data !== "object" || m.data.name !== "metamask-provider") return;
    const dir = m.target === "metamask-contentscript" ? "out" : m.target === "metamask-inpage" ? "in" : undefined;
    if (dir) tell({ type: "message", doc, dir, data: m.data.data });
  });
  watchClicks((label) => tell({ type: "click", label }));
}

/** Source for context.addInitScript. */
export function tapInitScript(): string {
  return `(() => { const __name = (f) => f; (${tapMetaMask.toString()})(${JSON.stringify(TAP_BINDING)}, ${watchClicks.toString()}); })();`;
}
