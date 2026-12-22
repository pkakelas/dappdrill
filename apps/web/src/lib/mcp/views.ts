/**
 * What the MCP tools hand a coding agent: the app's rows said the way the pages say them (Passed, Failed, Couldn't
 * verify), small enough to read in one go. No key or header is in any of them, and of an app's settings only how its
 * tests start (the account, what it is paid, the chains, the wallets).
 */
import "server-only";
import { chainName, DEFAULT_WALLET, fundText, isCode, sentence, VERDICT_LABEL, type Action, type Check, type Fund, type LineResult, type TestResult } from "@dappdrill/core";
import {
  accountOf,
  appTests,
  apps,
  changeLabel,
  changeOf,
  chainsOf,
  countChanges,
  db,
  headline,
  latestRuns,
  makes,
  member,
  organization,
  outcomesBefore,
  rowWallet,
  settledRuns,
  testRuns,
  tests,
  type Change,
  type TestRow,
  type TestRunRow,
} from "@dappdrill/db";
import { and, asc, eq, inArray } from "drizzle-orm";
import { readLabel, readTest, STATE_LABEL } from "@/components/tests/status";
import { remoteArtifact } from "../artifact-store";
import { artifactUrl } from "../artifacts";
import { env } from "../env";
import { unwritten } from "../lines";
import type { App } from "../session";

const link = (path: string) => `${env.appUrl}${path}`;
const when = (d: Date | null | undefined) => d?.toISOString();

/** The longest piece of what a page read that is handed over: the end of it is the footer more often than the fault. */
const PAGE_KEPT = 6000;
const clip = (text: string, n: number) => (text.length > n ? `${text.slice(0, n)}… (${text.length - n} more characters)` : text);

/** A link to a file a run wrote. On the worker's own address it opens for anyone until the end of the next hour; on ours it needs a login. */
function file(batchId: string, path: string | undefined): string | undefined {
  if (!path) return undefined;
  return remoteArtifact(`runs/${batchId}/${path.replace(/^\/+/, "")}`) ?? link(artifactUrl("runs", batchId, path)!);
}

// ---------------------------------------------------------------- apps and tests

const fundOf = (f: Fund) => ({ chainId: f.chainId, token: f.token, amount: f.amount, says: fundText(f) });

/**
 * How an app's tests start, for an agent to choose what a test is made with: the account, what a new one is paid,
 * the chains and the wallets. It says whether there is a key that pays, never the key, and a chain by its name, not
 * its RPC (an address that may hold a key of its own).
 */
function testedAs(app: App) {
  const account = accountOf(app);
  const chains = chainsOf(app).filter((c) => !c.fallback);
  return {
    /** new: every test starts on an account of its own. kept: all tests run as one account, put back before each. */
    account,
    newAccountGets: account === "new" ? (app.settings.fund ?? []).map(fundOf) : undefined,
    /** Without a key that pays new accounts, a test's account can only start with nothing. */
    canPayNewAccounts: account === "new" ? Boolean(app.liveKeyEnc) : undefined,
    chains: chains.map((c) => ({ chainId: c.id, name: c.name ?? chainName(c.id) })),
    wallets: {
      /** Tests are made with the DappDrill wallet, which the app lists under this brand's name. */
      madeWith: DEFAULT_WALLET,
      listedAs: app.settings.wallets[0] ?? "metamask",
      /** The real extensions a kept test is copied for, when it has to do with the wallet. */
      alsoTestedWith: app.settings.testWith ?? [],
    },
    /** The owner's note on how funds for testing are had. */
    gettingFunds: app.settings.funding || undefined,
  };
}

/** Every app of every organization the user is in, with how its tests stand. */
export async function appsView(userId: string) {
  const rows = await db()
    .select({ app: apps, org: organization.name })
    .from(apps)
    .innerJoin(member, and(eq(member.organizationId, apps.organizationId), eq(member.userId, userId)))
    .innerJoin(organization, eq(organization.id, apps.organizationId))
    .orderBy(asc(organization.name), asc(apps.createdAt));
  return Promise.all(
    rows.map(async ({ app, org }) => {
      const ids = (await db().select({ id: tests.id }).from(tests).where(eq(tests.appId, app.id))).map((t) => t.id);
      const [latest, settled] = await Promise.all([latestRuns(db(), ids), settledRuns(db(), ids)]);
      const reads = ids.map((id) => readTest(latest.get(id), settled.get(id)));
      const n = (of: string) => reads.filter((r) => r.settled === of).length;
      return {
        appId: app.id,
        name: app.name,
        url: app.url,
        organization: org,
        tests: { total: ids.length, passed: n("passed"), failed: n("failed"), couldntVerify: n("unverified"), notRunYet: n("never"), runningNow: reads.filter((r) => r.active).length },
        testedAs: testedAs(app),
        page: link(`/apps/${app.id}`),
      };
    }),
  );
}

