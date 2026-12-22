import { createServer, request, type Server } from "node:http";
import { connect, createServer as createTcp, type AddressInfo, type Socket } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { allowInternal, filterProxy, InternalAddressError, isPublicAddress, openFetch, refusalFor } from "../src/index.js";

/** Names these tests look up, and what each answers; a list is one answer per lookup, the last one kept. */
const names = vi.hoisted(() => new Map<string, string[][]>());
vi.mock("node:dns", async (original) => {
  const dns = await original<typeof import("node:dns")>();
  const lookup = (host: string, options: object, done: (err: Error | null, found?: { address: string; family: number }[]) => void) => {
    const answers = names.get(host);
    if (!answers) return (dns.lookup as unknown as (...args: unknown[]) => void)(host, options, done);
    const now = answers.length > 1 ? answers.shift()! : answers[0]!;
    setImmediate(() =>
      done(
        null,
        now.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })),
      ),
    );
  };
  return { ...dns, lookup, default: { ...dns, lookup } };
});
vi.mock("node:dns/promises", async (original) => {
  const dns = await original<typeof import("node:dns/promises")>();
  const fail = (code: string) => Object.assign(new Error(code), { code });
  /** The name server: IPv4 is asked for first, and a question about IPv6 is about the same answer. */
  class Resolver {
    private last = new Map<string, string[]>();
    async resolve4(host: string) {
      const answers = names.get(host);
      if (!answers) throw fail("ENOTFOUND");
      const now = answers.length > 1 ? answers.shift()! : answers[0]!;
      if (now[0]?.startsWith("ESERV")) throw fail(now[0]);
      this.last.set(host, now);
      return this.of(now, false);
    }
    async resolve6(host: string) {
      return this.of(this.last.get(host)!, true);
    }
    private of(found: string[], six: boolean) {
      if (!found.length) return []; // points at another name, which has no address
      const kind = found.filter((a) => a.includes(":") === six);
      if (!kind.length) throw fail("ENODATA");
      return kind;
    }
  }
  return { ...dns, Resolver };
});

/** Something inside the network: it counts who got to it. */
let inside: Server;
let port: number;
let reached = 0;

beforeAll(async () => {
  inside = createServer((_req, res) => {
    reached++;
    res.end("secret");
  });
  await new Promise<void>((r) => inside.listen(0, "127.0.0.1", r));
  port = (inside.address() as AddressInfo).port;
});
afterAll(() => void inside.close());
afterEach(() => {
  allowInternal(false);
  names.clear();
  reached = 0;
});
allowInternal(false);

describe("isPublicAddress", () => {
  it.each(["1.1.1.1", "8.8.8.8", "172.15.255.255", "172.32.0.1", "100.63.255.255", "100.128.0.1", "169.253.1.1", "2606:4700:4700::1111", "2a00:1450:4001:81b::200e"])("takes %s", (ip) => expect(isPublicAddress(ip)).toBe(true));
  it.each([
    "0.0.0.0",
    "10.1.2.3",
    "100.64.0.1",
    "100.100.100.200",
    "127.0.0.1",
    "127.9.9.9",
    "169.254.169.254",
    "169.254.170.2",
    "172.16.0.1",
    "172.20.0.2",
    "172.31.255.255",
    "192.168.1.1",
    "192.0.0.192",
    "198.18.0.1",
    "224.0.0.1",
    "255.255.255.255",
    "168.63.129.16",
    "::",
    "::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:8.8.8.8",
    "::127.0.0.1",
    "64:ff9b::a9fe:a9fe",
    "2002:7f00:1::",
    "2001:0:1::1",
    "2001:db8::1",
    "fc00::1",
    "fd00:ec2::254",
    "fe80::1",
    "fe80::1%eth0",
    "ff02::1",
    "localhost",
    "",
    "127.1",
    "2130706433",
  ])("refuses %s", (ip) => expect(isPublicAddress(ip)).toBe(false));
});

