/**
 * What passes between the app and a wallet extension, seen at the provider. An init script wraps `request`,
 * `send`, `sendAsync` and `enable` on every provider announced over EIP-6963 and on window.ethereum, and
 * hands node what the app asked and what it was answered, per document. Nothing is held back or altered:
 * the wallet answers the page itself.
 *
 * Runs inside the page, so it must stay self-contained (see builtin/inject.ts).
 */
import { watchClicks } from "../clicks.js";

type RpcError = { code: number; message: string; data?: unknown };

/** What the tap hands to node. `doc` tells documents apart: `id` starts again in each. */
export type Tapped =
  /** A new document: what the page before it asked is left without anyone to answer. */
  | { type: "document" }
  | { type: "click"; label?: string }
  | { type: "ask"; doc: string; id: number; method: string; params: unknown }
  | { type: "answer"; doc: string; id: number; result?: unknown; error?: RpcError }
  /** What the provider says it is on: an event, or its answer to the tap itself when the document starts. */
  | { type: "state"; chainId?: string; accounts?: unknown[] };

export const TAP_BINDING = "__dappdrillTap";

type Fn = (this: unknown, ...args: unknown[]) => unknown;
type Provider = Record<string, unknown>;
type Settle = (r: { result: unknown } | { error: unknown }) => void;

