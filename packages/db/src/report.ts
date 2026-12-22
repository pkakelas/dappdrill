/**
 * What a run changed: each of its results beside how the test went the time before. The run's page, the alerts
 * and the MCP server all read it from here, so they never tell a run differently.
 */
import { and, desc, eq, inArray, lt, ne } from "drizzle-orm";
import type { Db } from "./client.js";
import { testRuns, type RunStatus } from "./schema/app.js";
import { onOwnUrl } from "./tests.js";

/** The order a report lists them in: what is new first, what needs nothing last. */
export const CHANGES = [
  /** Failed, and passed the time before. */
  "broke",
  /** Failed, with no result to compare with. */
  "failed",
  /** Failed the time before too. */
  "failing",
  /** Failed, and the test was kept because it fails on a fault of the app. */
  "bug",
  "unverified",
  /** Passed, and failed the time before. */
  "fixed",
  "going",
  "stopped",
  "passed",
] as const;
export type Change = (typeof CHANGES)[number];

/** The heading each is listed under, on the page and in the email. */
export const CHANGE_LABEL: Record<Change, string> = {
  broke: "Stopped passing",
  failed: "Failed",
  failing: "Still failing",
  bug: "Known bugs",
  unverified: "Couldn't verify",
  fixed: "Passing again",
  going: "Running",
  stopped: "Stopped",
  passed: "Passed",
};

/** A change in words. `elsewhere`: the run was against another deploy, compared with the app's own URL. */
export function changeLabel(change: Change, elsewhere = false): string {
  if (elsewhere && change === "broke") return "Fails here, passes on your app";
  if (elsewhere && change === "failing") return "Fails here and on your app";
  if (elsewhere && change === "fixed") return "Passes here, fails on your app";
  return CHANGE_LABEL[change];
}

/** How a test last went when it could be called: Couldn't verify says nothing to compare with. */
export type Before = "passed" | "failed";

/** A test that passed since it was kept for a bug has had the bug fixed, so a failure after that is news again. */
export function changeOf({ status, before, bug }: { status: RunStatus; before?: Before; bug: boolean }): Change {
  switch (status) {
    case "queued":
    case "running":
      return "going";
    case "stopped":
    case "unverified":
      return status;
    case "passed":
      return before === "failed" ? "fixed" : "passed";
    case "failed":
      if (before === "passed") return "broke";
      if (bug) return "bug";
      return before === "failed" ? "failing" : "failed";
  }
}

export type ChangeCounts = Record<Change, number>;

export function countChanges(changes: Change[]): ChangeCounts {
  const counts = Object.fromEntries(CHANGES.map((c) => [c, 0])) as ChangeCounts;
  for (const c of changes) counts[c]++;
  return counts;
}

const tests = (n: number) => (n === 1 ? "1 test" : `${n} tests`);

/** The run in one line, the newest trouble first. `elsewhere`: it ran against another deploy, and is compared with the app's own URL. */
export function headline(n: ChangeCounts, elsewhere = false): string {
  const total = CHANGES.reduce((sum, c) => sum + n[c], 0);
  const old = n.failing + n.bug;
  if (n.going > 0) return n.going === total ? `Running ${tests(total)}` : `Running, ${total - n.going} of ${total} done`;
  if (n.broke > 0) return elsewhere ? `${tests(n.broke)} ${n.broke === 1 ? "fails" : "fail"} here and ${n.broke === 1 ? "passes" : "pass"} on your app` : `${tests(n.broke)} stopped passing`;
  if (n.failed > 0) return `${tests(n.failed)} failed`;
  if (n.unverified > 0) return `${tests(n.unverified)} couldn't be verified`;
  if (old > 0) return `Nothing new, ${tests(old)} still ${old === 1 ? "fails" : "fail"}`;
  if (n.stopped > 0) return "Stopped early";
  return total === 1 ? "The test passed" : `All ${total} tests passed`;
}

/** How each of these tests last went on the app's own URL before the run `batchId`, which was asked for at `at`. */
export async function outcomesBefore(db: Db, batchId: string, testIds: string[], at: Date): Promise<Map<string, Before>> {
  if (testIds.length === 0) return new Map();
  const rows = await db
    .selectDistinctOn([testRuns.testId], { testId: testRuns.testId, status: testRuns.status })
    .from(testRuns)
    .where(and(inArray(testRuns.testId, testIds), ne(testRuns.batchId, batchId), onOwnUrl, lt(testRuns.createdAt, at), inArray(testRuns.status, ["passed", "failed"])))
    .orderBy(testRuns.testId, desc(testRuns.createdAt));
  return new Map(rows.map((r) => [r.testId, r.status as Before]));
}
