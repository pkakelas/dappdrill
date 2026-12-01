/**
 * Xaman's screens on a phone, by the labels in its accessibility tree (it blocks screenshots). Read from
 * Xaman 5.4.0 in the spike of 2026-12-01; a new build may move them, which is why the build is pinned.
 */
import type { Phone } from "../../phone/adb.js";
import { find, has, read, tap, waitFor, words, type Node, type Want } from "../../phone/screen.js";
import { PHONE_PASSCODE } from "../phone/driver.js";

export const PACKAGE = "com.xrpllabs.xumm";

const HOME_TAB = /^(selected, )?Home, tab/;
const KEYPAD = /^Passcode, \d of 6 digits entered$/;
const WELCOME = "Welcome to Xaman";
const SLIDE = "Slide to accept";
const SIGNED = /^Signed!?$|^Signed successfully$/;
/** What moves Xaman's onboarding and import on without a choice, in the order they are tried. Close and the Home tab are last: Xaman shows its xApps after an import. */
const ONWARDS: Want[] = [/^Start$/, /^Ok, let's go!?$/i, /^Hooray, let.s go!?$/i, /^Next(, .+)?$/, /^Continue$/, /^Confirm$/, /^Done$/, /^Ready$/, /^Save$/, /^Finish$/, /^Got it!?$/i, /^I understand$/i, /^I agree$/i, /^Agree$/i, /^Accept$/, /^Get started$/i, /^Go to account$/i, /^Yes$/, /^Close$/, /^Home, tab/];
const R_ADDRESS = /\br[1-9A-HJ-NP-Za-km-z]{24,34}\b/;

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const any = (nodes: Node[], want: Want) => nodes.some((n) => has(n, want));

/** Xaman in front: started when it isn't running, brought back when it is. */
export async function front(phone: Phone): Promise<void> {
  await phone.shell(`am start -n ${PACKAGE}/.LaunchActivity`);
}

/** Types the passcode on the keypad on the screen, one digit at a time. */
export async function passcode(phone: Phone, nodes?: Node[]): Promise<void> {
  const screen = nodes ?? (await read(phone));
  for (const digit of PHONE_PASSCODE) {
    const key = screen.find((n) => n.clickable && n.desc === digit) ?? find(screen, digit);
    if (!key) throw new Error(`Xaman's keypad has no ${digit} on it. It shows: ${words(screen)}`);
    await phone.tap(key.x, key.y);
    await pause(150);
  }
  await pause(1_000);
}

/** Xaman locked itself while it was in the background: its keypad is over whatever it shows, a sign screen too. */
export const locked = (nodes: Node[]) => any(nodes, KEYPAD);

/** Whether the screen is Xaman's home with this account on it. */
const homeWith = (nodes: Node[], address?: string) => any(nodes, HOME_TAB) && (!address || nodes.some((n) => n.text === address || n.desc.endsWith(address)));

/**
 * Presses on through screens that need no choice (Next, Continue, the passcode, a later for notifications) until
 * one of `until` shows. `log` gets each screen. Throws with the screen it stopped on.
 */
async function onwards(phone: Phone, until: (nodes: Node[]) => boolean, log: (m: string) => void, timeoutMs = 90_000): Promise<Node[]> {
  const deadline = Date.now() + timeoutMs;
  let last = "";
  let same = 0;
  for (;;) {
    const nodes = await read(phone);
    if (until(nodes)) return nodes;
    const screen = words(nodes);
    same = screen === last ? same + 1 : 0;
    if (screen !== last) log(`phone: ${screen}`);
    last = screen;
    if (Date.now() > deadline || same > 6) throw new Error(`Xaman stopped on a screen it wasn't expected to: ${screen || "nothing"}`);
    if (any(nodes, KEYPAD)) {
      await passcode(phone, nodes);
      // Setting a passcode is confirmed with a Next on some builds; the keypad goes on its own on others.
      const next = find(await read(phone), /^(Next|Confirm|Save|Done)$/);
      if (next) await phone.tap(next.x, next.y);
      await pause(1_500);
      continue;
    }
    // An imported account needs a name before Next does anything; the empty field shows its placeholder as its text.
    const label = nodes.find((n) => n.editable && n.text === "Account label");
    if (label) {
      await phone.tap(label.x, label.y);
      await pause(500);
      await phone.type("DappDrill");
      await pause(500);
      continue;
    }
    if (any(nodes, "Enable push notifications?")) {
      await tap(phone, "Maybe later");
      await pause(1_500);
      continue;
    }
    const button = ONWARDS.map((b) => find(nodes, b)).find(Boolean);
    if (button) {
      await phone.tap(button.x, button.y);
      await pause(1_500);
      continue;
    }
    // A screen that is all text to read, with its button below: scrolled to the end.
    if (same > 1) {
      const w = Math.max(...nodes.map((n) => n.bounds.x2));
      const h = Math.max(...nodes.map((n) => n.bounds.y2));
      await phone.swipe({ x: w / 2, y: h * 0.75 }, { x: w / 2, y: h * 0.25 }, 300);
    }
    await pause(1_000);
  }
}

/** A fresh install's first screens: the passcode, notifications declined, and no account. Ends on Welcome to Xaman. */
export async function setUp(phone: Phone, log: (m: string) => void): Promise<void> {
  await front(phone);
  await onwards(phone, (nodes) => any(nodes, WELCOME) || any(nodes, HOME_TAB), log, 180_000);
}

/** Xaman in front and unlocked. After a snapshot is loaded it is often in front already, and unlocked. */
export async function unlock(phone: Phone, log: (m: string) => void): Promise<void> {
  await front(phone);
  const seen = await waitFor(phone, [HOME_TAB, KEYPAD, WELCOME, SLIDE], 30_000);
  if (!seen) throw new Error(`Xaman didn't come up. The phone shows: ${words(await read(phone))}`);
  if (seen.which === 1) {
    log("phone: unlocking with the passcode");
    await passcode(phone, seen.nodes);
  }
}

/** Selects the account on Xaman's home, importing it from its secret when Xaman doesn't hold it. */
export async function useAccount(phone: Phone, account: { address: string; secret: string }, log: (m: string) => void): Promise<void> {
  const home = await waitFor(phone, [HOME_TAB, WELCOME], 30_000);
  if (!home) throw new Error(`Xaman isn't on its home screen. It shows: ${words(await read(phone))}`);
  if (homeWith(home.nodes, account.address)) return;
  // Welcome to Xaman is on its home tab too: it is the home of a Xaman with no account.
  if (!any(home.nodes, WELCOME)) {
    // The account on home is another: the list of accounts has the one wanted, or it is added there.
    await tap(phone, /^My account, r|^Account, r|, r[1-9A-HJ-NP-Za-km-z]{24,34}$/);
    const list = await waitFor(phone, ["Add account"], 15_000);
    if (!list) throw new Error(`Xaman's list of accounts didn't open. It shows: ${words(await read(phone))}`);
    const held = list.nodes.find((n) => n.text === account.address);
    if (held) {
      await phone.tap(held.x, held.y);
      await onwards(phone, (nodes) => homeWith(nodes, account.address), log, 20_000);
      return;
    }
    await tap(phone, "Add account");
  }
  log(`phone: importing ${account.address}`);
  await tap(phone, "Import an existing account");
  await tap(phone, /^Full access, /);
  await tap(phone, "Next");
  await tap(phone, /^Family Seed \/ Private Key, /);
  await tap(phone, "Next");
  await tap(phone, "Enter your Family Seed / Private Key");
  await pause(500);
  await phone.type(account.secret);
  await pause(500);
  await tap(phone, "Next");
  await onwards(phone, (nodes) => homeWith(nodes, account.address), log, 120_000);
  log(`phone: ${account.address} imported`);
}

/** What a sign screen asks: the transaction's type as its title, and what it shows. */
export interface SignScreen {
  title: string;
  nodes: Node[];
}

/** A sign screen, when Xaman shows one it can be answered on (not under its keypad). */
export function signScreen(nodes: Node[]): SignScreen | undefined {
  const slide = find(nodes, SLIDE);
  if (!slide || locked(nodes)) return undefined;
  // The title is the first text at the top of the screen: "Sign In", "Payment", "Trust Set".
  const title = nodes.filter((n) => n.text && n.y < slide.y / 4 && !/^(Close|XRP Ledger|XAHAU|XRPL)$/.test(n.text)).sort((a, b) => a.y - b.y || a.x - b.x)[0]?.text ?? "Sign";
  return { title, nodes };
}

/** The fields a sign screen shows, by what they can be told apart by. */
export function fields(screen: SignScreen): Record<string, string> {
  const texts = screen.nodes.map((n) => n.text).filter(Boolean);
  const after = (label: string) => texts[texts.indexOf(label) + 1];
  const out: Record<string, string> = { type: screen.title };
  const account = texts.find((t) => R_ADDRESS.test(t));
  if (account) out.account = account.match(R_ADDRESS)![0];
  for (const label of ["Destination", "Amount", "Destination tag", "Memo", "Fee", "Issuer", "Currency", "Limit"]) {
    const value = texts.includes(label) ? after(label) : undefined;
    if (value) out[label.toLowerCase()] = value;
  }
  return out;
}

/** Slides to accept and types the passcode, and waits for Xaman to say it signed. What it says instead, when it doesn't. */
export async function accept(phone: Phone, log: (m: string) => void): Promise<{ pressed: true } | { pressed: false; why?: string }> {
  const nodes = await read(phone);
  const slide = find(nodes, SLIDE);
  if (!slide) return { pressed: false, why: `Xaman's sign screen went away before it was accepted: ${words(nodes)}` };
  const w = Math.max(...nodes.map((n) => n.bounds.x2));
  await phone.swipe({ x: w * 0.11, y: slide.y }, { x: w * 0.935, y: slide.y }, 900);
  const then = await waitFor(phone, [KEYPAD, SIGNED], 30_000);
  if (!then) return { pressed: false, why: words(await read(phone)) };
  if (then.which === 0) await passcode(phone, then.nodes);
  const done = await waitFor(phone, [SIGNED, /error|failed|not enough|insufficient|unable/i], 60_000);
  const screen = words(done?.nodes ?? (await read(phone)));
  log(`phone: ${screen}`);
  if (done?.which !== 0) return { pressed: false, why: screen };
  const close = find(done.nodes, "Close");
  if (close) await phone.tap(close.x, close.y);
  return { pressed: true };
}

/** Declines what the sign screen asks: Close, and the decline it asks to be sure of. Throws when the sign screen stays. */
export async function decline(phone: Phone, log: (m: string) => void): Promise<void> {
  const nodes = await read(phone);
  const close = nodes.filter((n) => has(n, "Close") && n.clickable).sort((a, b) => a.y - b.y)[0] ?? find(nodes, "Close");
  if (!close) throw new Error(`Xaman's sign screen has no Close. It shows: ${words(nodes)}`);
  await phone.tap(close.x, close.y);
  const then = await waitFor(phone, [/^(Decline|Reject|Yes|Yes, decline)$/, HOME_TAB], 5_000);
  if (then?.which === 0) await tap(phone, /^(Decline|Reject|Yes|Yes, decline)$/);
  const after = await read(phone);
  log(`phone: ${words(after)}`);
  if (any(after, SLIDE)) throw new Error(`Xaman's sign screen stayed after Close. It shows: ${words(after)}`);
}
