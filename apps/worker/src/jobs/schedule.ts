import { and, eq, gt } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import { apps, queueRuns, testRuns, tests, type Db } from "@dappdrill/db";
import { logger } from "../log.js";
import { QUEUES, type TestsJob } from "../queues.js";

const log = logger("schedule");

/** "HH:MM" in UTC. */
export function utcMinute(at = new Date()): string {
  return at.toISOString().slice(11, 16);
}

/** schedule.tick (every minute): run every test of each app scheduled for this minute. */
export async function scheduleTick(db: Db, boss: PgBoss, at = utcMinute()): Promise<string[]> {
  const due = await db.select().from(apps).where(eq(apps.scheduleTime, at));
  const started: string[] = [];
  for (const app of due) {
    // A tick can be delivered twice (or two workers can run); one scheduled batch per window is enough.
    const recent = await db
      .select({ id: testRuns.id })
      .from(testRuns)
      .where(and(eq(testRuns.appId, app.id), eq(testRuns.trigger, "schedule"), gt(testRuns.createdAt, new Date(Date.now() - 2 * 60_000))))
      .limit(1);
    if (recent.length) continue;

    const ids = (await db.select({ id: tests.id }).from(tests).where(eq(tests.appId, app.id))).map((t) => t.id);
    const batchId = await queueRuns(db, app.id, ids, "schedule");
    if (!batchId) {
      log.info(`${app.name}: no tests to run`);
      continue;
    }
    await boss.send(QUEUES.tests, { batchId } satisfies TestsJob);
    log.info(`${app.name}: scheduled run ${batchId} (${ids.length} tests)`);
    started.push(batchId);
  }
  return started;
}
