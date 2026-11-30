import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { ARTIFACT_TYPES, apps, db, makes, member, testRuns } from "@dappdrill/db";
import { and, eq } from "drizzle-orm";
import { remoteArtifact } from "@/lib/artifact-store";
import { env } from "@/lib/env";
import { getSession } from "@/lib/session";

async function appIdFor(kind: string, id: string): Promise<string | undefined> {
  const d = db();
  if (kind === "runs") return (await d.select({ appId: testRuns.appId }).from(testRuns).where(eq(testRuns.batchId, id)).limit(1))[0]?.appId;
  if (kind === "makes") return (await d.select({ appId: makes.appId }).from(makes).where(eq(makes.id, id)))[0]?.appId;
  return undefined;
}

async function allowed(appId: string): Promise<boolean> {
  const session = await getSession();
  if (!session) return false;
  const [row] = await db()
    .select({ id: apps.id })
    .from(apps)
    .innerJoin(member, and(eq(member.organizationId, apps.organizationId), eq(member.userId, session.user.id)))
    .where(eq(apps.id, appId));
  return Boolean(row);
}

/** Serves ARTIFACTS_DIR/<kind>/<id>/<path> to members of the app's organization, or sends them on to the worker that has it. */
export async function GET(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const [kind, id, ...rest] = path;
  if (!kind || !id || rest.length === 0) return new Response("Not found", { status: 404 });

  const appId = await appIdFor(kind, id);
  if (!appId || !(await allowed(appId))) return new Response("Not found", { status: 404 });

  const remote = remoteArtifact([kind, id, ...rest].join("/"));
  if (remote) return new Response(null, { status: 302, headers: { Location: remote, "Cache-Control": "private, max-age=300" } });

  const root = resolve(env.artifactsDir, kind, id);
  const file = resolve(root, ...rest);
  if (!file.startsWith(root + sep)) return new Response("Not found", { status: 404 });

  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) return new Response("Not found", { status: 404 });

  const headers = new Headers({
    "Content-Type": ARTIFACT_TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=300",
    "X-Content-Type-Options": "nosniff",
  });

  const range = req.headers.get("range")?.match(/^bytes=(\d*)-(\d*)$/);
  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : info.size - Number(range[2]);
    let end = range[1] && range[2] ? Number(range[2]) : info.size - 1;
    start = Math.max(0, start);
    end = Math.min(end, info.size - 1);
    if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${info.size}` } });
    headers.set("Content-Range", `bytes ${start}-${end}/${info.size}`);
    headers.set("Content-Length", String(end - start + 1));
    return new Response(Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream, { status: 206, headers });
  }
  headers.set("Content-Length", String(info.size));
  return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, { headers });
}
