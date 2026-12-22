/**
 * What is on a phone's screen, read from its accessibility tree (uiautomator). A phone wallet blocks
 * screenshots, but its tree has every label and button, so a driver finds and taps by label as clicks.ts
 * does on a page.
 */
import type { Phone } from "./adb.js";

export interface Node {
  text: string;
  /** content-desc: what a screen reader says. Buttons often have only this. */
  desc: string;
  clickable: boolean;
  editable: boolean;
  /** The centre. */
  x: number;
  y: number;
  bounds: { x1: number; y1: number; x2: number; y2: number };
}

/** A label: exactly this text or description, or one matching this pattern. */
export type Want = string | RegExp;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescape = (s: string) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e: string) => (e[0] === "#" ? String.fromCodePoint(Number.parseInt(e.slice(e[1] === "x" ? 2 : 1), e[1] === "x" ? 16 : 10)) : (ENTITIES[e] ?? m)));

/** The nodes in a uiautomator dump that say something or can be pressed. */
export function parseDump(xml: string): Node[] {
  const nodes: Node[] = [];
  for (const [, attrs] of xml.matchAll(/<node\b([^>]*?)\/?>/g)) {
    const a: Record<string, string> = {};
    for (const [, k, v] of attrs!.matchAll(/([\w-]+)="([^"]*)"/g)) a[k!] = unescape(v!);
    const b = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(a.bounds ?? "");
    if (!b) continue;
    const [x1, y1, x2, y2] = b.slice(1).map(Number) as [number, number, number, number];
    const node = {
      text: a.text ?? "",
      desc: a["content-desc"] ?? "",
      clickable: a.clickable === "true",
      editable: (a.class ?? "").endsWith("EditText"),
      x: Math.round((x1 + x2) / 2),
      y: Math.round((y1 + y2) / 2),
      bounds: { x1, y1, x2, y2 },
    };
    if (node.text || node.desc || node.editable) nodes.push(node);
  }
  return nodes;
}

/** What is on the screen now. A screen that is still moving can't be read, so it is tried again for a while. */
export async function read(phone: Phone, timeoutMs = 20_000): Promise<Node[]> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const xml = await phone.adb(["exec-out", "uiautomator", "dump", "/dev/tty"], 25_000).catch(() => "");
    if (xml.includes("<hierarchy")) return parseDump(xml);
    if (Date.now() > until) throw new Error(`The phone at ${phone.address} didn't say what is on its screen in ${Math.round(timeoutMs / 1000)}s.`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

export const has = (n: Node, want: Want) => (typeof want === "string" ? n.text === want || n.desc === want : want.test(n.text) || want.test(n.desc));

/** The node with this label, the one that can be pressed first. */
export function find(nodes: Node[], want: Want): Node | undefined {
  const all = nodes.filter((n) => has(n, want));
  return all.find((n) => n.clickable) ?? all[0];
}

/** The screen in a line for the phone's log: its labels in order, each once. */
export function words(nodes: Node[], max = 12): string {
  const seen = new Set<string>();
  for (const n of nodes) {
    const label = (n.text || n.desc).replace(/\s+/g, " ").trim();
    if (label && !/^\d$|^[A-Z]{3,4}$/.test(label)) seen.add(label);
  }
  const all = [...seen];
  return all.slice(0, max).join(" · ") + (all.length > max ? " …" : "");
}

/** Waits for a screen that has one of `wants`. Which one it has, and the screen; nothing when none came in time. */
export async function waitFor(phone: Phone, wants: Want[], timeoutMs: number, stop?: () => boolean): Promise<{ which: number; nodes: Node[] } | undefined> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const nodes = await read(phone);
    const which = wants.findIndex((w) => nodes.some((n) => has(n, w)));
    if (which >= 0) return { which, nodes };
    if (Date.now() > until || stop?.()) return undefined;
    await new Promise((r) => setTimeout(r, 400));
  }
}

/** Taps the node with this label, once the screen has it. */
export async function tap(phone: Phone, want: Want, timeoutMs = 15_000): Promise<void> {
  const seen = await waitFor(phone, [want], timeoutMs);
  const nodes = seen?.nodes ?? (await read(phone));
  const node = seen && find(nodes, want);
  if (!node) throw new Error(`“${String(want)}” isn't on the phone's screen. It shows: ${words(nodes) || "nothing"}`);
  await phone.tap(node.x, node.y);
}
