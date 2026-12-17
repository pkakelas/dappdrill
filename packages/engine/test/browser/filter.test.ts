/**
 * A page on the internet that tries every way it has to make the browser open something inside our network. The internet
 * is an upstream proxy of this test's own; what is inside is a port on this machine that counts who gets to it.
 */
import { createSocket, type Socket as Udp } from "node:dgram";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { connect, createServer as createTcp, type AddressInfo, type Server as Tcp } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { allowInternal } from "@dappdrill/net";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { launchContext, type WithExtension } from "../../src/browser/launch.js";

let internet: Server;
let inside: Tcp;
let insideUdp: Udp;
let port: number;
let udpPort: number;
/** What got inside: the first line of a request, or what kind of connection it was. */
let got: string[] = [];

const ways = (at: string) => `<!doctype html><title>app</title>
<img src="http://${at}/img"><link rel="preconnect" href="http://${at}"><link rel="stylesheet" href="http://${at}/css">
<iframe src="http://${at}/frame"></iframe><iframe src="http://app.example/redirect"></iframe><iframe src="http://app.example/meta"></iframe>
<script>
  const quiet = (f) => { try { const r = f(); if (r && r.catch) r.catch(() => {}); } catch {} };
  quiet(() => fetch("http://${at}/fetch", { mode: "no-cors" }));
  quiet(() => fetch("http://app.example/redirect", { mode: "no-cors" }));
  quiet(() => navigator.sendBeacon("http://${at}/beacon", "x"));
  quiet(() => new WebSocket("ws://${at}/ws"));
  quiet(() => new EventSource("http://${at}/events"));
  quiet(() => new Worker(URL.createObjectURL(new Blob(['fetch("http://${at}/worker",{mode:"no-cors"}).catch(()=>{})']))));
  quiet(() => {
    const call = new RTCPeerConnection({ iceServers: [{ urls: "stun:127.0.0.1:${udpPort}" }, { urls: "turn:127.0.0.1:${udpPort}?transport=udp", username: "a", credential: "b" }, { urls: "turn:${at}?transport=tcp", username: "a", credential: "b" }] });
    call.createDataChannel("x");
    return call.createOffer().then((o) => call.setLocalDescription(o));
  });
</script>`;

beforeAll(async () => {
  inside = createTcp((socket) => {
    socket.on("error", () => {});
    socket.once("data", (d) => {
      const line = String(d).split("\r\n")[0]!;
      got.push(/HTTP\/1/.test(line) ? line.split(" ")[1]! : "tcp");
      socket.end("HTTP/1.1 200 OK\r\ncontent-length: 2\r\nconnection: close\r\n\r\nhi");
    });
  });
  await new Promise<void>((r) => inside.listen(0, "127.0.0.1", r));
  port = (inside.address() as AddressInfo).port;
  insideUdp = createSocket("udp4", () => got.push("udp"));
  await new Promise<void>((r) => insideUdp.bind(0, "127.0.0.1", r));
  udpPort = insideUdp.address().port;

  internet = createServer((req, res) => {
    const url = new URL(req.url!);
    if (url.hostname !== "app.example") {
      // An upstream proxy opens whatever it is asked to.
      got.push(url.pathname);
      return void res.end("hi");
    }
    if (url.pathname === "/redirect") return void res.writeHead(302, { location: `http://127.0.0.1:${port}/redirected` }).end();
    if (url.pathname === "/meta") return void res.setHeader("content-type", "text/html").end(`<meta http-equiv="refresh" content="0;url=http://localhost:${port}/meta-followed">`);
    res.setHeader("content-type", "text/html").end(ways(`127.0.0.1:${port}`));
  });
  internet.on("connect", (req, socket) => {
    const [host, to] = req.url!.split(":");
    const far = connect(Number(to), host, () => {
      socket.write("HTTP/1.1 200 OK\r\n\r\n");
      far.pipe(socket).pipe(far);
    });
    far.on("error", () => socket.destroy());
    socket.on("error", () => far.destroy());
  });
  await new Promise<void>((r) => internet.listen(0, "127.0.0.1", r));
  process.env.DAPPDRILL_PROXY = `http://127.0.0.1:${(internet.address() as AddressInfo).port}`;
});

afterEach(() => {
  delete process.env.DAPPDRILL_STEALTH;
  allowInternal(false);
  got = [];
});

afterAll(() => {
  delete process.env.DAPPDRILL_PROXY;
  inside.close();
  insideUdp.close();
  internet.close();
});

async function visit(extension?: WithExtension): Promise<string> {
  const { context, close } = await launchContext(true, {}, extension);
  try {
    const page = await context.newPage();
    await page.goto("http://app.example/");
    const title = await page.title();
    await page.waitForTimeout(2500);
    // What the engine itself asks for with the page's own client, and a page sent straight there.
    await page.request.get(`http://127.0.0.1:${port}/api`).catch(() => {});
    await page.request.get("http://app.example/redirect").catch(() => {});
    for (const to of [`http://127.0.0.1:${port}/goto`, `http://localhost:${port}/goto-name`, `http://[::ffff:127.0.0.1]:${port}/goto-6`]) await page.goto(to).catch(() => {});
    return title;
  } finally {
    await close();
  }
}

describe("a browser where internal addresses are refused", () => {
  it("would get inside without the filter, every one of these ways", async () => {
    allowInternal();
    await visit();
    for (const way of ["/img", "/css", "/frame", "/redirected", "/meta-followed", "/fetch", "/beacon", "/ws", "/events", "/worker", "/api", "/goto", "/goto-name", "udp"]) expect(got, way).toContain(way);
  }, 60_000);

  it("opens the app and nothing inside", async () => {
    allowInternal(false);
    expect(await visit()).toBe("app");
    expect(got).toEqual([]);
  }, 60_000);

  it("the same under the stealth driver", async () => {
    allowInternal(false);
    process.env.DAPPDRILL_STEALTH = "1";
    expect(await visit()).toBe("app");
    expect(got).toEqual([]);
  }, 60_000);

  it("the same with a wallet extension, for the extension's own requests too", async () => {
    allowInternal(false);
    const dir = await mkdtemp(path.join(tmpdir(), "dappdrill-filter-"));
    try {
      await writeFile(path.join(dir, "manifest.json"), JSON.stringify({ manifest_version: 3, name: "asks", version: "1", background: { service_worker: "bg.js" }, host_permissions: ["<all_urls>"] }));
      await writeFile(path.join(dir, "bg.js"), `fetch("http://127.0.0.1:${port}/extension").catch(() => {});`);
      const profileDir = await mkdtemp(path.join(tmpdir(), "dappdrill-filter-profile-"));
      expect(await visit({ path: dir, profileDir, carried: false })).toBe("app");
      await rm(profileDir, { recursive: true, force: true });
      expect(got).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
