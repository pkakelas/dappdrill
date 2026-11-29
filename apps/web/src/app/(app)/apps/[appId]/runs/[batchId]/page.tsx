import { DEFAULT_WALLET, WALLET_NAME } from "@dappdrill/core";
import { appTests, db, listBatches, rowWallet, testRuns, tests } from "@dappdrill/db";
import { and, eq } from "drizzle-orm";
import { ChevronLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { AutoRefresh } from "@/components/auto-refresh";
import { BatchStatus } from "@/components/tests/batch-status";
import { RerunButton } from "@/components/tests/rerun-button";
import { STATE_LABEL, STATE_TEXT, StateMark, shortReason } from "@/components/tests/status";
import { cx } from "@/components/ui";
import { WalletIcon } from "@/components/web3-icons";
import { dateTime, hostFromUrl, minutesBetween, plural, tidy, timeAgo, TRIGGER_LABEL } from "@/lib/format";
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

/** One run: its results, one per test, in page order. */
export default async function RunPage({ params }: { params: Promise<Params> }) {
  const { appId, batchId } = await params;
  const batch = await load(appId, batchId);
  const [results, ordered] = await Promise.all([
    db()
      .select({ run: testRuns, test: tests })
      .from(testRuns)
      .innerJoin(tests, eq(tests.id, testRuns.testId))
      .where(and(eq(testRuns.appId, appId), eq(testRuns.batchId, batchId))),
    appTests(db(), appId),
  ]);
  const rank = new Map(ordered.map((t, i) => [t.id, i]));
  results.sort((a, b) => rank.get(a.test.id)! - rank.get(b.test.id)!);
  // Worth running again: what didn't pass, less the tests a repair has to write again first.
  const again = batch.active > 0 ? 0 : results.filter(({ run }) => (run.status === "failed" || run.status === "unverified" || run.status === "stopped") && !run.result?.repairable).length;

  return (
    <div className="page flex flex-col gap-8">
      {batch.active > 0 && <AutoRefresh every={2000} />}
      <header className="flex flex-col gap-5">
        <Link href={`/apps/${appId}/runs`} className="-ml-1 inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ChevronLeft className="size-4" aria-hidden="true" />
          Runs
        </Link>
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
            <h1 className="min-w-0 text-2xl font-semibold tracking-tight text-pretty">
              {TRIGGER_LABEL[batch.trigger]}
              {batch.url && <span className="font-normal text-muted-foreground"> against {hostFromUrl(batch.url)}</span>}
            </h1>
            {again > 0 && <RerunButton appId={appId} batchId={batchId} label={again === results.length ? "Run again" : `Run ${plural(again, "test")} again`} />}
          </div>
          <p className="flex flex-wrap items-center gap-x-2 text-muted-foreground">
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
        </div>
      </header>
      <ul className="divide-y rounded-xl border bg-card shadow-xs">
        {results.map(({ run, test }) => {
          const reason = run.result?.reason;
          // The wallet the run had, or the test's own before the run said.
          const wallet = run.result?.wallet?.id ?? rowWallet(test);
          return (
            <li key={run.id} className="p-1.5">
              <div className="relative flex min-h-11 items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-foreground/[0.04]">
                <StateMark state={run.status} size="lg" />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex min-w-0 items-center gap-2">
                    <Link href={`/apps/${appId}/tests/${test.id}?run=${run.id}`} className="truncate font-medium outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:underline">
                      {test.name}
                    </Link>
                    {wallet !== DEFAULT_WALLET && (
                      <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                        <WalletIcon wallet={wallet} className="size-3.5" />
                        {WALLET_NAME[wallet]}
                      </span>
                    )}
                  </span>
                  {reason && (run.status === "failed" || run.status === "unverified") && (
                    <span className={cx("truncate text-xs", run.status === "failed" ? "text-bad" : "text-muted-foreground")}>
                      {run.result?.repairable && "Needs repair · "}
                      {tidy(shortReason(reason, run.status === "failed"))}
                    </span>
                  )}
                </div>
                <span className={cx("shrink-0 text-xs", STATE_TEXT[run.status])}>{STATE_LABEL[run.status]}</span>
                <span className="hidden w-20 shrink-0 text-right text-xs text-muted-foreground tabular-nums sm:inline">{run.finishedAt ? timeAgo(run.finishedAt) : ""}</span>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
