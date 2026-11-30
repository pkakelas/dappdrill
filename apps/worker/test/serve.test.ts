import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import type { AddressInfo, Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { signArtifact } from "@dappdrill/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serveArtifacts } from "../src/serve.js";

describe("serveArtifacts", () => {
  let root = "";
  let server: Server;
  let base = "";
  const get = (rel: string, init?: RequestInit) => fetch(`${base}/${rel}?${signArtifact(rel)}`, init);

  beforeAll(async () => {
    process.env.DAPPDRILL_SECRET ??= "a-test-secret-of-some-length";
    root = await mkdtemp(join(tmpdir(), "dd-serve-"));
    await mkdir(join(root, "runs", "b1", "videos"), { recursive: true });
    await writeFile(join(root, "runs", "b1", "videos", "a.webm"), "0123456789");
    await writeFile(join(root, "secret.txt"), "outside");
    server = serveArtifacts(root, 0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    server.close();
    await rm(root, { recursive: true, force: true });
  });

  it("serves a file by signed link, and a range of it", async () => {
    const whole = await get("runs/b1/videos/a.webm");
    expect(whole.status).toBe(200);
    expect(whole.headers.get("content-type")).toBe("video/webm");
    expect(await whole.text()).toBe("0123456789");
    const part = await get("runs/b1/videos/a.webm", { headers: { Range: "bytes=2-4" } });
    expect(part.status).toBe(206);
    expect(await part.text()).toBe("234");
  });

  it("lists a folder", async () => {
    const res = await get("runs/b1/videos/");
    expect((await res.json()).map((f: { name: string }) => f.name)).toEqual(["a.webm"]);
  });

  it("turns away a link that isn't signed, is signed for another file, or leaves the folder", async () => {
    expect((await fetch(`${base}/runs/b1/videos/a.webm`)).status).toBe(404);
    expect((await fetch(`${base}/runs/b1/videos/a.webm?${signArtifact("runs/b1/videos/b.webm")}`)).status).toBe(404);
    expect((await get("runs/b1/../../secret.txt")).status).toBe(404);
    expect((await fetch(`${base}/runs/b1/videos/a.webm?${signArtifact("runs/b1/videos/a.webm", Date.now() - 3 * 3600_000)}`)).status).toBe(404);
  });
});
