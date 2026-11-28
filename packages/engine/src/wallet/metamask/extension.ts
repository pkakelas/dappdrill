/**
 * The real MetaMask extension, one pinned build: fetched once from MetaMask's own release on GitHub, checked
 * against the hash written here, and unpacked into a cache the browser loads it from. Pinned because a test
 * drives MetaMask's own screens, and those change from build to build.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { access, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

export const METAMASK_VERSION = "13.50.0";
const ZIP = `metamask-chrome-${METAMASK_VERSION}.zip`;
const URL = `https://github.com/MetaMask/metamask-extension/releases/download/v${METAMASK_VERSION}/${ZIP}`;
const SHA256 = "b759caca275dec1a10edfebb9d1de1d26589a92104d8b0523ec442930e20e47c";

const run = promisify(execFile);
const exists = (file: string) => access(file).then(() => true, () => false);

/** Where the build, and the profile made from it, are kept between runs. */
export function metamaskCache(): string {
  return path.join(process.env.DAPPDRILL_CACHE || path.join(os.homedir(), ".cache", "dappdrill"), `metamask-${METAMASK_VERSION}`);
}

let fetching: Promise<string> | undefined;

/** The folder of the unpacked extension, fetched on first use. */
export function metamaskExtension(): Promise<string> {
  return (fetching ??= fetchExtension().catch((e) => {
    fetching = undefined;
    throw e;
  }));
}

async function fetchExtension(): Promise<string> {
  const dir = path.join(metamaskCache(), "extension");
  if (await exists(path.join(dir, "manifest.json"))) return dir;
  await mkdir(metamaskCache(), { recursive: true });
  const zip = path.join(metamaskCache(), ZIP);
  if (!(await exists(zip))) {
    const res = await fetch(URL);
    if (!res.ok) throw new Error(`MetaMask ${METAMASK_VERSION} could not be fetched from ${URL}: ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    const sum = createHash("sha256").update(bytes).digest("hex");
    if (sum !== SHA256) throw new Error(`The MetaMask build fetched from ${URL} is not the one pinned here (sha256 ${sum}).`);
    await writeFile(zip, bytes);
  } else if (createHash("sha256").update(await readFile(zip)).digest("hex") !== SHA256) {
    await rm(zip, { force: true });
    throw new Error(`The MetaMask build kept at ${zip} was not the one pinned here and has been removed. Run again to fetch it.`);
  }
  // Unpacked beside its place and moved in whole, so two runs starting together never load half a folder.
  const tmp = `${dir}.${process.pid}.tmp`;
  await rm(tmp, { recursive: true, force: true });
  await run("unzip", ["-q", "-o", zip, "-d", tmp]);
  await rename(tmp, dir).catch(async (e) => {
    await rm(tmp, { recursive: true, force: true });
    if (!(await exists(path.join(dir, "manifest.json")))) throw e;
  });
  return dir;
}