function testLine(t: TestRow, latest: TestRunRow | undefined, settled: TestRunRow | undefined) {
  const read = readTest(latest, settled);
  const result = settled?.result;
  return {
    testId: t.id,
    name: t.name,
    group: t.group ?? undefined,
    wallet: rowWallet(t),
    status: readLabel(read),
    /** Why it isn't Passed, in the run's words. */
    reason: read.settled === "passed" ? undefined : result?.reason,
    /** A run can't do it as it stands: repair_tests writes it as code again. */
    needsRepair: Boolean(result?.repairable) || unwritten(t) || undefined,
    /** It was kept because it fails every time on a fault of the app. */
    bugFound: t.faults.length ? t.faults : undefined,
    lastRun: settled ? { runId: settled.batchId, at: when(settled.finishedAt ?? settled.createdAt) } : undefined,
    /** The run it is queued or running in now. */
    nowInRun: read.active ? latest?.batchId : undefined,
  };
}

/** The app's tests in their order, each with how it stands. */
export async function testsView(app: App) {
  const rows = await appTests(db(), app.id);
  const ids = rows.map((t) => t.id);
  const [latest, settled] = await Promise.all([latestRuns(db(), ids), settledRuns(db(), ids)]);
  return { app: { appId: app.id, name: app.name, url: app.url, testedAs: testedAs(app) }, tests: rows.map((t) => testLine(t, latest.get(t.id), settled.get(t.id))) };
}

const lineOf = (l: Action | Check) => ({ type: l.type, says: sentence(l), code: isCode(l) });

/** One test: what a user is after, its lines in plain words, and how it stands. */
export async function testView(t: TestRow) {
  const [latest, settled] = await Promise.all([latestRuns(db(), [t.id]), settledRuns(db(), [t.id])]);
  return {
    ...testLine(t, latest.get(t.id), settled.get(t.id)),
    goal: t.goal,
    startsAt: t.startPath,
    /** What its own new account is sent on top of what the app sends every new account. None listed: nothing at all. Left out: what the app sends. */
    startsWith: t.fund?.map(fundOf),
    lines: t.steps.map(lineOf),
    copyOf: t.variantOf ?? undefined,
    page: link(`/apps/${t.appId}/tests/${t.id}`),
  };
}

// ---------------------------------------------------------------- runs

/** The results of one run (a batch), oldest first, with each test's name. None when there is no such run of this app. */
async function batchRows(batchId: string) {
  return db()
    .select({ run: testRuns, name: tests.name, wallet: tests.wallet, faults: tests.faults })
    .from(testRuns)
    .innerJoin(tests, eq(tests.id, testRuns.testId))
    .where(eq(testRuns.batchId, batchId))
    .orderBy(asc(testRuns.createdAt), asc(tests.position));
}

const ACTIVE = ["queued", "running"];

/** The changes a status doesn't say by itself. */
const TOLD: ReadonlySet<Change> = new Set<Change>(["broke", "failing", "bug", "fixed"]);

/** A run as its page reports it: whether it is done, what it comes to in a line, how many of each, and a line per test with what changed since the time before. */
export async function runView(batchId: string) {
  const rows = await batchRows(batchId);
  const first = rows[0]?.run;
  if (!first) return undefined;
  const before = await outcomesBefore(
    db(),
    batchId,
    rows.map((r) => r.run.testId),
    first.createdAt,
  );
  const changes = rows.map((r) => changeOf({ status: r.run.status, before: before.get(r.run.testId), bug: r.faults.length > 0 }));
  const n = (status: string) => rows.filter((r) => r.run.status === status).length;
  const going = rows.filter((r) => ACTIVE.includes(r.run.status)).length;
  return {
    runId: batchId,
    appId: first.appId,
    /** The deploy it ran against, when that isn't the app's own URL. Such a run doesn't change how the tests stand. */
    against: first.url ?? undefined,
    done: going === 0,
    summary: headline(countChanges(changes), Boolean(first.url)),
    counts: { total: rows.length, passed: n("passed"), failed: n("failed"), couldntVerify: n("unverified"), stopped: n("stopped"), stillGoing: going },
    tests: rows.map(({ run, name, wallet }, i) => ({
      testId: run.testId,
      name,
      wallet: rowWallet({ wallet }),
      status: STATE_LABEL[run.status],
      /** Against the last result on the app's own URL. */
      change: TOLD.has(changes[i]!) ? changeLabel(changes[i]!, Boolean(first.url)) : undefined,
      reason: run.status === "passed" ? undefined : run.result?.reason,
      needsRepair: (run.status === "unverified" && run.result?.repairable) || undefined,
      seconds: run.result?.durationMs ? Math.round(run.result.durationMs / 1000) : undefined,
    })),
    page: link(`/apps/${first.appId}/runs/${batchId}`),
  };
}

