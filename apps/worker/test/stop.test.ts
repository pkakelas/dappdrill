/**
 * Stopping a batch the worker has taken, against a real Postgres with the migrations applied. The app it makes is
 * deleted at the end. Runs only when DAPPDRILL_TEST_DATABASE_URL names one, so `pnpm test` never touches the
 * database of .env by itself.
 */
import { eq } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { newId, type Action, type TestResult } from "@dappdrill/core";
import { addTest, apps, createDb, organization, queueRuns, stopRuns, testRuns } from "@dappdrill/db";
import type { Engine } from "@dappdrill/engine/fake";

vi.hoisted(() => void (process.env.DAPPDRILL_STOP_POLL_MS = "50"));
import { runTestBatch } from "../src/jobs/tests.js";

const url = process.env.DAPPDRILL_TEST_DATABASE_URL;
const db = url ? createDb(url) : undefined;
const line: Action = { type: "action", by: "code", do: "Open the vault", run: [{ kind: "click", target: { role: "button", name: "Vault" } }] };
const passed = (testId: string): TestResult => ({ testId, outcome: "passed", steps: [], values: {}, cleanup: [], reset: [], repairable: false, signingReviews: [], rerun: false, durationMs: 1, costUsd: 0 });

describe.skipIf(!db)("stopping a batch", () => {
  const org = newId("org");
  let app: string;
  let ids: string[];
  beforeAll(async () => void (await db!.insert(organization).values({ id: org, name: "Stop", slug: org, createdAt: new Date() })));
  beforeEach(async () => {
    app = newId("app");
    await db!.insert(apps).values({ id: app, organizationId: org, name: "Stop", url: "https://stop.example", host: "stop.example", settings: { wallets: ["metamask"], chains: [] }, suite: { notes: [], signing: "allowed" } });
    ids = [];
    for (const name of ["Deposit", "Withdraw", "Claim"]) ids.push(await addTest(db!, app, { id: "", name, goal: name, startPath: "/", values: {}, steps: [line], cleanup: [] }));
  });
  afterAll(async () => {
    await db!.delete(organization).where(eq(organization.id, org));
    await db!.$client.end();
  });

  /** Runs the batch with an engine that does `first`, then waits to be stopped. Says whether it was, within two seconds. */
  async function runs(batch: string, first: (progress: { onStart(id: string): void; onTest(r: TestResult): void }) => Promise<void>): Promise<boolean> {
    let stopped = false;
    const engine = {
      runSuite: async (input: { signal: AbortSignal }, _sink: unknown, progress: never) => {
        await first(progress);
        await new Promise<void>((done) => {
          setTimeout(done, 2_000).unref();
          input.signal.addEventListener("abort", () => ((stopped = true), done()));
        });
        input.signal.throwIfAborted();
        return { tests: [], durationMs: 0, costUsd: 0 };
      },
    } as unknown as Engine;
    await runTestBatch(db!, engine, {} as PgBoss, batch, new AbortController().signal);
    return stopped;
  }
  const statuses = async () => {
    const rows = await db!.select().from(testRuns).where(eq(testRuns.appId, app));
    return ids.map((id) => rows.find((r) => r.testId === id)?.status);
  };

  it("stops one still in its setup, with no test running yet", async () => {
    const batch = await queueRuns(db!, app, ids, "manual");
    expect(await runs(batch!, async () => expect(await stopRuns(db!, app, { batchId: batch! })).toBe(3))).toBe(true);
    expect(await statuses()).toEqual(["stopped", "stopped", "stopped"]);
  });

  it("stops one whose stopped test hasn't had its turn, and keeps what finished", async () => {
    const batch = await queueRuns(db!, app, ids, "manual");
    const stopped = await runs(batch!, async (progress) => {
      progress.onStart(ids[0]!);
      progress.onTest(passed(ids[0]!));
      await expect.poll(async () => (await statuses())[0]).toBe("passed");
      await stopRuns(db!, app, { testIds: [ids[2]!] });
    });
    expect(stopped).toBe(true);
    expect(await statuses()).toEqual(["passed", "stopped", "stopped"]);
  });

  it("runs the others when a test was stopped before the worker took the batch", async () => {
    const batch = await queueRuns(db!, app, ids, "manual");
    await stopRuns(db!, app, { testIds: [ids[1]!] });
    const stopped = await runs(batch!, async (progress) => {
      for (const id of [ids[0]!, ids[2]!]) progress.onTest(passed(id));
    });
    expect(stopped).toBe(false);
    expect(await statuses()).toEqual(["passed", "stopped", "passed"]);
  });

  it("stops one whose app was deleted", async () => {
    const batch = await queueRuns(db!, app, ids, "manual");
    expect(await runs(batch!, async () => void (await db!.delete(apps).where(eq(apps.id, app))))).toBe(true);
  });
});
