import { execFile } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { launchContext } from "../../src/browser/launch.js";
import { buildCache, extensionIdOf, readCrx, unpacked, type Build } from "../../src/wallet/extension/build.js";

const run = promisify(execFile);
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const ENV = ["DAPPDRILL_CACHE", "DAPPDRILL_WALLET_BUILDS", "DAPPDRILL_HEADLESS", "DAPPDRILL_CHANNEL", "DAPPDRILL_STEALTH", "DAPPDRILL_BACKGROUND"] as const;

let dir: string;
let zip: Buffer;
let saved: Partial<Record<(typeof ENV)[number], string>>;

/** A protobuf length-delimited field. */
function field(no: number, bytes: Buffer): Buffer {
  const varint = (n: number) => {
    const out: number[] = [];
    for (; n >= 0x80; n = Math.floor(n / 128)) out.push((n & 0x7f) | 0x80);
    out.push(n);
    return Buffer.from(out);
  };
  return Buffer.concat([varint(no * 8 + 2), varint(bytes.length), bytes]);
}

const publicKey = () => generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "der" });

/** A CRX3 file as the Chrome Web Store serves one: the store's key first, then the extension's own, and the id made from the latter. */
function crx(key: Buffer): Buffer {
  const proof = (k: Buffer) => field(2, Buffer.concat([field(1, k), field(2, Buffer.from("not checked"))]));
  const id = createHash("sha256").update(key).digest().subarray(0, 16);
  const header = Buffer.concat([proof(publicKey()), proof(key), field(10000, field(1, id))]);
  const head = Buffer.alloc(12);
  head.write("Cr24", 0, "latin1");
  head.writeUInt32LE(3, 4);
  head.writeUInt32LE(header.length, 8);
  return Buffer.concat([head, header, zip]);
}

const build = (version: string, file: Buffer, format: Build["format"], name = `test-wallet-${version}.${format}`): Build => ({
  version,
  url: `https://wallet-builds.invalid/${name}`,
  sha256: sha256(file),
  format,
});

beforeAll(async () => {
  saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
  for (const k of ENV) delete process.env[k];
  dir = await mkdtemp(path.join(os.tmpdir(), "dappdrill-builds-"));
  process.env.DAPPDRILL_CACHE = path.join(dir, "cache");
  const src = path.join(dir, "src");
  await mkdir(src);
  await writeFile(path.join(src, "manifest.json"), JSON.stringify({ manifest_version: 3, name: "Test wallet", version: "1.0.0", background: { service_worker: "sw.js" } }));
  await writeFile(path.join(src, "sw.js"), "");
  await run("zip", ["-q", "-r", path.join(dir, "ext.zip"), "."], { cwd: src });
  zip = await readFile(path.join(dir, "ext.zip"));
});

afterAll(async () => {
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  await rm(dir, { recursive: true, force: true });
});

describe("a crx build", () => {
  it("reads the CRX3 header: the extension's own key, the one its id is made from", () => {
    const key = publicKey();
    const read = readCrx(crx(key));
    expect(read.key.equals(key)).toBe(true);
    expect(read.id).toMatch(/^[a-p]{32}$/);
    expect(read.id).toBe(extensionIdOf(key));
    expect(read.zip.equals(zip)).toBe(true);
    expect(() => readCrx(zip)).toThrow("Not a CRX3 file.");
  });

  it("is unpacked with its key in the manifest, and Chromium gives it the id the key makes", async () => {
    const key = publicKey();
    const file = crx(key);
    const pin = build("1.0.0", file, "crx");
    const builds = path.join(dir, "folder");
    await mkdir(builds, { recursive: true });
    await writeFile(path.join(builds, path.basename(pin.url)), file);
    process.env.DAPPDRILL_WALLET_BUILDS = builds;

    // The official source can't be reached: the folder is tried first.
    const at = await unpacked("testwallet", pin);
    const manifest = JSON.parse(await readFile(path.join(at, "manifest.json"), "utf8"));
    expect(manifest.key).toBe(key.toString("base64"));
    expect(at).toBe(path.join(buildCache("testwallet", pin), "extension"));

    const profileDir = await mkdtemp(path.join(os.tmpdir(), "dappdrill-crx-profile-"));
    const { context, close } = await launchContext(true, {}, { path: at, profileDir, carried: false });
    try {
      const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker", { timeout: 30_000 }));
      expect(new URL(worker.url()).host).toBe(extensionIdOf(key));
    } finally {
      await close();
      await rm(profileDir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("a pinned build", () => {
  let server: Server;
  let prefix: string;
  const served = new Map<string, Buffer>();

  beforeAll(async () => {
    server = createServer((req, res) => {
      const body = served.get(req.url ?? "");
      res.writeHead(body ? 200 : 404).end(body);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    prefix = `http://127.0.0.1:${(server.address() as AddressInfo).port}/builds`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  it("comes from a URL prefix in DAPPDRILL_WALLET_BUILDS, and a zip is unpacked as it is", async () => {
    const pin = build("2.0.0", zip, "zip");
    served.set(`/builds/${path.basename(pin.url)}`, zip);
    process.env.DAPPDRILL_WALLET_BUILDS = `${prefix}/`;
    const at = await unpacked("testwallet", pin);
    expect(JSON.parse(await readFile(path.join(at, "manifest.json"), "utf8")).key).toBeUndefined();
  });

  it("is refused when its bytes are not the ones pinned", async () => {
    const pin = { ...build("3.0.0", zip, "zip"), sha256: "0".repeat(64) };
    served.set(`/builds/${path.basename(pin.url)}`, zip);
    process.env.DAPPDRILL_WALLET_BUILDS = prefix;
    await expect(unpacked("testwallet", pin)).rejects.toThrow(`The testwallet build fetched from DAPPDRILL_WALLET_BUILDS (${prefix}) is not the one pinned (3.0.0): its sha256 is ${sha256(zip)}.`);
    // Nothing was kept of it.
    await expect(access(path.join(buildCache("testwallet", pin), path.basename(pin.url)))).rejects.toThrow();
  });

  it("is fetched again when the file kept in the cache has changed", async () => {
    const pin = build("4.0.0", zip, "zip");
    const kept = path.join(buildCache("testwallet", pin), path.basename(pin.url));
    await mkdir(path.dirname(kept), { recursive: true });
    await writeFile(kept, "not the build");
    await expect(unpacked("testwallet", pin)).rejects.toThrow("was not the one pinned (4.0.0) and has been removed. Run again to fetch it.");
    await expect(access(kept)).rejects.toThrow();

    served.set(`/builds/${path.basename(pin.url)}`, zip);
    process.env.DAPPDRILL_WALLET_BUILDS = prefix;
    await expect(unpacked("testwallet", pin)).resolves.toBe(path.join(buildCache("testwallet", pin), "extension"));
  });

  it("names where it was looked for when nobody has it", async () => {
    const pin = build("5.0.0", zip, "zip");
    process.env.DAPPDRILL_WALLET_BUILDS = path.join(dir, "nothing-here");
    await expect(unpacked("testwallet", pin)).rejects.toThrow(`The testwallet build 5.0.0 could not be fetched from ${pin.url}.`);
  });
});
