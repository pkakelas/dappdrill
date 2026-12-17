/**
 * The proxy a test browser is sent through, so that whatever a page makes it open (a redirect, a frame, a script's
 * request, a web socket) is checked in one place: the browser's own hooks don't see every request, redirects among
 * them. It listens on this machine only and reaches public addresses only. TLS passes through it untouched.
 */
import { createServer, request as httpRequest, type ClientRequest, type IncomingMessage, type RequestOptions, type Server, type ServerResponse } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type AddressInfo, type Socket } from "node:net";
import { bareHost, checkHost, checkLiteral, connectPublic, DIAL, InternalAddressError } from "./address.js";

/** Headers between the browser and this proxy, which go no further. */
const OURS = new Set(["proxy-connection", "proxy-authorization", "connection", "keep-alive"]);

/** [name, value, name, value…] as Node gives them, without ours. */
const passed = (raw: string[], ours = OURS): string[] => raw.filter((_, i) => !ours.has(raw[i - (i % 2)]!.toLowerCase()));

/**
 * An answer's headers for the browser. Node marks where the body ends itself, as some sites do it wrongly. The
 * connection isn't kept: a browser sends a request again when one it used before closes on it, and that could be a second order.
 */
const answered = (a: IncomingMessage): string[] => [...passed(a.rawHeaders, new Set([...OURS, "trailer", "transfer-encoding", ...(a.headers["transfer-encoding"] ? ["content-length"] : [])])), "connection", "close"];

/** For requests made from here. A connection of its own each: one kept open may have been opened unchecked by other code, and a page could leave thousands behind. Lenient about answers, if not quite as a browser is. */
const REQUEST = { agent: false, setHost: false, maxHeaderSize: 256 * 1024, insecureHTTPParser: true } as const;
/** For a tunnel through an upstream: either end may finish first. Node's types don't know a request takes it. */
const HALF_OPEN = { allowHalfOpen: true };
/** How long one end of a tunnel gets to finish once the other has. */
const LINGER_MS = 5000;
/** How long a site may take nothing of what it is sent: the browser isn't read meanwhile, so that it has gone would never be seen. */
const STALLED_MS = 300_000;

const running = new Map<string, Promise<string>>();

/**
 * Where the filter listens, started on first use and kept for as long as the process is. `upstream` is an operator's own
 * proxy (DAPPDRILL_PROXY), which the requests that pass then go out through. It looks names up again for itself, so
 * a name that changes its answer leads into its network at most, never into ours.
 */
export function filterProxy(upstream = ""): Promise<string> {
  let at = running.get(upstream);
  if (!at) {
    at = (async () => listen(serve(upstream ? upstreamFrom(upstream) : undefined)))();
    running.set(upstream, at);
    at.catch(() => running.delete(upstream));
  }
  return at;
}

function listen(server: Server): Promise<string> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
    server.unref();
  });
}

type Upstream = { request: typeof httpRequest; options: RequestOptions; headers: Record<string, string> };

function upstreamFrom(raw: string): Upstream {
  const u = new URL(raw.includes("://") ? raw : `http://${raw}`);
  if (!/^https?:$/.test(u.protocol)) throw new Error(`DAPPDRILL_PROXY has to be an http:// or https:// proxy where internal addresses are refused (this one is ${u.protocol}//).`);
  const login = u.username ? `${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}` : undefined;
  return {
    request: u.protocol === "https:" ? httpsRequest : httpRequest,
    // Its certificate is checked against its own name: Node would take the one in the Host header, the site's.
    options: { host: bareHost(u.hostname), port: u.port || (u.protocol === "https:" ? 443 : 80), ...(u.protocol === "https:" && { servername: isIP(bareHost(u.hostname)) ? "" : u.hostname }) },
    headers: login ? { "proxy-authorization": `Basic ${Buffer.from(login).toString("base64")}` } : {},
  };
}

function serve(upstream?: Upstream): Server {
  const server = createServer({ maxHeaderSize: REQUEST.maxHeaderSize }, (req, res) => void forward(req, res, upstream));
  server.on("connect", (req, socket, head: Buffer) => void tunnel(req, socket as Socket, head, upstream));
  // A browser that closes mid-request is ordinary.
  server.on("clientError", (_err, socket) => socket.destroy());
  return server;
}

