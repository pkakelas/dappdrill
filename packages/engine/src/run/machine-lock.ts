/**
 * A lock every process on this machine takes: a file made only if it isn't there, under the temp dir. For what
 * must go one at a time across processes, like the payments from one key (several Playwright workers, or a
 * CLI run beside the worker, would otherwise take the same nonce).
 */
import { open, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/** Runs `fn` holding the lock called `name`. One held longer than `staleMs` was left by a process that died, and is taken over. */
export async function onThisMachine<T>(name: string, staleMs: number, fn: () => Promise<T>): Promise<T> {
  const file = path.join(os.tmpdir(), `dappdrill-${name}.lock`);
  for (;;) {
    try {
      await (await open(file, "wx")).close();
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      const since = await stat(file).then(
        (s) => s.mtimeMs,
        () => Date.now(),
      );
      if (Date.now() - since > staleMs) await rm(file, { force: true });
      else await new Promise((r) => setTimeout(r, 250));
    }
  }
  try {
    return await fn();
  } finally {
    await rm(file, { force: true });
  }
}
