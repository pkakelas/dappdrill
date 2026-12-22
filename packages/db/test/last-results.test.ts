/**
 * What a run is told of how its tests went the last time, against a real Postgres with the migrations applied. Runs
 * only when DAPPDRILL_TEST_DATABASE_URL names one, so `pnpm test` never touches the database of .env by itself.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it, describe } from "vitest";
import { newId, type Action, type TestResult } from "@dappdrill/core";
import { addTest, apps, appTests, createDb, lastResults, organization, queueRuns, testRuns, tests } from "../src/index.js";

const url = process.env.DAPPDRILL_TEST_DATABASE_URL;
const db = url ? createDb(url) : undefined;
const line: Action = { type: "action", by: "code", do: "Open the vault", run: [{ kind: "click", target: { role: "button", name: "Vault" } }] };
const result = (testId: string, durationMs: number): TestResult => ({ testId, outcome: "passed", steps: [], values: {}, cleanup: [], reset: [], repairable: false, signingReviews: [], rerun: false, durationMs, costUsd: 0 });

describe.skipIf(!db)("how the tests went the last time", () => {
  const org = newId("org");
  const app = newId("app");
  beforeAll(async () => {
    await db!.insert(organization).values({ id: org, name: "Last", slug: org, createdAt: new Date() });
    await db!.insert(apps).values({ id: app, organizationId: org, name: "Last", url: "https://last.example", host: "last.example", settings: { wallets: ["metamask"], chains: [] }, suite: { notes: [], signing: "allowed" } });
  });
  afterAll(async () => {
    await db!.delete(organization).where(eq(organization.id, org));
    await db!.$client.end();
  });

  it("is the newest finished result, and nothing for a test changed since or never run", async () => {
    const ids: string[] = [];
    for (const name of ["Same", "Changed", "Never run"]) ids.push(await addTest(db!, app, { id: "", name, goal: name, startPath: "/", values: {}, steps: [line], cleanup: [] }));
    const [same, changed, never] = ids as [string, string, string];
    await db!
      .update(tests)
      .set({ updatedAt: new Date(Date.now() - 60_000) })
      .where(eq(tests.appId, app));
    for (const ms of [1, 2]) {
      const batch = await queueRuns(db!, app, [same, changed], "manual");
      for (const id of [same, changed])
        await db!
          .update(testRuns)
          .set({ status: "passed", result: result(id, ms), createdAt: new Date(Date.now() - 30_000 + ms * 1_000) })
          .where(eq(testRuns.testId, id));
      expect(batch).toBeTruthy();
    }
    await db!.update(tests).set({ updatedAt: new Date() }).where(eq(tests.id, changed));
    const last = await lastResults(db!, await appTests(db!, app));
    expect(Object.keys(last)).toEqual([same]);
    expect(last[same]!.durationMs).toBe(2);
    expect(never in last).toBe(false);
  });
});