/** True while any result of the run is queued or running. */
export async function runGoing(batchId: string): Promise<boolean> {
  const [row] = await db()
    .select({ id: testRuns.id })
    .from(testRuns)
    .where(and(eq(testRuns.batchId, batchId), inArray(testRuns.status, ["queued", "running"])))
    .limit(1);
  return Boolean(row);
}

function lineResult(batchId: string, line: Action | Check | undefined, r: LineResult, stoppedHere: boolean) {
  return {
    type: line?.type,
    says: line ? sentence(line) : undefined,
    status: r.status,
    found: r.note || undefined,
    // The rest is for the line somebody has to look at: what was done there, what the page read, the picture.
    ...(stoppedHere ? { did: r.did.length ? r.did : undefined, pageRead: r.page ? clip(r.page, PAGE_KEPT) : undefined, screenshot: file(batchId, r.screenshot) } : {}),
  };
}

/** The reviews of what the wallet was asked to sign that are worth a look. One that looks consistent is only counted. */
function signatures(batchId: string, result: TestResult) {
  if (result.signingReviews.length === 0) return undefined;
  const flagged = result.signingReviews.filter((s) => s.verdict !== "consistent");
  return {
    asked: result.signingReviews.length,
    flagged: flagged.map((s) => ({ verdict: VERDICT_LABEL[s.verdict], title: s.title, summary: s.summary, button: s.ui.buttonLabel, atLine: s.stepIndex === undefined ? undefined : s.stepIndex + 1, screenshot: file(batchId, s.ui.screenshot) })),
  };
}

/** One test's result in a run, line by line: where it stopped, what was found there and what the page read. */
export async function resultView(batchId: string, testId: string) {
  const [row] = await db()
    .select({ run: testRuns, test: tests })
    .from(testRuns)
    .innerJoin(tests, eq(tests.id, testRuns.testId))
    .where(and(eq(testRuns.batchId, batchId), eq(testRuns.testId, testId)));
  if (!row) return undefined;
  const { run, test } = row;
  const result = run.result;
  // The first line that didn't pass is where to look. The lines after it were skipped.
  const stopped = result?.steps.findIndex((s) => s.status === "fail" || s.status === "unsure") ?? -1;
  return {
    runId: batchId,
    testId,
    name: test.name,
    goal: test.goal,
    wallet: rowWallet(test),
    status: STATE_LABEL[run.status],
    against: run.url ?? undefined,
    reason: result?.reason,
    /** A failure is run once more before it counts: why the first of the two runs failed. */
    firstRunFailedOn: result?.firstReason,
    needsRepair: result?.repairable || undefined,
    bugFound: test.faults.length ? test.faults : undefined,
    stoppedAtLine: stopped >= 0 ? stopped + 1 : undefined,
    // The lines are the test's as it is now. Edited since the run, a line here may not be the one that ran.
    lines: result?.steps.map((r, i) => lineResult(batchId, test.steps[i], r, i === stopped)),
    beforeTheTest: result?.reset.some((r) => r.status !== "pass") ? result.reset.map((r) => ({ status: r.status, found: r.note || undefined })) : undefined,
    signatures: result ? signatures(batchId, result) : undefined,
    video: file(batchId, result?.video),
    page: link(`/apps/${run.appId}/tests/${testId}`),
  };
}

// ---------------------------------------------------------------- makes and repairs

type MakeRow = typeof makes.$inferSelect;

/** A make or a repair that hasn't ended. */
export const jobGoing = (job: Pick<MakeRow, "status">): boolean => job.status === "queued" || job.status === "running";

/** How a make (tests being written) or a repair stands. */
export function jobView(job: MakeRow) {
  const repair = job.state.repair;
  const base = { jobId: job.id, appId: job.appId, kind: repair ? "repair" : "make", status: job.status, done: !jobGoing(job), error: job.error ?? undefined, saying: jobGoing(job) ? job.state.said : undefined };
  if (repair) {
    return {
      ...base,
      tests: repair.tests.map((t) => ({ testId: t.testId, name: t.name, status: t.status, why: t.why })),
      /** The run of the tests that follows a repair: get_run tells how they went. */
      thenRunId: repair.batchId,
      page: link(`/apps/${job.appId}`),
    };
  }
  return {
    ...base,
    /** The one goal a test is being made for. With none, the app is looked over and a test made for each goal found. */
    goal: job.goal ?? undefined,
    /** What make_test was told for this one test: what its account starts with, and the wallets it is copied for once kept. */
    startsWith: job.state.fund?.map(fundOf),
    copiesFor: job.state.wallets,
    stage: job.state.stage,
    goals: job.state.goals.map((g) => ({
      goal: g.goal,
      status: g.status,
      testId: g.testId,
      /** How the kept test stands: it passes, or it fails every time on a fault of the app (a bug found). */
      stands: g.stands,
      whyNoTest: g.whyNot,
      /** The one question whose answer would let the test be made: say it in the goal and make it again. */
      ask: g.tried?.ask,
    })),
    page: link(`/apps/${job.appId}`),
  };
}
