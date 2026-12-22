import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Limits, retryAt } from "../../src/browser/limits.js";

describe("Retry-After", () => {
  it("is seconds or a date, and too short a one is nothing to wait for", () => {
    const now = Date.parse("2026-12-22T12:00:00Z");
    expect(retryAt("600", now)).toBe(now + 600_000);
    expect(retryAt("Tue, 22 Dec 2026 12:05:00 GMT", now)).toBe(now + 300_000);
    expect(retryAt("2", now)).toBeUndefined();
    expect(retryAt("soon", now)).toBeUndefined();
    expect(retryAt(undefined, now)).toBeUndefined();
  });
});

describe("a server that asks for fewer requests", () => {
  let browser: Browser;
  const servers: Server[] = [];
  const serve = (answer: Parameters<typeof createServer>[1]) =>
    new Promise<string>((done) => {
      const server = createServer(answer!);
      servers.push(server);
      server.listen(0, "127.0.0.1", () => done(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
    });
  beforeAll(async () => void (browser = await chromium.launch()));
  afterAll(async () => {
    await browser.close();
    for (const server of servers) server.close();
  });

  it("is heard when it refuses the browser's question before a request, which the page can't see", async () => {
    const signIn = await serve((_req, res) => void res.writeHead(429, { "retry-after": "540" }).end());
    const app = await serve((_req, res) => void res.writeHead(200, { "content-type": "text/html" }).end("<p>app</p>"));
    const context = await browser.newContext();
    const page = await context.newPage();
    const limits = new Limits();
    await limits.watch(context, page);
    await page.goto(app);
    expect(limits.last()).toBeUndefined();
    const seen = await page.evaluate((url) => fetch(url, { method: "POST", headers: { "x-app": "1" } }).then(String, String), signIn);
    expect(seen).toBe("TypeError: Failed to fetch");
    await expect.poll(() => limits.last()?.host).toBe(new URL(signIn).host);
    expect(limits.last()!.until).toBeGreaterThan(Date.now() + 500_000);
  }, 30_000);
});