describe("openFetch", () => {
  const urls = () => [
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
    `http://2130706433:${port}`,
    `http://0x7f.1:${port}`,
    `http://0177.0.0.1:${port}`,
    `http://127.1:${port}`,
    `http://0:${port}`,
    `http://[::1]:${port}`,
    `http://[::ffff:127.0.0.1]:${port}`,
  ];

  it("refuses this machine however it is written", async () => {
    for (const url of urls()) await expect(openFetch(url), url).rejects.toBeInstanceOf(InternalAddressError);
    expect(reached).toBe(0);
  });

  it("refuses a name that leads inside", async () => {
    names.set("evil.example", [["127.0.0.1"]]);
    await expect(openFetch(`http://evil.example:${port}`)).rejects.toBeInstanceOf(InternalAddressError);
    expect(reached).toBe(0);
  });

  it("opens them where internal addresses are allowed", async () => {
    allowInternal();
    const res = await openFetch(`http://127.0.0.1:${port}/a`);
    expect(await res.text()).toBe("secret");
    expect(res.url).toBe(`http://127.0.0.1:${port}/a`);
  });
});

describe("refusalFor", () => {
  it("says why in a sentence, and passes what is public or can't be looked up", async () => {
    names.set("inside.example", [["10.0.0.5"]]);
    names.set("outside.example", [["1.1.1.1"]]);
    names.set("both.example", [["10.0.0.5", "1.1.1.1"]]);
    names.set("six.example", [["2606:4700:4700::1111"]]);
    names.set("six-inside.example", [["fd00::5"]]);
    names.set("four-inside.example", [["10.0.0.5", "2606:4700:4700::1111"]]);
    expect(await refusalFor("http://169.254.169.254/latest")).toContain("169.254.169.254 is an address inside a private network");
    expect(await refusalFor("http://[fd00:ec2::254]/")).toContain("private network");
    expect(await refusalFor("https://inside.example")).toContain("inside.example");
    expect(await refusalFor("https://six-inside.example")).toContain("six-inside.example");
    for (const host of ["localhost", "LOCALHOST", "app.localhost", "localhost."]) expect(await refusalFor(`http://${host}:5173`), host).toContain("private network");
    expect(await refusalFor("https://six.example")).toBeUndefined();
    expect(await refusalFor("https://four-inside.example")).toBeUndefined();
    expect(await refusalFor("file:///etc/passwd")).toContain("http");
    expect(await refusalFor("https://outside.example/x")).toBeUndefined();
    expect(await refusalFor("https://both.example/x")).toBeUndefined();
    expect(await refusalFor("https://no-such-name.invalid")).toBeUndefined();
    allowInternal();
    expect(await refusalFor("http://localhost:5173")).toBeUndefined();
  });
});

/** What the proxy answers to a plain http request for `url`. */
const through = async (url: string, proxy: string) => {
  const at = new URL(proxy);
  return new Promise<{ status?: number; body?: string; dropped?: boolean }>((resolve) => {
    const req = request({ host: at.hostname, port: at.port, path: url, headers: { host: new URL(url).host }, maxHeaderSize: 64 * 1024 }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d)).on("end", () => resolve({ status: res.statusCode!, body }));
    });
    req.on("error", () => resolve({ dropped: true })).end();
  });
};

