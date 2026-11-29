import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { TAP_BINDING, tapInitScript, type Tapped } from "../../src/wallet/extension/tap.js";

/** A wallet's provider as a page sees it: answers at once, counts what reaches it, and emits events on demand. */
const PROVIDER = `
window.makeProvider = () => {
  const listeners = {};
  const p = {
    reached: [],
    async request({ method, params }) {
      p.reached.push(method);
      if (method === "eth_chainId") return "0x7a69";
      if (method === "eth_accounts" || method === "eth_requestAccounts") return ["0x00000000000000000000000000000000000000aa"];
      if (method === "fail") throw Object.assign(new Error("User rejected the request."), { code: 4001 });
      return { method, params };
    },
    on(ev, cb) { (listeners[ev] ??= []).push(cb); },
    emit(ev, v) { for (const cb of listeners[ev] ?? []) cb(v); },
  };
  return p;
};
window.announce = (provider) => {
  const go = () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info: { uuid: "1", name: "Test", icon: "", rdns: "test.wallet" }, provider }) }));
  window.addEventListener("eip6963:requestProvider", go);
  go();
};
window.found = [];
window.addEventListener("eip6963:announceProvider", (e) => window.found.push(e.detail.provider));
window.out = [];
`;

/** Each case is a page whose script plays the wallet and then the app. */
const CASES: Record<string, string> = {
  same: `
    const p = makeProvider(); window.ethereum = p; announce(p);
    out.push(found[0] === window.ethereum);
    await window.ethereum.request({ method: "eth_sendTransaction", params: [{}] });
    await found[0].request({ method: "personal_sign", params: ["0x00"] });`,
  delegating: `
    // A wallet that wraps its own provider: window.ethereum hands every call to the one it announces.
    const inner = makeProvider(); announce(inner);
    window.ethereum = {
      request: (a) => inner.request(a),
      on: (...x) => inner.on(...x),
    };
    const later = { request: async (a) => { await new Promise((r) => setTimeout(r, 5)); return inner.request(a); } };
    announce(later);
    await window.ethereum.request({ method: "eth_sendTransaction", params: [] });
    await later.request({ method: "personal_sign", params: [] });
    await found[0].request({ method: "eth_signTypedData_v4", params: [] });
    out.push(inner.reached.filter((m) => m !== "eth_chainId" && m !== "eth_accounts"));`,
  probe: `
    // The first provider the tap sees, and so the one it asks where it is, hands calls on after a tick.
    const inner = makeProvider();
    window.ethereum = { request: async (a) => { await new Promise((r) => setTimeout(r, 5)); return inner.request(a); } };
    announce(inner);
    await new Promise((r) => setTimeout(r, 50));
    out.push(inner.reached.includes("eth_chainId"));`,
  frozen: `
    const p = Object.freeze(makeProvider()); announce(p);
    out.push(found.length === 1, found[0] !== p);
    out.push(await found[0].request({ method: "eth_sendTransaction", params: [1] }));
    out.push(p.reached.includes("eth_sendTransaction"));`,
  readonly: `
    // window.ethereum set as a value the page can't assign over, and frozen.
    const p = Object.freeze(makeProvider());
    Object.defineProperty(window, "ethereum", { value: p, writable: false, configurable: true });
    window.dispatchEvent(new Event("ethereum#initialized"));
    out.push(window.ethereum !== p);
    await window.ethereum.request({ method: "eth_sendTransaction", params: [] });
    out.push(p.reached.includes("eth_sendTransaction"));`,
  locked: `
    // window.ethereum defined past any setter so that nothing replaces it, as a provider that ignores what is set on it.
    const p = makeProvider();
    const locked = new Proxy(p, { set: () => true, defineProperty: () => true });
    Object.defineProperty(window, "ethereum", { get: () => locked, set: () => {}, configurable: false });
    window.dispatchEvent(new Event("ethereum#initialized"));
    out.push(window.ethereum !== locked);
    await window.ethereum.request({ method: "eth_sendTransaction", params: [] });
    out.push(p.reached.includes("eth_sendTransaction"));`,
  late: `
    await new Promise((r) => setTimeout(r, 100));
    window.ethereum = makeProvider();
    await window.ethereum.request({ method: "eth_sendTransaction", params: [] });`,
  legacy: `
    const p = makeProvider();
    p.enable = function () { return this.request({ method: "eth_requestAccounts" }); };
    p.sendAsync = function (payload, cb) { setTimeout(() => this.request(payload).then((result) => cb(null, { id: payload.id, jsonrpc: "2.0", result }), cb), 0); };
    p.send = function (a, b) { return typeof a === "string" ? this.request({ method: a, params: b }) : this.sendAsync(a, b); };
    window.ethereum = p;
    await window.ethereum.enable();
    await new Promise((r) => window.ethereum.sendAsync({ id: 1, method: "personal_sign", params: [] }, r));
    await new Promise((r) => window.ethereum.send({ id: 2, method: "eth_signTypedData_v4", params: [] }, r));
    await window.ethereum.send("eth_sendTransaction", []);`,
  error: `
    window.ethereum = makeProvider();
    try { await window.ethereum.request({ method: "fail" }); } catch (e) { out.push(e.code, e.message); }`,
  events: `
    window.ethereum = makeProvider();
    await new Promise((r) => setTimeout(r, 50));
    window.ethereum.emit("chainChanged", "0x1");
    window.ethereum.emit("chainChanged", 8453);
    window.ethereum.emit("accountsChanged", []);`,
};

