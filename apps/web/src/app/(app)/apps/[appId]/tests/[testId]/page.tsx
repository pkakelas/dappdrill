import { DEFAULT_WALLET, formatDuration, fundsFor, fundText, sentence, startOf, WALLET_NAME, WalletId, type LineResult } from "@dappdrill/core";
import { accountOf, db, isRepair, latestRuns, makes, onOwnUrl, rowWallet, settledRuns, testOf, testRuns, tests, type TestRow, type TestRunRow } from "@dappdrill/db";
import { and, desc, eq, isNotNull, or, type SQL } from "drizzle-orm";
import { ChevronLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/auto-refresh";
import { CopyButton } from "@/components/copy-button";
import { TestEditor } from "@/components/tests/lines-editor";
import { RepairButton } from "@/components/tests/repair-button";
import { SigningReviews } from "@/components/tests/run-details";
import { readLabel, readTest, STATE_LABEL, shortReason } from "@/components/tests/status";
import { TestActions } from "@/components/tests/test-actions";
import { standsAs } from "@/components/tests/test-item";
import { TestRunView, type Around } from "@/components/tests/test-run-view";
import { Results, StatusNote, TestStatus, type StatusWord } from "@/components/tests/test-status";
import { viewLines } from "@/components/tests/view-lines";
import { walletsLeft } from "@/lib/wallets";
import { WalletSwitcher, type WalletTest } from "@/components/tests/wallet-switcher";
import { WalletIcon } from "@/components/web3-icons";
import { cx } from "@/components/ui";
import { buttonVariants } from "@/components/ui/button";
import { artifactUrl } from "@/lib/artifacts";
import { bugReport } from "@/lib/bug-report";
import { env } from "@/lib/env";
import { hostFromUrl, timeAgo } from "@/lib/format";
import { unwritten } from "@/lib/lines";
import { requireApp } from "@/lib/session";
import { startChoices } from "@/lib/starts";

type Params = { appId: string; testId: string };
type Line = ReturnType<typeof testOf>["steps"][number];

async function load(appId: string, testId: string) {
  const { app } = await requireApp(appId);
  const [test] = await db()
    .select()
    .from(tests)
    .where(and(eq(tests.id, testId), eq(tests.appId, appId)));
  if (!test) notFound();
  return { test, app };
}

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { appId, testId } = await params;
  return { title: (await load(appId, testId)).test.name };
}

/** The test and its copies, one for each wallet, in the order the wallets are listed, with how each stands. */
async function family(test: TestRow): Promise<{ rows: TestRow[]; words: Map<string, StatusWord> }> {
  const root = test.variantOf ?? test.id;
  const found = await db()
    .select()
    .from(tests)
    .where(and(eq(tests.appId, test.appId), or(eq(tests.id, root), eq(tests.variantOf, root))));
  const rows = found.sort((a, b) => WalletId.options.indexOf(rowWallet(a)) - WalletId.options.indexOf(rowWallet(b)));
  const ids = rows.map((t) => t.id);
  const [latest, settled] = await Promise.all([latestRuns(db(), ids), settledRuns(db(), ids)]);
  const words = new Map(
    rows.map((t) => {
      const read = readTest(latest.get(t.id), settled.get(t.id));
      const stands = standsAs(t, read, settled.get(t.id));
      const word: StatusWord = read.active
        ? { label: readLabel(read), mark: read.mark }
        : stands === "repair"
          ? { label: "Needs repair", mark: "repair" }
          : stands === "bug"
            ? { label: "Bug found", mark: "failed" }
            : { label: readLabel(read), mark: read.mark };
      return [t.id, word];
    }),
  );
  return { rows, words };
}

const SETTLED = new Set<TestRunRow["status"]>(["passed", "failed", "unverified"]);

/** The reset or the cleanup as the run on screen left it: folded unless a line of it didn't pass. */
function around(prefix: string, lines: Line[], results: LineResult[] | undefined, url: (p?: string | null) => string | null): Around | undefined {
  if (lines.length === 0) return undefined;
  // Lines edited since the run no longer line up with its results. Nothing is there when they didn't have to be done.
  const ran = results && results.length === lines.length ? results : undefined;
  const failed = Boolean(ran?.some((s) => s.status !== "pass"));
  return {
    lines: viewLines(prefix, lines, ran, url),
    open: failed,
    status: ran ? (failed ? " · didn't finish" : " · done") : "",
  };
}

