/**
 * A wallet extension's pinned build: fetched once from the wallet's own source (or DAPPDRILL_WALLET_BUILDS, a
 * folder or URL prefix tried first), checked against its sha256, and unpacked into a cache the browser loads
 * it from. Pinned because a driver presses the wallet's own buttons, and those change from build to build.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { access, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

export interface Build {
  version: string;
  /** The official file: a GitHub release, or the Chrome Web Store. */
  url: string;
  sha256: string;
  /** A crx is unpacked with its public key written into the manifest, so the extension keeps the id it has in the store. */
  format: "zip" | "crx";
}

const run = promisify(execFile);
const exists = (file: string) => access(file).then(() => true, () => false);
export const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/** Where a wallet's build is kept between runs: the file as fetched, and the extension unpacked from it. */
export function buildCache(id: string, build: Pick<Build, "version">): string {
  return path.join(process.env.DAPPDRILL_CACHE || path.join(os.homedir(), ".cache", "dappdrill"), `${id}-${build.version}`);
}

const unpacking = new Map<string, Promise<string>>();

/** The folder of the unpacked extension, fetched on first use. */
export function unpacked(id: string, build: Build): Promise<string> {
  const key = buildCache(id, build);
  let going = unpacking.get(key);
  if (!going) {
    going = unpack(id, build).catch((e) => {
      unpacking.delete(key);
      throw e;
    });
    unpacking.set(key, going);
  }
  return going;
}

async function unpack(id: string, build: Build): Promise<string> {
  const cache = buildCache(id, build);
  const dir = path.join(cache, "extension");
  if (await exists(path.join(dir, "manifest.json"))) return dir;
  await mkdir(cache, { recursive: true });
  const file = path.join(cache, path.basename(new URL(build.url).pathname));
  if (!(await exists(file))) {
    await writeFile(file, await fetchBuild(id, build));
  } else if (sha256(await readFile(file)) !== build.sha256) {
    await rm(file, { force: true });
    throw new Error(`The ${id} build kept at ${file} was not the one pinned (${build.version}) and has been removed. Run again to fetch it.`);
  }
  // Unpacked beside its place and moved in whole, so two runs starting together never load half a folder.
  const tmp = `${dir}.${process.pid}.tmp`;
  await rm(tmp, { recursive: true, force: true });
  await mkdir(tmp, { recursive: true });
  if (build.format === "crx") {
    const { key, zip } = readCrx(await readFile(file));
    await writeFile(`${tmp}.zip`, zip);
    await unzip(`${tmp}.zip`, tmp).finally(() => rm(`${tmp}.zip`, { force: true }));
    const manifest = path.join(tmp, "manifest.json");
    const json = JSON.parse((await readFile(manifest, "utf8")).replace(/^﻿/, ""));
    await writeFile(manifest, JSON.stringify({ ...json, key: key.toString("base64") }, null, 2));
  } else {
    await unzip(file, tmp);
  }
  await rename(tmp, dir).catch(async (e) => {
    await rm(tmp, { recursive: true, force: true });
    if (!(await exists(path.join(dir, "manifest.json")))) throw e;
  });
  return dir;
}

async function unzip(file: string, into: string): Promise<void> {
  await run("unzip", ["-q", "-o", file, "-d", into]);
}

/** The build's bytes: from DAPPDRILL_WALLET_BUILDS when it has the file, else from the official source. Checked either way. */
async function fetchBuild(id: string, build: Build): Promise<Buffer> {
  const fromMirror = await fromBuilds(path.basename(new URL(build.url).pathname));
  const bytes = fromMirror ?? (await download(build.url));
  if (!bytes) throw new Error(`The ${id} build ${build.version} could not be fetched from ${build.url}.`);
  const sum = sha256(bytes);
  if (sum !== build.sha256) throw new Error(`The ${id} build fetched from ${fromMirror ? `DAPPDRILL_WALLET_BUILDS (${process.env.DAPPDRILL_WALLET_BUILDS})` : build.url} is not the one pinned (${build.version}): its sha256 is ${sum}.`);
  return bytes;
}

/** A file from DAPPDRILL_WALLET_BUILDS (a folder or URL prefix), when it is set and has it. Not checked yet. */
export async function fromBuilds(name: string): Promise<Buffer | undefined> {
  const mirror = process.env.DAPPDRILL_WALLET_BUILDS?.trim();
  if (!mirror) return undefined;
  return /^https?:\/\//.test(mirror) ? download(`${mirror.replace(/\/$/, "")}/${name}`) : readFile(path.join(mirror, name)).catch(() => undefined);
}

async function download(url: string): Promise<Buffer | undefined> {
  const res = await fetch(url).catch(() => undefined);
  return res?.ok ? Buffer.from(await res.arrayBuffer()) : undefined;
}

/**
 * A CRX3 file: "Cr24", version 3, the length of a protobuf header, the header, then the zip. The header holds
 * the public keys that signed it and, signed with them, the extension's id. The extension's own key is the one
 * the id is made from (the store adds a key of its own).
 */
export function readCrx(bytes: Buffer): { key: Buffer; id: string; zip: Buffer } {
  if (bytes.subarray(0, 4).toString("latin1") !== "Cr24" || bytes.readUInt32LE(4) !== 3) throw new Error("Not a CRX3 file.");
  const size = bytes.readUInt32LE(8);
  const header = fields(bytes.subarray(12, 12 + size));
  // CrxFileHeader: 2 and 3 are the RSA and ECDSA proofs, each { 1: public key, 2: signature }; 10000 the signed data, { 1: crx id }.
  const keys = header.filter((f) => f.no === 2 || f.no === 3).flatMap((f) => fields(f.bytes).filter((g) => g.no === 1).map((g) => g.bytes));
  const signed = header.find((f) => f.no === 10000);
  const crxId = signed && fields(signed.bytes).find((f) => f.no === 1)?.bytes;
  const key = keys.find((k) => crxId && createHash("sha256").update(k).digest().subarray(0, 16).equals(crxId)) ?? keys[0];
  if (!key) throw new Error("The CRX3 file has no public key.");
  return { key, id: extensionIdOf(key), zip: bytes.subarray(12 + size) };
}

/** The id Chromium gives an extension with this public key: the first half of its sha256, written with the letters a to p. */
export function extensionIdOf(key: Buffer): string {
  return [...createHash("sha256").update(key).digest().subarray(0, 16)].map((b) => String.fromCharCode(97 + (b >> 4), 97 + (b & 15))).join("");
}

/** The length-delimited fields of a protobuf message, which is all a crx header has. */
function fields(msg: Buffer): { no: number; bytes: Buffer }[] {
  const out: { no: number; bytes: Buffer }[] = [];
  let at = 0;
  const varint = () => {
    let value = 0;
    for (let shift = 0; ; shift += 7) {
      if (at >= msg.length) throw new Error("The CRX3 header is cut short.");
      const b = msg[at++]!;
      value += (b & 0x7f) * 2 ** shift;
      if (b < 0x80) return value;
    }
  };
  while (at < msg.length) {
    const tag = varint();
    if ((tag & 7) !== 2) throw new Error("The CRX3 header is not one this reader knows.");
    const length = varint();
    if (at + length > msg.length) throw new Error("The CRX3 header is cut short.");
    out.push({ no: Math.floor(tag / 8), bytes: msg.subarray(at, at + length) });
    at += length;
  }
  return out;
}