const html = (body: string) => `<title>tap</title><script>${PROVIDER}(async () => {${body}; out.push("done"); })();</script>`;

let browser: Browser;
const told: { page: Page; what: Tapped }[] = [];

async function contextWith(...before: string[]): Promise<BrowserContext> {
  const context = await browser.newContext();
  await context.route("http://tap.dappdrill.test/**", (route) => route.fulfill({ contentType: "text/html", body: html(CASES[new URL(route.request().url()).pathname.slice(1)] ?? "") }));
  await context.exposeBinding(TAP_BINDING, (source, what: Tapped) => void told.push({ page: source.page, what }));
  for (const content of before) await context.addInitScript({ content });
  await context.addInitScript({ content: tapInitScript() });
  return context;
}

let context: BrowserContext;
beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
  context = await contextWith();
});
afterAll(() => browser.close());

async function open(name: string, on = context) {
  const page = await on.newPage();
  await page.goto(`http://tap.dappdrill.test/${name}`);
  await expect.poll(() => page.evaluate(() => (window as unknown as { out: unknown[] }).out.at(-1))).toBe("done");
  const out = (await page.evaluate(() => (window as unknown as { out: unknown[] }).out)).slice(0, -1);
  const of = () => told.filter((t) => t.page === page).map((t) => t.what);
  const asks = () => of().flatMap((t) => (t.type === "ask" ? [t.method] : []));
  const answers = () => of().flatMap((t) => (t.type === "answer" ? [t] : []));
  // Every ask is answered once, in its own document.
  await expect.poll(() => answers().length).toBe(asks().length);
  return { page, out, of, asks, answers };
}

describe("the provider tap", () => {
  it("counts a call once when the same provider is on window.ethereum and announced", async () => {
    const { out, asks, of } = await open("same");
    expect(out).toEqual([true]);
    expect(asks()).toEqual(["eth_sendTransaction", "personal_sign"]);
    expect(of()[0]).toEqual({ type: "document" });
  });

  it("counts a call once when one provider hands it to another, at once or after a tick", async () => {
    const { out, asks } = await open("delegating");
    expect(out).toEqual([["eth_sendTransaction", "personal_sign", "eth_signTypedData_v4"]]);
    expect(asks()).toEqual(["eth_sendTransaction", "personal_sign", "eth_signTypedData_v4"]);
  });

  it("doesn't take its own question of where the provider is for the app asking", async () => {
    const { out, asks } = await open("probe");
    expect(out).toEqual([true]);
    expect(asks()).toEqual([]);
  });

  it("announces a frozen provider again, as a proxy of ours that the page uses", async () => {
    const { out, asks, answers } = await open("frozen");
    expect(out).toEqual([true, true, { method: "eth_sendTransaction", params: [1] }, true]);
    expect(asks()).toEqual(["eth_sendTransaction"]);
    expect(answers()[0]).toMatchObject({ result: { method: "eth_sendTransaction", params: [1] } });
  });

  it("puts a proxy in place of a window.ethereum that can't be assigned over", async () => {
    const { out, asks } = await open("readonly");
    expect(out).toEqual([true, true]);
    expect(asks()).toEqual(["eth_sendTransaction"]);
  });

  it("taps a window.ethereum a wallet defines so that nothing can replace it", async () => {
    const { out, asks } = await open("locked");
    expect(out).toEqual([true, true]);
    expect(asks()).toEqual(["eth_sendTransaction"]);
  });

  it("taps a provider set after the page started", async () => {
    expect((await open("late")).asks()).toEqual(["eth_sendTransaction"]);
  });

  it("counts enable, send and sendAsync as the one request each makes", async () => {
    expect((await open("legacy")).asks()).toEqual(["eth_requestAccounts", "personal_sign", "eth_signTypedData_v4", "eth_sendTransaction"]);
  });

  it("hands on an error answer with its code, and the page gets it as it was", async () => {
    const { out, answers } = await open("error");
    expect(out).toEqual([4001, "User rejected the request."]);
    expect(answers()).toEqual([expect.objectContaining({ type: "answer", error: { code: 4001, message: "User rejected the request." } })]);
  });

  it("tells where the provider is as the document starts, and what it says it changed to", async () => {
    const { of } = await open("events");
    await expect.poll(() => of().filter((t) => t.type === "state")).toEqual([
      { type: "state", chainId: "0x7a69" },
      { type: "state", accounts: ["0x00000000000000000000000000000000000000aa"] },
      { type: "state", chainId: "0x1" },
      // Coinbase Wallet sends it as a number.
      { type: "state", chainId: "0x2105" },
      { type: "state", accounts: [] },
    ]);
  });

  it("taps a provider a wallet's script put there before ours ran", async () => {
    const early = await contextWith(`${PROVIDER}; window.ethereum = makeProvider(); announce(window.ethereum);`);
    try {
      const { asks } = await open("same", early);
      expect(asks()).toEqual(["eth_sendTransaction", "personal_sign"]);
    } finally {
      await early.close();
    }
  });

  it("tells of each new document", async () => {
    const { page, of } = await open("late");
    await page.reload();
    await expect.poll(() => of().filter((t) => t.type === "document").length).toBe(2);
  });
});
