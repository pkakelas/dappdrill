import "server-only";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { signArtifact } from "@dappdrill/db";
import { env } from "./env";

/**
 * The worker's artifacts, read off the shared ARTIFACTS_DIR, or from the worker itself by signed link when it runs
 * on another machine (ARTIFACTS_URL; apps/worker/src/serve.ts). `rel` is "<kind>/<id>/<path>".
 */

/** The signed link to a file on the worker, or undefined when the files are on this machine. */
export function remoteArtifact(rel: string): string | undefined {
  if (!env.artifactsUrl) return undefined;
  const clean = rel.split("/").map(encodeURIComponent).join("/");
  return `${env.artifactsUrl}/${clean}?${signArtifact(rel)}`;
}

/** The files in a folder, with when each was last written (ms); none when it isn't there. */
export async function listArtifacts(rel: string): Promise<{ name: string; at: number }[]> {
  const folder = rel.replace(/\/*$/, "/");
  const url = remoteArtifact(folder);
  if (url) {
    const res = await fetch(url, { cache: "no-store" }).catch(() => null);
    return res?.ok ? ((await res.json()) as { name: string; at: number }[]) : [];
  }
  const dir = path.join(env.artifactsDir, folder);
  const names = await readdir(dir).catch(() => []);
  return Promise.all(names.map(async (name) => ({ name, at: (await stat(path.join(dir, name)).catch(() => null))?.mtimeMs ?? 0 })));
}