/** Plain http: the request is made again from here. */
async function forward(req: IncomingMessage, res: ServerResponse, upstream?: Upstream): Promise<void> {
  // Never with a page of ours: a test would go on and check that one in place of the app's.
  const refuse = () => void res.destroy();
  res.on("error", () => {});
  let out: ClientRequest;
  try {
    const url = new URL(req.url ?? "");
    if (url.protocol !== "http:") throw new Error("not http");
    checkLiteral(url.hostname);
    if (upstream) await checkHost(url.hostname);
    if (res.destroyed) return;
    // Both as lists, so a header sent twice arrives twice. The browser's own Host is among them.
    // The site is asked to keep the connection, or it may close on an upload it answered early, and the answer would be lost.
    const headers = [...passed(req.rawHeaders), "connection", "keep-alive"];
    out = upstream
      ? upstream.request({ ...REQUEST, ...upstream.options, method: req.method, path: url.href, headers: [...headers, ...Object.entries(upstream.headers).flat()] as never })
      : httpRequest({ ...REQUEST, ...DIAL, host: bareHost(url.hostname), port: url.port || 80, method: req.method, path: url.pathname + (url.search || (req.url!.includes("?") ? "?" : "")), headers: headers as never });
  } catch {
    return refuse();
  }
  let answer: IncomingMessage | undefined;
  // Once the answer is all here, what the site still sends is nobody's.
  out.on("error", () => void (answer?.complete || refuse()));
  out.on("response", (a) => {
    answer = a;
    a.on("error", refuse);
    try {
      // Without its status text, which can hold what Node won't write.
      res.writeHead(a.statusCode ?? 502, answered(a));
      // Sends the headers at once: what follows may take its time. flushHeaders would spoil the ones that aren't ASCII.
      res.write(Buffer.alloc(0));
    } catch {
      return refuse();
    }
    a.pipe(res, { end: false });
    // Answered before the whole upload was read: the rest is read here first, as closing on a browser that is still sending would cost it the answer.
    a.on("end", () => {
      req.unpipe(out).resume();
      if (req.complete) res.end();
      else req.once("end", () => res.end());
    });
  });
  // Answered, or the browser gave up (a page left, a request aborted).
  res.on("close", () => out.destroy());
  req.pipe(out);
}

/** https and web sockets: a tunnel to the address, once it is checked. */
async function tunnel(req: IncomingMessage, browser: Socket, head: Buffer, upstream?: Upstream): Promise<void> {
  let gone = false;
  let joined = false;
  browser.on("close", () => (gone = true));
  browser.on("error", () => browser.destroy());
  const refuse = (e: unknown) => browser.end(`HTTP/1.1 ${e instanceof InternalAddressError ? "403 Forbidden" : "502 Bad Gateway"}\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`);
  const join = (far: Socket, first?: Buffer) => {
    if (gone) return void far.destroy();
    joined = true;
    far.setNoDelay(true);
    browser.write("HTTP/1.1 200 Connection established\r\n\r\n");
    if (first?.length) browser.write(first);
    if (head.length) far.write(head);
    far.pipe(browser).pipe(far);
    // What the site sent last may still be on its way to the browser.
    far.on("close", () => browser.destroySoon());
    far.setKeepAlive(true, 60_000);
    far.setTimeout(STALLED_MS, () => void (far.writableNeedDrain && far.destroy()));
    browser.on("close", () => far.destroy());
    for (const end of [browser, far]) end.on("end", () => setTimeout(() => far.destroy(), LINGER_MS).unref());
  };
  try {
    const at = /^(.+):(\d{1,5})$/.exec(req.url ?? "");
    if (!at) throw new Error("no host and port");
    const [host, port] = [at[1]!, Number(at[2])];
    if (!upstream) {
      const far = connectPublic(host, port);
      far.on("error", (e) => (joined ? browser.destroy() : refuse(e)));
      browser.on("close", () => far.destroy());
      far.once("connect", () => join(far));
      return;
    }
    await checkHost(host);
    const ask = upstream.request({ ...REQUEST, ...upstream.options, ...HALF_OPEN, method: "CONNECT", path: `${host}:${port}`, headers: { host: `${host}:${port}`, ...upstream.headers } });
    ask.on("error", refuse);
    browser.on("close", () => ask.destroy());
    ask.on("response", (answer) => refuse(answer.resume()));
    ask.on("connect", (answer, far, first) => {
      far.on("error", () => browser.destroy());
      if (answer.statusCode === 200) return join(far, first);
      far.destroy();
      refuse(answer);
    });
    ask.end();
  } catch (e) {
    refuse(e);
  }
}
