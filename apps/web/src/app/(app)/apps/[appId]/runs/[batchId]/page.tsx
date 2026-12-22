import { appTests, changeOf, countChanges, db, headline, listBatches, makes, outcomesBefore, testRuns, tests } from "@dappdrill/db";
import { and, eq, sql } from "drizzle-orm";
import { ChevronLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { AutoRefresh } from "@/components/auto-refresh";
import { BatchStatus } from "@/components/tests/batch-status";
import { RerunButton } from "@/components/tests/rerun-button";
import { RunReport, type Reported } from "@/components/tests/run-report";
import { dateTime, hostFromUrl, minutesBetween, plural, timeAgo, TRIGGER_LABEL } from "@/lib/format";
import { requireApp } from "@/lib/session";

type Params = { appId: string; batchId: string };

const load = cache(async (appId: string, batchId: string) => {
  await requireApp(appId);
  const [batch] = (await listBatches(db(), appId, 500)).filter((b) => b.batchId === batchId);
  if (!batch) notFound();
  return batch;
});

/** The tab says which run: there are often several open side by side. */
export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { appId, batchId } = await params;
  const batch = await load(appId, batchId);
  return {
    title: `${TRIGGER_LABEL[batch.trigger]}, ${dateTime(batch.startedAt)}`,
  };
}

/** One run as a report: what stopped passing since the time before, then what was wrong already, and what passed as a count. */
export default async function RunPage({ params }: { params: Promise<Params> }) {
  const { appId, batchId } = await params;
  const batch = await load(appId, batchId);
  const { app } = await requireApp(appId);
  const [rows, ordered, [mended]] = await Promise.all([
    db()
      .select({ run: testRuns, test: tests })
      .from(testRuns)
      .innerJoin(tests, eq(tests.id, testRuns.testId))
      .where(and(eq(testRuns.appId, appId), eq(testRuns.batchId, batchId))),
    appTests(db(), appId),
    // The repair this run asked for, when a recorded step no longer fit the page.
    db()
      .select({ status: makes.status, state: makes.state })
      .from(makes)
      .where(and(eq(makes.appId, appId), sql`${makes.state} -> 'repair' ->> 'afterBatch' = ${batchId}`))
      .limit(1),
  ]);
  const before = await outcomesBefore(
    db(),
    batchId,
    rows.map((r) => r.test.id),
    batch.startedAt,
  );
  const rank = new Map(ordered.map((t, i) => [t.id, i]));
  const results: Reported[] = rows.map(({ run, test }) => ({ run, test, change: changeOf({ status: run.status, before: before.get(test.id), bug: test.faults.length > 0 }) }));
  results.sort((a, b) => rank.get(a.test.id)! - rank.get(b.test.id)!);
  // Worth running again: what didn't pass, less the tests a repair has to write again first.
  const again = batch.active > 0 ? 0 : results.filter(({ run }) => (run.status === "failed" || run.status === "unverified" || run.status === "stopped") && !run.result?.repairable).length;
  const repair = mended?.state.repair;
  const repairing = mended?.status === "queued" || mended?.status === "running";

  return (
    <div className="page flex flex-col gap-8">
      {(batch.active > 0 || repairing) && <AutoRefresh every={2000} />}
      <header className="flex flex-col gap-5">
        <Link href={`/apps/${appId}/runs`} className="-ml-1 inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ChevronLeft className="size-4" aria-hidden="true" />
          Runs
        </Link>
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
            <h1 className="min-w-0 text-2xl font-semibold tracking-tight text-pretty">{headline(countChanges(results.map((r) => r.change)), Boolean(batch.url))}</h1>
            {again > 0 && <RerunButton appId={appId} batchId={batchId} label={again === results.length ? "Run again" : `Run ${plural(again, "test")} again`} />}
          </div>
          <p className="flex flex-wrap items-center gap-x-2 text-muted-foreground">
            <span>
              {TRIGGER_LABEL[batch.trigger]}
              {batch.url && ` against ${hostFromUrl(batch.url)}`}
            </span>
            <span aria-hidden="true">·</span>
            <span title={dateTime(batch.startedAt)}>{timeAgo(batch.startedAt)}</span>
            {batch.finishedAt && (
              <>
                <span aria-hidden="true">·</span>
                <span>took {minutesBetween(batch.startedAt, batch.finishedAt)}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <BatchStatus batch={batch} />
          </p>
          {repair && (
            <p className="text-sm text-muted-foreground">
              {repairing
                ? "Your app changed under this run, so the steps that no longer fit are being recorded again. "
                : `A repair followed this run: ${repair.tests.filter((t) => t.status === "repaired").length} of ${plural(repair.tests.length, "test")} repaired. `}
              <Link href={!repairing && repair.batchId ? `/apps/${appId}/runs/${repair.batchId}` : `/apps/${appId}`} className="font-medium text-foreground underline-offset-4 hover:underline">
                {repairing ? "Watch the repair" : repair.batchId ? "See the run after it" : "See how the tests stand"}
              </Link>
            </p>
          )}
        </div>
      </header>
      <RunReport appId={appId} appUrl={app.url} results={results} elsewhere={Boolean(batch.url)} repair={repair} />
    </div>
  );
}
