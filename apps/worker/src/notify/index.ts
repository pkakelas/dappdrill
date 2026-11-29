import { and, desc, eq, inArray, lt, ne } from "drizzle-orm";
import { decrypt, integrations, member, onOwnUrl, signingAlerts, testRuns, tests, user, type Db } from "@dappdrill/db";
import { config } from "../config.js";
import { errorMessage, logger } from "../log.js";
import type { AppRow } from "../target.js";
import { sendEmail, sendSlack, sendTelegram } from "./channels.js";
import { composeAlert, newDangerous, type Alert, type Regression } from "./compose.js";

const log = logger("notify");

/**
 * After a batch: tell the organization about tests that failed now and passed the time before on
 * the app's own URL, and about Dangerous signatures it hasn't heard about yet, whatever the test's
 * own status. `url` is another deploy the batch ran against (a preview, staging): there the point is
 * to catch a bad deploy before it ships, so every failed test is told, not only the regressions.
 */
export async function notifyBatch(db: Db, app: AppRow, batchId: string, url?: string): Promise<Alert | null> {
  const results = await db
    .select({ testId: testRuns.testId, status: testRuns.status, createdAt: testRuns.createdAt, result: testRuns.result, testName: tests.name })
    .from(testRuns)
    .innerJoin(tests, eq(tests.id, testRuns.testId))
    .where(eq(testRuns.batchId, batchId));
  if (results.length === 0) return null;

  const against = url ? hostOf(url) : undefined;
  const regressions: Regression[] = [];
  for (const run of results.filter((r) => r.status === "failed")) {
    if (against) {
      regressions.push({ testName: run.testName, failure: run.result?.reason });
      continue;
    }
    const [previous] = await db
      .select({ status: testRuns.status })
      .from(testRuns)
      .where(and(eq(testRuns.testId, run.testId), ne(testRuns.batchId, batchId), onOwnUrl, lt(testRuns.createdAt, run.createdAt), inArray(testRuns.status, ["passed", "failed"])))
      .orderBy(desc(testRuns.createdAt))
      .limit(1);
    if (previous?.status === "passed") regressions.push({ testName: run.testName, failure: run.result?.reason });
  }

  const told = await db.select({ key: signingAlerts.key }).from(signingAlerts).where(eq(signingAlerts.appId, app.id));
  const dangerous = newDangerous(
    results.map((r) => ({ testName: r.testName, reviews: r.result?.signingReviews ?? [] })),
    new Set(told.map((t) => t.key)),
  );

  const alert = composeAlert({ appName: app.name, regressions, dangerous, link: `${config.appUrl}/apps/${app.id}/runs/${batchId}`, against });
  if (!alert) return null;

  let delivered = false;
  const rows = await db.select().from(integrations).where(and(eq(integrations.organizationId, app.organizationId), eq(integrations.enabled, true)));
  for (const row of rows) {
    try {
      const secret = row.secretEnc ? decrypt(row.secretEnc) : undefined;
      switch (row.kind) {
        case "slack":
          if (!secret) throw new Error("no webhook URL");
          await sendSlack(secret, alert);
          break;
        case "telegram": {
          const chatId = row.config.chatId ?? row.config.chat_id;
          if (!secret || !chatId) throw new Error("needs a bot token and a chat id");
          await sendTelegram(secret, chatId, alert);
          break;
        }
        case "email": {
          const to = await emailRecipients(db, app.organizationId, row.config);
          if (to.length === 0) throw new Error("no recipients");
          if (!(await sendEmail(to, alert))) continue;
          break;
        }
        default:
          continue;
      }
      delivered = true;
      log.info(`${row.kind}: sent "${alert.title}"`);
    } catch (e) {
      log.warn(`${row.kind}: could not send: ${errorMessage(e)}`);
    }
  }
  // Only once someone was told: with no channel working, the next run tries again.
  if (delivered && dangerous.length > 0) {
    await db.insert(signingAlerts).values(dangerous.map((d) => ({ appId: app.id, key: d.key }))).onConflictDoNothing();
  }
  return alert;
}

/** The host of a deploy's URL, for the alert's title; the URL itself when it won't parse. */
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** config.to (comma-separated), else everyone in the organization. */
async function emailRecipients(db: Db, orgId: string, cfg: Record<string, string>): Promise<string[]> {
  const listed = (cfg.to ?? cfg.recipients ?? "").split(/[,\s]+/).filter(Boolean);
  if (listed.length) return listed;
  const members = await db.select({ email: user.email }).from(member).innerJoin(user, eq(user.id, member.userId)).where(eq(member.organizationId, orgId));
  return members.map((m) => m.email);
}
