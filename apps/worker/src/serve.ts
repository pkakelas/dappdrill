import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { extname, resolve, sep } from "node:path";
import { ARTIFACT_TYPES, verifyArtifact } from "@dappdrill/db";

/**
 * Serves the artifacts folder to a web app on another machine (the web on Vercel): GET /<kind>/<id>/<path>
 * with a link the web app signed once it checked who is asking (signArtifact in @dappdrill/db). A path ending in
 * "/" lists that folder as JSON, [{ name, at }] with `at` the time it was last written. Anything else is a 404.
 */
export function serveArtifacts(root: string, port: number): Server {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const path = decodeURIComponent(url.pathname).replace(/^\/+/, "");
    const [kind, id, ...rest] = path.split("/");
    const notFound = () => res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found");

    if (req.method !== "GET" && req.method !== "HEAD") return notFound();
    if ((kind !== "runs" && kind !== "makes") || !id || rest.length === 0) return notFound();
    if (!verifyArtifact(path, url.searchParams.get("exp"), url.searchParams.get("sig"))) return notFound();

    const base = resolve(root, kind, id);
    const target = resolve(base, ...rest);
    if (target !== base && !target.startsWith(base + sep)) return notFound();
    const info = await stat(target).catch(() => null);

    if (path.endsWith("/")) {
      if (!info?.isDirectory()) return res.writeHead(200, { "Content-Type": "application/json" }).end("[]");
      const names = await readdir(target).catch(() => []);
      const files = await Promise.all(names.map(async (name) => ({ name, at: (await stat(resolve(target, name)).catch(() => null))?.mtimeMs ?? 0 })));
      return res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(files));
    }
    if (!info?.isFile()) return notFound();

    const headers: Record<string, string> = {
      "Content-Type": ARTIFACT_TYPES[extname(target).toLowerCase()] ?? "application/octet-stream",
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox",
    };
    const range = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
    let start = 0;
    let end = info.size - 1;
    let status = 200;
    if (range && (range[1] || range[2])) {
      start = Math.max(0, range[1] ? Number(range[1]) : info.size - Number(range[2]));
      end = Math.min(range[1] && range[2] ? Number(range[2]) : info.size - 1, info.size - 1);
      if (start > end) return res.writeHead(416, { "Content-Range": `bytes */${info.size}` }).end();
      headers["Content-Range"] = `bytes ${start}-${end}/${info.size}`;
      status = 206;
    }
    headers["Content-Length"] = String(info.size === 0 ? 0 : end - start + 1);
    res.writeHead(status, headers);
    if (req.method === "HEAD" || info.size === 0) return res.end();
    createReadStream(target, { start, end }).on("error", () => res.destroy()).pipe(res);
  });
  return server.listen(port);
}