/** A site that answers as `on` says, down to the byte. */
const tcp = async (on: (socket: Socket) => void, allowHalfOpen = false) => {
  const server = createTcp({ allowHalfOpen }, (socket) => {
    socket.on("error", () => {});
    on(socket);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { port: (server.address() as AddressInfo).port, close: () => void server.close() };
};

/** What the proxy answers to CONNECT, and what comes back through the tunnel for a request sent into it. */
const tunnelTo = (target: string, proxy: string) =>
  new Promise<string>((resolve, reject) => {
    const at = new URL(proxy);
    let got = "";
    const socket: Socket = connect(Number(at.port), at.hostname, () => socket.write(`CONNECT ${target} HTTP/1.1\r\nhost: ${target}\r\n\r\n`));
    socket.on("data", (d) => {
      if (!got && String(d).includes(" 200 ")) socket.write("GET / HTTP/1.1\r\nhost: x\r\nconnection: close\r\n\r\n");
      got += d;
    });
    socket.on("close", () => resolve(got)).on("error", reject);
  });

describe("filterProxy", () => {
  it("refuses what is inside, over http and through a tunnel", async () => {
    const proxy = await filterProxy();
    names.set("evil.example", [["127.0.0.1"]]);
    for (const host of ["127.0.0.1", "localhost", "evil.example", "[::1]", "127.1"]) {
      expect(await through(`http://${host}:${port}/`, proxy), host).toEqual({ dropped: true });
      expect(await tunnelTo(`${host}:${port}`, proxy), host).toMatch(/^HTTP\/1\.1 (403|502) /);
    }
    expect(reached).toBe(0);
  });

  it("checks the address it connects to, not one looked up before", async () => {
    const proxy = await filterProxy();
    names.set("rebind.example", [["1.1.1.1"], ["127.0.0.1"]]);
    expect(await refusalFor(`http://rebind.example:${port}`)).toBeUndefined();
    expect(await through(`http://rebind.example:${port}/`, proxy)).toEqual({ dropped: true });
    expect(reached).toBe(0);
  });

  it("carries both kinds of request, and says when an address doesn't answer", async () => {
    const proxy = await filterProxy();
    allowInternal();
    expect(await through(`http://127.0.0.1:${port}/`, proxy)).toEqual({ status: 200, body: "secret" });
    expect(await tunnelTo(`127.0.0.1:${port}`, proxy)).toContain("secret");
    expect(await through("http://127.0.0.1:1/", proxy)).toEqual({ dropped: true });
    expect(await tunnelTo("127.0.0.1:1", proxy)).toMatch(/^HTTP\/1\.1 502 /);
    expect(await tunnelTo("nonsense", proxy)).toMatch(/^HTTP\/1\.1 502 /);
  });

  it("outlives a name that points at one with no address, and asks again when a name server only says not now", async () => {
    const proxy = await filterProxy();
    names.set("nowhere.example", [[]]);
    expect(await through("http://nowhere.example/", proxy)).toEqual({ dropped: true });
    expect(await tunnelTo("nowhere.example:443", proxy)).toMatch(/^HTTP\/1\.1 502 /);
    await expect(openFetch("http://nowhere.example/")).rejects.toThrow();
    expect(await refusalFor("http://nowhere.example/")).toBeUndefined();
    names.set("shaky.example", [["ESERVFAIL"], ["10.0.0.5"]]);
    expect(await refusalFor("http://shaky.example/")).toContain("private network");
  });

  it("passes on what a browser takes as it would take it", async () => {
    const proxy = await filterProxy();
    allowInternal();
    const at = new URL(proxy);
    // The bytes as they come, with what the site sent for each.
    let seen = "";
    const raw = async (answer: string, asked = "GET", path = "/") => {
      const site = await tcp((socket) => socket.once("data", (d) => ((seen = String(d)), socket.end(answer, "latin1"))));
      const got = await new Promise<string>((resolve, reject) => {
        let text = "";
        const socket = connect(Number(at.port), at.hostname, () => socket.write(`${asked} http://127.0.0.1:${site.port}${path} HTTP/1.1\r\nhost: x\r\n\r\n`));
        socket
          .on("data", (d) => (text += d.toString("latin1")))
          .on("close", () => resolve(text))
          .on("error", reject);
      });
      site.close();
      return got;
    };
    await raw("HTTP/1.1 204 No Content\r\n\r\n", "GET", "/a?");
    expect(seen).toMatch(/^GET \/a\? HTTP\/1\.1\r\n[\s\S]*connection: keep-alive\r\n/);
    const cafe = Buffer.from("/café").toString("latin1");
    expect(await raw(`HTTP/1.1 302 Found\r\nlocation: ${cafe}\r\ncontent-length: 2\r\n\r\nhi`)).toContain(`location: ${cafe}\r\n`);
    expect(await raw("HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\nhiEXTRA")).toMatch(/\r\n\r\nhi$/);
    expect(await raw("HTTP/1.1 200 OK\ncontent-length: 2\n\nhi")).toMatch(/\r\n\r\nhi$/);
    expect(await raw("HTTP/1.1 200 OK\r\ntransfer-encoding: chunked\r\ncontent-length: 9\r\n\r\n2\r\nhi\r\n0\r\n\r\n")).toMatch(/\r\n\r\n2\r\nhi\r\n0\r\n\r\n$/);
    expect(await raw("HTTP/1.1 200 OK\r\ntransfer-encoding: identity\r\n\r\nhi")).toContain("hi");
    for (const [answer, asked] of [
      ["HTTP/1.1 204 No Content\r\n\r\n"],
      ["HTTP/1.1 304 Not Modified\r\netag: a\r\n\r\n"],
      ["HTTP/1.1 200 OK\r\ncontent-length: 5\r\n\r\n", "HEAD"],
      ["HTTP/1.1 200 OK\r\ntrailer: x-sum\r\ntransfer-encoding: chunked\r\n\r\n", "HEAD"],
    ] as const)
      expect(await raw(answer, asked)).toMatch(/^HTTP\/1\.1 (200|204|304) [\s\S]*\r\n\r\n$/);
  });

  it("hands over an answer that comes before the whole upload is read", async () => {
    const proxy = await filterProxy();
    allowInternal();
    const site = await tcp((socket) => socket.once("data", () => (socket.write("HTTP/1.1 413 Too Large\r\ncontent-length: 2\r\n\r\nno"), socket.resume())));
    const at = new URL(proxy);
    const body = Buffer.alloc(20 * 1024 * 1024);
    const t0 = Date.now();
    // Sends all of it before it looks at the answer, as a browser does.
    const got = await new Promise<string>((resolve, reject) => {
      let text = "";
      const socket = connect(Number(at.port), at.hostname, () => {
        socket.write(`POST http://127.0.0.1:${site.port}/ HTTP/1.1\r\nhost: x\r\ncontent-length: ${body.length}\r\n\r\n`);
        socket.write(body, () => socket.on("data", (d) => (text += d)));
      });
      socket.on("close", () => resolve(text)).on("error", reject);
    });
    expect(got).toMatch(/^HTTP\/1\.1 413 [\s\S]*no$/);
    expect(Date.now() - t0).toBeLessThan(4000);
    site.close();
  }, 15_000);

  it("greets an operator's https proxy by the proxy's own name", async () => {
    let hello = "";
    const operator = await tcp((socket) => socket.once("data", (d) => ((hello = d.toString("latin1")), socket.destroy())));
    names.set("app.example", [["1.1.1.1"]]);
    const proxy = await filterProxy(`https://localhost:${operator.port}`);
    expect(await tunnelTo("app.example:443", proxy)).toMatch(/^HTTP\/1\.1 502 /);
    expect(hello).toContain("localhost");
    expect(hello).not.toContain("app.example");
    operator.close();
  });

  it("outlives whatever a site answers", async () => {
    const proxy = await filterProxy();
    allowInternal();
    const answers = [
      "HTTP/1.1 200 O\x01K\r\ncontent-length: 2\r\n\r\nhi",
      "HTTP/1.1 200 OK\r\nx: a\x01b\r\ncontent-length: 2\r\n\r\nhi",
      "HTTP/1.1 099 X\r\ncontent-length: 0\r\n\r\n",
      "nonsense",
      "",
      `HTTP/1.1 200 OK\r\nset-cookie: a=${"x".repeat(20_000)}\r\ncontent-length: 2\r\n\r\nhi`,
    ];
    const got: unknown[] = [];
    for (const answer of answers) {
      const site = await tcp((socket) => socket.once("data", () => socket.end(answer, "latin1")));
      got.push((await through(`http://127.0.0.1:${site.port}/`, proxy)).body);
      site.close();
    }
    expect(got).toEqual(["hi", undefined, undefined, undefined, undefined, "hi"]);
    expect(await through(`http://127.0.0.1:${port}/`, proxy)).toEqual({ status: 200, body: "secret" });
  });

  it("gives every request a connection of its own, and the headers of an answer before its body", async () => {
    const proxy = await filterProxy();
    allowInternal();
    let joined = 0;
    // Drops a connection used twice, as a site does with one it has just closed.
    const site = await tcp((socket) => {
      joined++;
      let asked = 0;
      socket.on("data", () => (asked++ ? socket.destroy() : socket.write("HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\nhi")));
    });
    for (let i = 0; i < 4; i++) expect((await through(`http://127.0.0.1:${site.port}/`, proxy)).body).toBe("hi");
    expect(joined).toBe(4);
    site.close();

    const slow = await tcp((socket) => socket.once("data", () => socket.write("HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\n\r\n")));
    const at = new URL(proxy);
    const status = await new Promise<number>((resolve, reject) => {
      const req = request({ host: at.hostname, port: at.port, path: `http://127.0.0.1:${slow.port}/` }, (res) => {
        resolve(res.statusCode!);
        req.destroy();
      });
      req.on("error", reject).end();
    });
    expect(status).toBe(200);
    slow.close();
  });

  it("loses nothing of an answer a slow reader is still taking when the site closes", async () => {
    const proxy = await filterProxy();
    allowInternal();
    const size = 4 * 1024 * 1024;
    const site = await tcp((socket) => (socket.once("data", () => socket.end(Buffer.alloc(size, "x"))), socket.resume()), true);
    const at = new URL(proxy);
    const got = await new Promise<number>((resolve, reject) => {
      let n = 0;
      let open = false;
      const socket = connect(Number(at.port), at.hostname, () => socket.write(`CONNECT 127.0.0.1:${site.port} HTTP/1.1\r\n\r\n`));
      socket.on("data", (d) => {
        if (!open) {
          open = true;
          n -= String(d).indexOf("\r\n\r\n") + 4;
          socket.write("go");
        }
        n += d.length;
        // Still talking after the site has said all it will, as HTTP/2 does.
        socket.write("more");
        socket.pause();
        setTimeout(() => socket.resume(), 2);
      });
      socket.on("close", () => resolve(n)).on("error", reject);
    });
    expect(got).toBe(size);
    site.close();
  });

  it("lets go of a tunnel when the browser is gone, though the site keeps its end open", async () => {
    const proxy = await filterProxy();
    allowInternal();
    // Takes the end of the browser's side, and never ends its own.
    const site = await tcp((socket) => socket.resume(), true);
    const at = new URL(proxy);
    const socket: Socket = connect(Number(at.port), at.hostname, () => socket.write(`CONNECT 127.0.0.1:${site.port} HTTP/1.1\r\n\r\n`));
    socket.once("data", () => socket.end());
    await new Promise((r) => socket.on("close", r));
    site.close();
  }, 10_000);

  it("goes on through an operator's proxy with its login, after the check", async () => {
    const asked: string[] = [];
    const up = createServer((req, res) => {
      asked.push(`${req.method} ${req.url} ${req.headers["proxy-authorization"]}`);
      res.end("from upstream");
    });
    up.on("connect", (req, socket) => {
      asked.push(`${req.method} ${req.url} ${req.headers["proxy-authorization"]}`);
      const far = connect(port, "127.0.0.1", () => {
        socket.write("HTTP/1.1 200 OK\r\n\r\n");
        far.pipe(socket).pipe(far);
      });
      far.on("error", () => socket.destroy());
      socket.on("error", () => far.destroy());
    });
    await new Promise<void>((r) => up.listen(0, "127.0.0.1", r));
    const proxy = await filterProxy(`http://u:p%40ss@127.0.0.1:${(up.address() as AddressInfo).port}`);
    const login = `Basic ${Buffer.from("u:p@ss").toString("base64")}`;
    names.set("app.example", [["1.1.1.1"]]);

    expect((await through("http://app.example/x?y=1", proxy)).body).toBe("from upstream");
    expect(await tunnelTo("app.example:443", proxy)).toContain("secret");
    expect(asked).toEqual([`GET http://app.example/x?y=1 ${login}`, `CONNECT app.example:443 ${login}`]);

    expect(await through("http://10.0.0.1/", proxy)).toEqual({ dropped: true });
    expect(await tunnelTo("169.254.169.254:80", proxy)).toMatch(/^HTTP\/1\.1 403 /);
    expect(asked).toHaveLength(2);
    up.close();
    await expect(filterProxy("socks5://1.2.3.4:1080")).rejects.toThrow(/http/);
  });
});
