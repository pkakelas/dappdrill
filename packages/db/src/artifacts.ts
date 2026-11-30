import { createHash, createHmac, timingSafeEqual } from "node:crypto";

// When the web app and the worker are on different machines (the web on Vercel), the worker serves its artifacts
// itself (apps/worker/src/serve.ts). The web app checks who may see them, then sends the browser on to a link
// signed with DAPPDRILL_SECRET, which both sides hold. A link is good for an hour or two.

/** Content types of what a job writes. Stored HTML is shown as text, never rendered. */
export const ARTIFACT_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".webm": "video/webm",
  ".mp4": "video/mp4",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".log": "text/plain; charset=utf-8",
  ".zip": "application/zip",
  ".html": "text/plain; charset=utf-8",
};

const HOUR = 3600;

function signingKey(): Buffer {
  const secret = process.env.DAPPDRILL_SECRET;
  if (!secret || secret.length < 16) throw new Error("DAPPDRILL_SECRET must be set (at least 16 chars)");
  // Its own key, so a signature can never stand in for anything else made with the secret.
  return createHash("sha256").update(`artifacts:${secret}`).digest();
}

function signature(path: string, exp: number): string {
  return createHmac("sha256", signingKey()).update(`${path}\n${exp}`).digest("base64url");
}

/**
 * The query string that lets `path` ("<kind>/<id>/<file>", or a folder ending in "/") be read until the end of
 * the next hour. Links made within the same hour are the same, so the browser can keep what it fetched.
 */
export function signArtifact(path: string, now = Date.now()): string {
  const exp = (Math.floor(now / 1000 / HOUR) + 2) * HOUR;
  return `exp=${exp}&sig=${signature(path, exp)}`;
}

export function verifyArtifact(path: string, exp: string | null, sig: string | null, now = Date.now()): boolean {
  const at = Number(exp);
  if (!sig || !Number.isInteger(at) || at * 1000 < now) return false;
  const want = Buffer.from(signature(path, at));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}
