import { DEFAULT_WALLET, WALLET_NAME } from "@dappdrill/core";
import { changeLabel, CHANGES, rowWallet, testOf, type Change, type RepairState, type TestRow, type TestRunRow } from "@dappdrill/db";
import Link from "next/link";
import { CopyButton } from "@/components/copy-button";
import { cx } from "@/components/ui";
import { buttonVariants } from "@/components/ui/button";
import { WalletIcon } from "@/components/web3-icons";
import { artifactUrl } from "@/lib/artifacts";
import { bugReport } from "@/lib/bug-report";
import { env } from "@/lib/env";
import { tidy } from "@/lib/format";
import { StateMark, shortReason } from "./status";
import { viewLines } from "./view-lines";

export interface Reported {
  run: TestRunRow;
  test: TestRow;
  change: Change;
}

/** What a group's heading doesn't say by itself. */
const HINT: Partial<Record<Change, string>> = {
  broke: "They passed the last time they ran",
  failed: "No earlier result to compare with",
  failing: "They failed the last time too",
  bug: "Each was kept because it fails on a fault of your app",
  unverified: "Nobody can call these a pass or a fail",
  fixed: "They failed the last time they ran",
};

/** On another deploy these headings say what they were compared with. */
const COMPARED: ReadonlySet<Change> = new Set<Change>(["broke", "failing", "fixed"]);

/** Failures open with what went wrong; everything else is a line. */
const OPEN: ReadonlySet<Change> = new Set<Change>(["broke", "failed", "failing", "bug"]);

/**
 * A run's results under what changed since the time before, what is new first. `elsewhere`: the run was against
 * another deploy, so it is compared with the last results on the app's own URL. `repair`: the one this run asked for.
 */
export function RunReport({ appId, appUrl, results, elsewhere, repair }: { appId: string; appUrl: string; results: Reported[]; elsewhere: boolean; repair?: RepairState }) {
  return (
    <div className="flex flex-col gap-8">
      {CHANGES.map((change) => {
        const rows = results.filter((r) => r.change === change);
        if (rows.length === 0) return null;
        const label = changeLabel(change, elsewhere);
        const hint = elsewhere && COMPARED.has(change) ? undefined : HINT[change];
        const list = (
          <ul className={cx("border-t", OPEN.has(change) ? "divide-y" : "py-1.5")}>
            {rows.map((r) => (OPEN.has(change) ? <Failure key={r.run.id} appId={appId} appUrl={appUrl} {...r} /> : <Line key={r.run.id} appId={appId} repair={repair} {...r} />))}
          </ul>
        );
        // What passed needs nothing from anyone, so it is a count until it is opened, unless it is all there is.
        if (change === "passed" && rows.length < results.length)
          return (
            <details key={change} className="group">
              <summary className="flex w-fit cursor-pointer items-baseline gap-2 pb-2.5 text-sm font-semibold">
                {label}
                <Count n={rows.length} />
                <span className="text-xs font-normal text-muted-foreground group-open:hidden">Show</span>
                <span className="hidden text-xs font-normal text-muted-foreground group-open:inline">Hide</span>
              </summary>
              {list}
            </details>
          );
        return (
          <section key={change} aria-labelledby={`report-${change}`}>
            <div className="flex flex-wrap items-baseline gap-x-2 pb-2.5">
              <h2 id={`report-${change}`} className="text-sm font-semibold">
                {label}
              </h2>
              <Count n={rows.length} />
              {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
            </div>
            {list}
          </section>
        );
      })}
    </div>
  );
}

const Count = ({ n }: { n: number }) => <span className="font-mono text-xs font-normal text-muted-foreground tabular-nums">{n}</span>;

/** The wallet the run had, or the test's own before the run said. */
const walletOf = ({ run, test }: Pick<Reported, "run" | "test">) => run.result?.wallet?.id ?? rowWallet(test);

function Wallet(r: Pick<Reported, "run" | "test">) {
  const wallet = walletOf(r);
  if (wallet === DEFAULT_WALLET) return null;
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-xs font-normal text-muted-foreground">
      <WalletIcon wallet={wallet} className="size-3.5" />
      {WALLET_NAME[wallet]}
    </span>
  );
}

