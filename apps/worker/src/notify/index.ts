import { and, eq, sql } from "drizzle-orm";
import { changeOf, decrypt, integrations, makes, member, outcomesBefore, signingAlerts, testRuns, tests, user, type Db, type Trigger } from "@dappdrill/db";
import { config } from "../config.js";
import { errorMessage, logger } from "../log.js";
import type { AppRow } from "../target.js";
import { sendEmail, sendSlack, sendTelegram } from "./channels.js";
import { composeAlert, composeReport, newDangerous, type Alert, type Regression } from "./compose.js";

const log = logger("notify");

/**
 * After a batch: tell the organization about tests that failed now and passed the time before on
 * the app's own URL, and about Dangerous signatures it hasn't heard about yet, whatever the test's
 * own status. `url` is another deploy the batch ran against (a preview, staging): there the point is
 * to catch a bad deploy before it ships, so every failed test is told, not only the regressions.
 * The people an app's daily run is emailed to hear of that run too, and of the run after the repair it
 * asked for: of the daily run however it went, when they asked for that.
 */
export async function notifyBatch(db: Db, app: AppRow, batchId: string, url?: string): Promise<Alert | null> {
  const results = await db
    .select({ testId: testRuns.testId, status: testRuns.status, trigger: testRuns.trigger, createdAt: testRuns.createdAt, result: testRuns.result, testName: tests.name, faults: tests.faults })
    .from(testRuns)
    .innerJoin(tests, eq(tests.id, testRuns.testId))
    .where(eq(testRuns.batchId, batchId));
  if (results.length === 0) return null;

  const against = url ? hostOf(url) : undefined;
  const { trigger, createdAt } = results[0]!;
  const before = await outcomesBefore(
    db,
    batchId,
    results.map((r) => r.testId),
    createdAt,
  );
  const reported = results.map((r) => ({ testName: r.testName, reason: r.result?.reason, change: changeOf({ status: r.status, before: before.get(r.testId), bug: r.faults.length > 0 }) }));
  const regressions: Regression[] = results.flatMap((r, i) => ((against ? r.status === "failed" : reported[i]!.change === "broke") ? [{ testName: r.testName, failure: r.result?.reason }] : []));

  const told = await db.select({ key: signingAlerts.key }).from(signingAlerts).where(eq(signingAlerts.appId, app.id));
  const dangerous = newDangerous(
    results.map((r) => ({ testName: r.testName, reviews: r.result?.signingReviews ?? [] })),
    new Set(told.map((t) => t.key)),
  );

  const link = `${config.appUrl}/apps/${app.id}/runs/${batchId}`;
  const alert = composeAlert({ appName: app.name, regressions, dangerous, link, against });
  const daily = app.settings.dailyEmail;
  const own = daily?.to.length && !url && (await ofDailyRun(db, batchId, trigger)) ? daily : undefined;
  const mail = own?.when === "every" && trigger === "schedule" ? composeReport({ appName: app.name, results: reported, dangerous, link }) : alert;
  if (!alert && !(own && mail)) return null;

  let delivered = false;
  if (own && mail) {
    try {
      delivered = await sendEmail(own.to, mail);
      if (delivered) log.info(`daily run: emailed "${mail.title}"`);
    } catch (e) {
      log.warn(`daily run: could not email: ${errorMessage(e)}`);
    }
  }
  // Nobody is written to twice about one run.
  const heard = new Set(delivered ? own?.to.map((e) => e.toLowerCase()) : []);
  const rows = !alert
    ? []
    : await db
        .select()
        .from(integrations)
        .where(and(eq(integrations.organizationId, app.organizationId), eq(integrations.enabled, true)));
  for (const row of rows) {
    if (!alert) break;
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
          const left = to.filter((e) => !heard.has(e.toLowerCase()));
          if (left.length === 0 || !(await sendEmail(left, alert))) continue;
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
    await db
      .insert(signingAlerts)
      .values(dangerous.map((d) => ({ appId: app.id, key: d.key })))
      .onConflictDoNothing();
  }
  return alert ?? mail;
}

/** The daily run, or the run after the repair a daily run asked for. */
async function ofDailyRun(db: Db, batchId: string, trigger: Trigger): Promise<boolean> {
  if (trigger !== "repair") return trigger === "schedule";
  const [repair] = await db
    .select({ state: makes.state })
    .from(makes)
    .where(sql`${makes.state} -> 'repair' ->> 'batchId' = ${batchId}`)
    .limit(1);
  const after = repair?.state.repair?.afterBatch;
  if (!after) return false;
  const [run] = await db.select({ trigger: testRuns.trigger }).from(testRuns).where(eq(testRuns.batchId, after)).limit(1);
  return run?.trigger === "schedule";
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
