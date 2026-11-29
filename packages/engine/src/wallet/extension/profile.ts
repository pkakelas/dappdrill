/**
 * The browser profile a wallet extension lives in: its accounts, networks and the sites it is connected to.
 * Made empty or copied from the one an earlier session kept beside its storage state, and kept again for the
 * session after, once the wallet has written what it was last told.
 */
import { constants } from "node:fs";
import { cp, mkdtemp, readdir, rename, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/** Not worth carrying to the next session. The browser registers the extension's worker again when its copy is gone. */
const CACHES = ["Default/Cache", "Default/Code Cache", "Default/GPUCache", "Default/Service Worker", "Default/DawnGraphiteCache", "Default/DawnWebGPUCache", "GraphiteDawnCache", "GrShaderCache", "ShaderCache"];

/** Where the profile of wallet `id` is kept beside a saved storage state. */
export const keptProfile = (storageState: string, id: string) => `${storageState}.${id}`;

const isDir = (dir: string) => stat(dir).then((s) => s.isDirectory(), () => false);

/** A folder for the browser's profile: a copy of the one kept at `from` when there is one, else empty. */
export async function makeProfile(id: string, from?: string): Promise<{ dir: string; carried: boolean }> {
  const dir = await mkdtemp(path.join(os.tmpdir(), `dappdrill-${id}-`));
  if (!from || !(await isDir(from))) return { dir, carried: false };
  // The browser that wrote it left its lock behind when it was copied while open.
  await cp(from, dir, { recursive: true, mode: constants.COPYFILE_FICLONE, filter: (src) => !path.basename(src).startsWith("Singleton") });
  return { dir, carried: true };
}

/** Whether a profile was kept at this path. */
export const profileKept = isDir;

/**
 * Waits until the extension has written what it was last told. A wallet writes its state a few seconds after
 * a change (2 to 3 measured for MetaMask and a site it was just connected to), and a browser closed before that
 * leaves a profile in which the connection never happened. Nothing tells us the write is done, so: long enough
 * since the change, and its storage folder still for a while. False when it was still being written after 20s.
 */
export async function written(dir: string, changedAt: number): Promise<boolean> {
  const store = path.join(dir, "Default", "Local Extension Settings");
  const files = async () => {
    const names = await readdir(store, { recursive: true }).catch(() => [] as string[]);
    const sizes = await Promise.all(names.map((name) => stat(path.join(store, name)).then((s) => `${name} ${s.size}`, () => name)));
    return sizes.sort().join("\n");
  };
  let last = await files();
  let still = Date.now();
  for (const until = changedAt + 20_000; Date.now() < until; ) {
    if (Date.now() - changedAt >= 4_000 && Date.now() - still >= 2_000) return true;
    await new Promise((r) => setTimeout(r, 250));
    const now = await files();
    if (now !== last) [last, still] = [now, Date.now()];
  }
  return false;
}

/** After the browser has closed: the profile moved to `keepAt` without its caches, or removed when nobody keeps it. */
export async function putAway(dir: string, keepAt?: string): Promise<void> {
  if (!keepAt) return rm(dir, { recursive: true, force: true }).catch(() => {});
  for (const cache of CACHES) await rm(path.join(dir, cache), { recursive: true, force: true }).catch(() => {});
  await rm(keepAt, { recursive: true, force: true });
  // A rename can't cross to another disk.
  await rename(dir, keepAt).catch(async () => {
    await cp(dir, keepAt, { recursive: true });
    await rm(dir, { recursive: true, force: true });
  });
}