/** A failure with what somebody needs to act on it: the step, what the app did, the page at that moment, and the bug as text. */
function Failure({ appId, appUrl, run, test, change }: Reported & { appId: string; appUrl: string }) {
  const here = `/apps/${appId}/tests/${test.id}?run=${run.id}`;
  const result = run.result ?? undefined;
  const url = (path?: string | null) => artifactUrl("runs", run.batchId, path);
  const spec = testOf(test);
  // Lines edited since the run no longer line up with its results.
  const lined = result && result.steps.length === spec.steps.length ? result.steps : undefined;
  const lines = viewLines("l", spec.steps, lined, url, result?.values);
  const at = lines.findIndex((l) => l.state === "failed");
  const wrong = at < 0 ? undefined : lines[at];
  const shot = wrong?.shot ?? url(result?.steps.findLast((s) => s.screenshot)?.screenshot);
  const video = url(result?.video);
  // This run doesn't say it failed on the same fault, so the bug is told beside what happened now.
  const faults = change === "bug" ? test.faults : [];
  return (
    <li className="flex flex-col gap-4 px-1.5 py-5 sm:flex-row sm:gap-6">
      <div className="flex min-w-0 flex-1 gap-3">
        <StateMark state="failed" size="lg" className="-mt-0.5" />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <h3 className="flex flex-wrap items-center gap-x-2 font-medium">
            <Link href={here} className="underline-offset-4 hover:underline">
              {test.name}
            </Link>
            <Wallet run={run} test={test} />
          </h3>
          {faults.map((f, i) => (
            <p key={i} className="max-w-3xl text-sm text-pretty">
              {f.what}
            </p>
          ))}
          {wrong ? (
            <div className="flex max-w-3xl flex-col gap-1 text-sm">
              <p className="text-pretty text-muted-foreground">
                Step {at + 1}: {wrong.text}
              </p>
              {wrong.note && <p className="text-pretty text-bad [overflow-wrap:anywhere]">{tidy(wrong.note)}</p>}
            </div>
          ) : (
            result?.reason && <p className="max-w-3xl text-sm text-pretty text-bad [overflow-wrap:anywhere]">{tidy(result.reason)}</p>
          )}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {lined && <CopyButton label="Copy bug report" text={bugReport({ test: test.name, faults, lines, wallet: WALLET_NAME[walletOf({ run, test })], start: new URL(test.startPath, run.url ?? appUrl).href, link: `${env.appUrl}${here}` })} />}
            {video && (
              <a href={video} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "ghost", size: "sm" })}>
                Watch the video
              </a>
            )}
          </div>
        </div>
      </div>
      {shot && (
        <Link href={here} className="block w-full shrink-0 overflow-hidden rounded-lg border sm:w-64" aria-label={`Open ${test.name}`}>
          <img src={shot} alt={wrong ? `The page at step ${at + 1}` : "The page where it ended"} loading="lazy" className="block aspect-[16/10] w-full bg-muted object-cover object-top" />
        </Link>
      )}
    </li>
  );
}

function Line({ appId, run, test, change, repair }: Reported & { appId: string; repair?: RepairState }) {
  const reason = run.result?.reason;
  return (
    <li className="px-1.5 py-px">
      <div className="relative flex min-h-11 items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-foreground/[0.04]">
        <StateMark state={run.status} size="lg" />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2">
            <Link href={`/apps/${appId}/tests/${test.id}?run=${run.id}`} className="truncate font-medium outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:underline">
              {test.name}
            </Link>
            <Wallet run={run} test={test} />
          </span>
          {change === "unverified" && reason && <span className="line-clamp-2 text-xs text-pretty text-muted-foreground">{tidy(shortReason(reason, false))}</span>}
        </div>
        {change === "unverified" && run.result?.repairable && <span className="shrink-0 text-xs text-warn">{repairWord(repair, test.id)}</span>}
      </div>
    </li>
  );
}

function repairWord(repair: RepairState | undefined, testId: string): string {
  switch (repair?.tests.find((t) => t.testId === testId)?.status) {
    case "waiting":
    case "repairing":
      return "Being repaired";
    case "repaired":
      return "Repaired since";
    case "not-repaired":
      return "Couldn't be repaired";
    default:
      // It only waited on the setup, which the repair recorded again.
      return repair?.then.includes(testId) ? "Run again since" : "Needs repair";
  }
}