export default async function TestPage({ params, searchParams }: { params: Promise<Params>; searchParams: Promise<{ run?: string; edit?: string }> }) {
  const { appId, testId } = await params;
  const { run: runParam, edit } = await searchParams;
  const { test, app } = await load(appId, testId);
  const newest = (which: SQL | undefined, n: number) =>
    db()
      .select()
      .from(testRuns)
      .where(and(eq(testRuns.testId, test.id), which))
      .orderBy(desc(testRuns.createdAt))
      .limit(n);
  const [history, [elsewhere], [picked], [repair], kin] = await Promise.all([
    // How the test stands, and its row of results, read the runs on the app's own URL.
    newest(onOwnUrl, 15),
    // The newest run against another deploy (a preview, staging). Its result is kept with its run, and opened from there.
    newest(isNotNull(testRuns.url), 1),
    runParam ? newest(eq(testRuns.id, runParam), 1) : [],
    db()
      .select()
      .from(makes)
      .where(and(eq(makes.appId, appId), isRepair))
      .orderBy(desc(makes.createdAt))
      .limit(1),
    family(test),
  ]);

  const spec = testOf(test);
  // A run against another deploy counts here until a run on the app's own URL comes after it: followed while it is on, said in a line once it ended.
  const since = elsewhere && (!history[0] || elsewhere.createdAt > history[0].createdAt) ? elsewhere : undefined;
  const on = since?.status === "queued" || since?.status === "running";
  const latest = since && on ? since : history[0];
  const ended = since && !on && !runParam ? since : undefined;
  // The status reads from the latest finished result; a queued, running or stopped run shows beside it.
  const settled = history.find((r) => SETTLED.has(r.status));
  const state = readTest(latest, settled);
  // While a run is on, the page follows it; otherwise it shows the last result.
  const run = picked ?? (state.active ? latest : (settled ?? latest));
  const viewingOld = picked && picked.id !== latest?.id && picked.id !== settled?.id;
  const result = run?.result ?? undefined;
  const url = (path?: string | null) => (run ? artifactUrl("runs", run.batchId, path) : null);
  // Lines edited since the run no longer line up with its results.
  const lined = result && result.steps.length === spec.steps.length ? result.steps : undefined;
  // The run on screen failed and the test was kept for a bug: the bug is the explanation.
  const onBug = run?.status === "failed" && test.faults.length > 0;
  const editing = edit !== undefined && !state.active;
  // The headings the app's tests are listed under, offered while a test is edited.
  const groups = editing ? (await db().selectDistinct({ group: tests.group }).from(tests).where(eq(tests.appId, appId))).flatMap((t) => (t.group ? [t.group] : [])).sort() : [];
  const here = `/apps/${appId}/tests/${test.id}`;
  // On new accounts a test may say what its own starts with, in place of what the app sends every one.
  const starts = startChoices(app);

  const running = run?.status === "running";
  const lines = viewLines("l", spec.steps, lined, url, result?.values, running);
  // A run can't do the test as it is: its last one stopped for want of code, or a line was added or reworded since.
  const needsRepair = Boolean(settled?.result?.repairable) || unwritten(spec);
  const inRepair = repair?.state.repair?.tests.find((t) => t.testId === test.id);
  const repairing = Boolean(inRepair && (repair?.status === "queued" || repair?.status === "running"));
  // Why the last repair left it, unless the test was edited after that repair.
  const notRepaired = !repairing && inRepair?.status === "not-repaired" && repair?.finishedAt && repair.finishedAt > test.updatedAt ? inRepair.why : undefined;
  const wrong = lines.find((l) => l.state === "failed" || l.state === "unverified");
  // A failure counts once a second run goes the same way; when the first went another way, that is worth a line.
  const firstOther = result?.rerun && result.firstReason && result.firstReason !== result.reason ? shortReason(result.firstReason, true) : undefined;

  const lower = (r: TestRunRow) => STATE_LABEL[r.status].toLowerCase();

  // How it stands in a word, the way the app's list says it: what stops a run first, then the bug, then the last result.
  const step = wrong && run?.id === settled?.id ? ` at step ${lines.indexOf(wrong) + 1}` : "";
  const word: StatusWord = state.active
    ? { label: readLabel(state), mark: state.mark }
    : repairing
      ? { label: "Being repaired", mark: "running" }
      : needsRepair
        ? { label: "Needs repair", mark: "repair" }
        : state.settled === "failed" && test.faults.length > 0
          ? { label: "Bug found", mark: "failed" }
          : { label: `${readLabel(state)}${step}`, mark: state.mark };
  const inRepairs = word.mark === "repair" || repairing;

  const wallet = rowWallet(test);
  const switcher: WalletTest[] = kin.rows.map((t) => ({ id: t.id, wallet: rowWallet(t), word: t.id === test.id ? word : kin.words.get(t.id)! }));
  const left = walletsLeft([switcher.map((t) => t.wallet)]);
  // A test with another wallet than ours is a copy; once its original is deleted it has none.
  const original = test.variantOf ? kin.rows.find((t) => t.id === test.variantOf) : undefined;
  const copyOf = wallet === DEFAULT_WALLET && !test.variantOf ? undefined : original ? { id: original.id, name: original.name } : null;
  const meta = settled?.finishedAt && (
    <>
      {inRepairs && !settled.result?.repairable && `last result ${lower(settled)} `}
      {timeAgo(settled.finishedAt)}
      {!inRepairs && settled.result && ` · took ${formatDuration(settled.result.durationMs)}`}
    </>
  );

  return (
    <div className="page flex flex-col gap-8">
      {state.active && <AutoRefresh every={2000} />}

      <header className="flex flex-col gap-5">
        <Link href={`/apps/${appId}`} className="-ml-1 inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ChevronLeft className="size-4" aria-hidden="true" />
          Tests
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-pretty">{test.name}</h1>
            {copyOf !== undefined && (
              <p className="flex items-start gap-1.5 text-sm text-muted-foreground">
                <WalletIcon wallet={wallet} className="mt-0.5 size-4 shrink-0" />
                <span className="min-w-0 text-pretty">
                  Runs with {WALLET_NAME[wallet]}
                  {copyOf && (
                    <>
                      {" · Copy of "}
                      <Link href={`/apps/${appId}/tests/${copyOf.id}`} className="font-medium text-foreground underline-offset-4 hover:underline">
                        {copyOf.name}
                      </Link>
                    </>
                  )}
                </span>
              </p>
            )}
            <p className="max-w-3xl text-pretty text-muted-foreground">{test.goal}</p>
            {starts && spec.fund && (
              <p className="text-sm text-muted-foreground">
                Its account starts with{" "}
                {fundsFor(app.settings.fund ?? [], spec.fund)
                  .map(fundText)
                  .join(" and ") || "nothing"}
                .
              </p>
            )}
          </div>
          <TestActions appId={appId} testId={test.id} active={Boolean(state.active)} left={left} copies={kin.rows.some((t) => t.variantOf === test.id)} original={copyOf} />
        </div>
        {switcher.length > 1 && <WalletSwitcher appId={appId} testId={test.id} tests={switcher} left={left} />}
      </header>

      {editing ? (
        <TestEditor
          testId={test.id}
          back={here}
          test={{
            name: test.name,
            group: test.group ?? "",
            goal: test.goal,
            startPath: test.startPath,
            lines: spec.steps.map((l) => ({ type: l.type, text: sentence(l) })),
            fund: spec.fund ? spec.fund.map((f) => ({ chainId: f.chainId, token: f.token ?? "", amount: f.amount })) : null,
          }}
          starts={starts}
          groups={groups}
        />
      ) : (
        <>
          <TestStatus word={word} meta={meta} results={history.length > 1 && <Results here={here} runs={history} selected={run?.id} />}>
            {inRepairs && !viewingOld && (
              <StatusNote
                action={
                  repairing ? (
                    <Link
                      href={`/apps/${appId}`}
                      className={buttonVariants({
                        variant: "outline",
                        size: "sm",
                      })}
                    >
                      Watch the repair
                    </Link>
                  ) : (
                    <RepairButton appId={appId} testIds={[test.id]} />
                  )
                }
              >
                <p className="text-muted-foreground">
                  {repairing
                    ? "We're doing its steps in the browser and recording them again. It is run once afterwards."
                    : settled?.result?.repairable
                      ? "A recorded step no longer fits the page, so a run stops there. A repair does the test in the browser, records that step again, and runs the test once."
                      : "A step was added or reworded, so a run stops there. A repair does the test in the browser, records the step, and runs the test once."}
                </p>
                {notRepaired && <p>The last repair couldn&apos;t fix it: {notRepaired}</p>}
              </StatusNote>
            )}

            {/* A reason that is a step's is said by that step, below. Only one that isn't (blocked, a dangerous signature, a page error) gets said here. */}
            {result?.reason && run && !wrong && (run.status === "unverified" || (run.status === "failed" && !onBug)) && (
              <StatusNote title={run.status === "failed" ? "Why it failed" : "Why it couldn't be verified"} tone={run.status === "failed" ? "bad" : "warn"}>
                <p className="[overflow-wrap:anywhere]">{result.reason}</p>
              </StatusNote>
            )}

            {/* A failure on the bug the test was kept for is said once, as that bug. */}
            {test.faults.length > 0 && (
              <StatusNote
                title={word.label === "Bug found" ? undefined : state.settled === "passed" ? "Kept for a bug it found. It passes now." : "The bug this test was kept for"}
                // Only beside a run that failed on it: the steps copied are that run's, up to where it failed.
                action={
                  onBug && (
                    <CopyButton
                      label="Copy bug report"
                      text={bugReport({
                        test: test.name,
                        faults: test.faults,
                        lines,
                        wallet: WALLET_NAME[wallet],
                        start: new URL(test.startPath, run?.url ?? app.url).href,
                        link: `${env.appUrl}${here}${picked ? `?run=${picked.id}` : ""}`,
                      })}
                    />
                  )
                }
              >
                {test.faults.map((f, i) => (
                  <div key={i} className="flex flex-col gap-2">
                    <p className={cx("text-pretty", word.label === "Bug found" ? "text-base font-medium" : "text-muted-foreground")}>{f.what}</p>
                    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
                      {f.expected && (
                        <>
                          <dt className="text-muted-foreground">Expected</dt>
                          <dd className="text-pretty">{f.expected}</dd>
                        </>
                      )}
                      {f.saw && (
                        <>
                          <dt className="text-muted-foreground">The app</dt>
                          <dd className="min-w-0 text-pretty [overflow-wrap:anywhere]">{f.saw}</dd>
                        </>
                      )}
                    </dl>
                  </div>
                ))}
              </StatusNote>
            )}

            {firstOther && (
              <StatusNote>
                <p className="text-muted-foreground">It was run twice before it counted. The first time: {firstOther}.</p>
              </StatusNote>
            )}

            {ended && (
              <StatusNote
                action={
                  <Link href={`${here}?run=${ended.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                    See that result
                  </Link>
                }
              >
                <p className="text-muted-foreground">
                  Its latest run was against {hostFromUrl(ended.url!)}, {timeAgo(ended.createdAt)}: {lower(ended)}. That doesn&apos;t change how the test stands.
                </p>
              </StatusNote>
            )}

            {viewingOld && run && (
              <StatusNote
                action={
                  <Link
                    href={here}
                    className={buttonVariants({
                      variant: "outline",
                      size: "sm",
                    })}
                  >
                    Back to the latest
                  </Link>
                }
              >
                <p className="text-muted-foreground">
                  Showing the result from {timeAgo(run.createdAt)}
                  {run.url && ` against ${hostFromUrl(run.url)}`} below: {lower(run)}.
                </p>
                {run.url && <p className="text-muted-foreground">A run against another deploy doesn&apos;t change how the test stands.</p>}
              </StatusNote>
            )}

            {run?.url && !viewingOld && (
              <StatusNote>
                <p className="text-muted-foreground">This run is against {hostFromUrl(run.url)}. It doesn&apos;t change how the test stands.</p>
              </StatusNote>
            )}
          </TestStatus>

          <TestRunView
            key={run?.id}
            appUrl={run?.url ?? app.url}
            startPath={test.startPath}
            lines={lines}
            reset={accountOf(app) === "kept" ? around("r", startOf(app.suite, wallet).reset?.steps ?? [], result?.reset, url) : undefined}
            cleanup={around("c", spec.cleanup, result?.cleanup, url)}
            video={running ? null : url(result?.video)}
            poster={url(result?.steps.findLast((s) => s.screenshot)?.screenshot)}
            phone={!running && result?.phone ? { src: url(result.phone)!, name: WALLET_NAME[wallet] } : undefined}
            live={
              state.active && run?.id === latest?.id
                ? {
                    frame: url(run?.liveFrame),
                    queued: run?.status === "queued",
                  }
                : undefined
            }
            stale={Boolean(result && !lined)}
            pick={wrong?.shot ? wrong.key : undefined}
          >
            {result && <SigningReviews reviews={result.signingReviews} />}
          </TestRunView>
        </>
      )}
    </div>
  );
}