function tapProviders(binding: string, watchClicks: (report: (label: string | undefined) => void) => void): void {
  // A wallet's own pages are closed to scripts, and nothing in them is the app's.
  if (!/^https?:$/.test(location.protocol)) return;
  const w = window as unknown as Record<string, unknown>;
  if (w.__dappdrillTapped) return;
  w.__dappdrillTapped = true;
  const tell = (what: Tapped) => {
    try {
      void Promise.resolve((w[binding] as (t: Tapped) => unknown)(what)).catch(() => {});
    } catch {
      /* the binding isn't there in a frame that is going away */
    }
  };
  const doc = Math.random().toString(36).slice(2, 10);
  const main = window.top === window;
  if (main) tell({ type: "document" });

  const plain = (v: unknown): unknown => {
    try {
      return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
    } catch {
      return String(v);
    }
  };
  const errorOf = (e: unknown): RpcError => {
    const x = (e ?? {}) as { code?: unknown; message?: unknown; data?: unknown };
    return { code: typeof x.code === "number" ? x.code : -32603, message: typeof x.message === "string" ? x.message : String(e), data: plain(x.data) };
  };

  let next = 0;
  /** A wrapped call is on its way into the provider: one it makes on the way is the same request. */
  let inside = false;
  /** The arguments of calls on their way, for a provider that hands them on after a tick. */
  const going = new WeakSet<object>();

  /** Tells node of a call, and returns what tells it the answer. Nothing for a call that isn't the app's. */
  function asking(method: unknown, params: unknown, args: unknown): Settle | undefined {
    const key = args && typeof args === "object" ? args : undefined;
    if (inside || typeof method !== "string" || (key && going.has(key))) return undefined;
    // [0] Error, [1] asking, [2] the wrapper, [3] who called it. The wallet's own script asking its provider is not the app.
    const stack = new Error().stack;
    if (typeof stack === "string" && stack.split("\n")[3]?.includes("chrome-extension://")) return undefined;
    if (key) going.add(key);
    const id = ++next;
    tell({ type: "ask", doc, id, method, params: plain(params) });
    return (r) => {
      if (key) going.delete(key);
      tell("error" in r ? { type: "answer", doc, id, error: errorOf(r.error) } : { type: "answer", doc, id, result: plain(r.result) });
    };
  }

  /** Calls the provider, as the one call it is. */
  function through(settle: Settle | undefined, call: () => unknown): unknown {
    const was = inside;
    inside = true;
    let value: unknown;
    try {
      value = call();
    } catch (error) {
      settle?.({ error });
      throw error;
    } finally {
      inside = was;
    }
    if (!settle) return value;
    if (!value || typeof (value as PromiseLike<unknown>).then !== "function") {
      settle({ result: value });
      return value;
    }
    // A promise of our own, so a rejection the app leaves unhandled stays unhandled.
    return new Promise((resolve, reject) =>
      (value as PromiseLike<unknown>).then(
        (result) => (settle({ result }), resolve(result)),
        (error) => (settle({ error }), reject(error)),
      ),
    );
  }

  /** A node-style callback that tells the answer too. */
  const answering = (settle: Settle | undefined, cb: unknown) =>
    !settle || typeof cb !== "function"
      ? cb
      : (err: unknown, res?: { result?: unknown; error?: unknown }) => {
          settle(err ? { error: err } : res?.error ? { error: res.error } : { result: res?.result });
          return (cb as Fn)(err, res);
        };

  const ours = new WeakSet<object>();
  const wrap = (fn: Fn): Fn => (ours.add(fn), fn);

  /** The wrappers for what a provider has. `self` is the provider they call when they are reached through a proxy of ours. */
  function wrappers(p: Provider, self?: Provider): Map<string, Fn> {
    const out = new Map<string, Fn>();
    const orig = (name: string) => (typeof p[name] === "function" && !ours.has(p[name] as object) ? (p[name] as Fn) : undefined);
    const request = orig("request");
    if (request)
      out.set("request", wrap(function (this: unknown, ...args) {
        const a = args[0] as { method?: unknown; params?: unknown } | undefined;
        return through(asking(a?.method, a?.params, a), () => request.apply(self ?? this, args));
      }));
    const enable = orig("enable");
    if (enable) out.set("enable", wrap(function (this: unknown, ...args) {
      return through(asking("eth_requestAccounts", undefined, undefined), () => enable.apply(self ?? this, args));
    }));
    const send = orig("send");
    if (send)
      out.set("send", wrap(function (this: unknown, ...args) {
        const [first, second] = args;
        if (typeof first === "string") return through(asking(first, second, undefined), () => send.apply(self ?? this, args));
        const payload = first as { method?: unknown; params?: unknown } | undefined;
        const settle = asking(payload?.method, payload?.params, payload);
        if (typeof second === "function") return through(undefined, () => send.apply(self ?? this, [first, answering(settle, second)]));
        // The old synchronous form answers with the whole JSON-RPC response.
        const res = through(undefined, () => send.apply(self ?? this, args)) as { result?: unknown } | undefined;
        settle?.({ result: res?.result });
        return res;
      }));
    const sendAsync = orig("sendAsync");
    if (sendAsync)
      out.set("sendAsync", wrap(function (this: unknown, ...args) {
        const payload = args[0] as { method?: unknown; params?: unknown } | undefined;
        const settle = asking(payload?.method, payload?.params, payload);
        return through(undefined, () => sendAsync.apply(self ?? this, [args[0], answering(settle, args[1]), ...args.slice(2)]));
      }));
    return out;
  }

  /** A provider whose methods can't be replaced, seen through an object of ours that has the wrappers. */
  function proxyOf(p: Provider): object {
    const wrapped = wrappers(p, p);
    const bound = new Map<PropertyKey, unknown>();
    return new Proxy({}, {
      get(_, k) {
        if (typeof k === "string" && wrapped.has(k)) return wrapped.get(k);
        const v = Reflect.get(p, k);
        if (typeof v !== "function") return v;
        if (!bound.has(k)) bound.set(k, (v as Fn).bind(p));
        return bound.get(k);
      },
      has: (_, k) => k in p,
      set: (_, k, v) => Reflect.set(p, k, v),
      getPrototypeOf: () => Object.getPrototypeOf(p),
    });
  }

  let probed = false;
  /** What the page should get for this provider: itself with our wrappers in place, or a proxy of ours. */
  const seen = new WeakMap<object, unknown>();
  function tap(p: unknown): unknown {
    if (!p || typeof p !== "object") return p;
    if (ours.has(p)) return p;
    if (seen.has(p)) return seen.get(p);
    const provider = p as Provider;
    let inPlace = true;
    for (const [name, fn] of wrappers(provider)) {
      try {
        provider[name] = fn;
      } catch {
        /* frozen, or not writable */
      }
      if (provider[name] !== fn) inPlace = false;
    }
    const out = inPlace ? p : proxyOf(provider);
    seen.set(p, out);
    ours.add(out as object);
    const on = provider.on;
    if (typeof on === "function") {
      // Some wallets (Coinbase Wallet) send the chain id as a number.
      on.call(p, "chainChanged", (chainId: unknown) =>
        typeof chainId === "string" ? tell({ type: "state", chainId }) : typeof chainId === "number" && tell({ type: "state", chainId: `0x${chainId.toString(16)}` }),
      );
      on.call(p, "accountsChanged", (accounts: unknown) => Array.isArray(accounts) && tell({ type: "state", accounts: plain(accounts) as unknown[] }));
    }
    // Where the provider is as the document starts, asked past our wrappers so it isn't taken for the app asking.
    const request = (out as Provider).request;
    if (main && !probed && typeof request === "function") {
      probed = true;
      const ask = (method: string) => {
        const args = { method };
        going.add(args);
        inside = true;
        try {
          return Promise.resolve((request as Fn).call(out, args)).finally(() => going.delete(args));
        } finally {
          inside = false;
        }
      };
      void ask("eth_chainId").then((chainId) => typeof chainId === "string" && tell({ type: "state", chainId }), () => {});
      void ask("eth_accounts").then((accounts) => Array.isArray(accounts) && tell({ type: "state", accounts: plain(accounts) as unknown[] }), () => {});
    }
    return out;
  }

  // EIP-6963: a provider that needed a proxy is announced again with it, and the announcement without it goes no further.
  const ourEvents = new WeakSet<Event>();
  window.addEventListener(
    "eip6963:announceProvider",
    (ev) => {
      if (ourEvents.has(ev)) return;
      const detail = (ev as CustomEvent<{ info?: unknown; provider?: unknown } | undefined>).detail;
      const out = tap(detail?.provider);
      if (out === detail?.provider) return;
      ev.stopImmediatePropagation();
      const again = new CustomEvent(ev.type, { detail: Object.freeze({ ...detail, provider: out }) });
      ourEvents.add(again);
      window.dispatchEvent(again);
    },
    true,
  );

  // window.ethereum: wrapped now if it is there, else when a wallet sets it.
  const check = () => {
    const p = w.ethereum;
    const out = tap(p);
    if (out === p) return;
    try {
      w.ethereum = out;
    } catch {
      /* not writable */
    }
    if (w.ethereum !== out) {
      try {
        Object.defineProperty(window, "ethereum", { value: out, configurable: true, writable: true, enumerable: true });
      } catch {
        /* not configurable: the app gets it as the wallet left it */
      }
    }
  };
  // A wallet may define window.ethereum rather than set it, past the setter below, and so that nothing can
  // replace it after: it is defined with the provider tapped.
  const define = Object.defineProperty;
  Object.defineProperty = function <T>(target: T, key: PropertyKey, desc: PropertyDescriptor & ThisType<unknown>): T {
    if (target === window && key === "ethereum" && desc) {
      const get = desc.get;
      if (get) desc = { ...desc, get: function (this: unknown) { return tap(get.call(this)); } };
      else if ("value" in desc) desc = { ...desc, value: tap(desc.value) };
    }
    return define(target, key, desc);
  };
  if (Object.getOwnPropertyDescriptor(window, "ethereum")) check();
  else {
    let current: unknown;
    Object.defineProperty(window, "ethereum", { configurable: true, enumerable: true, get: () => current, set: (v) => void (current = tap(v)) });
  }
  window.addEventListener("ethereum#initialized", check);
  document.addEventListener("DOMContentLoaded", check);
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  watchClicks((label) => tell({ type: "click", label }));
}

/** Source for context.addInitScript. */
export function tapInitScript(): string {
  return `(() => { const __name = (f) => f; (${tapProviders.toString()})(${JSON.stringify(TAP_BINDING)}, ${watchClicks.toString()}); })();`;
}
