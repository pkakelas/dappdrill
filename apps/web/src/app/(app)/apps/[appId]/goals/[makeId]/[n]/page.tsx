import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import type { Tried } from "@dappdrill/core";
import { db, makes } from "@dappdrill/db";
import { and, desc, eq, inArray } from "drizzle-orm";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BrowserWindow } from "@/components/site-preview";
import { AnswerGoal, GoalMenu } from "@/components/tests/goal-actions";
import { LINE_LABEL, LINE_STATE, StateMark } from "@/components/tests/status";
import { StatusNote, TestStatus } from "@/components/tests/test-status";
import { cx } from "@/components/ui";
import { Button } from "@/components/ui/button";
import { artifactUrl } from "@/lib/artifacts";
import { env } from "@/lib/env";
import { plural, timeAgo } from "@/lib/format";
import { goalGroups, sinceLook } from "@/lib/open-goals";
import { requireApp } from "@/lib/session";

type Params = { appId: string; makeId: string; n: string };

/** A goal a make left without a test, by the make and the goal's place in its list (from 1, like its folder). */
async function load({ appId, makeId, n }: Params) {
  const { app } = await requireApp(appId);
  const index = Number(n) - 1;
  const [make] = await db()
    .select()
    .from(makes)
    .where(and(eq(makes.id, makeId), eq(makes.appId, appId)));
  const goal = make?.state.goals[index];
  if (!make || !goal || goal.status !== "not-kept") notFound();
  // Makes on an app go one at a time, so a try made now waits for the one going.
  const [busy] = await db()
    .select({ id: makes.id })
    .from(makes)
    .where(and(eq(makes.appId, appId), inArray(makes.status, ["queued", "running"])))
    .limit(1);
  // Everything waiting on an answer, in the order of the app's list, to go through one after another.
  const recent = (await db().select().from(makes).where(eq(makes.appId, appId)).orderBy(desc(makes.createdAt)).limit(20)).filter((m) => !m.state.repair);
  const queue = goalGroups(appId, sinceLook(recent)).flatMap((g) => g.goals);
  return { app, make, goal, index, busy: Boolean(busy), queue };
}

/** The newest recording of the goal: its last run, else its first try. Older makes kept no note of it, so it is read off the folder. */
async function recording(makeId: string, n: number): Promise<string | undefined> {
  const dir = path.join(env.artifactsDir, "makes", makeId, `make-${n}`);
  for (const sub of ["videos", "draft/videos"]) {
    const files = await readdir(path.join(dir, sub)).catch(() => []);
    const dated = await Promise.all(
      files
        .filter((f) => f.endsWith(".webm"))
        .map(async (f) => ({
          f,
          at: (await stat(path.join(dir, sub, f))).mtimeMs,
        })),
    );
    const newest = dated.sort((a, b) => b.at - a.at)[0];
    if (newest) return `make-${n}/${sub}/${newest.f}`;
  }
}

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  return { title: (await load(await params)).goal.goal };
}

/**
 * Something we couldn't write a test for, in the shape of a test's page: how it stands and why in one block,
 * with the field that answers it, then the steps as they last stood beside what our browser saw.
 */
export default async function GoalPage({ params }: { params: Promise<Params> }) {
  const p = await params;
  const { app, make, goal, index, busy, queue } = await load(p);
  const n = index + 1;
  const video = artifactUrl("makes", make.id, await recording(make.id, n));
  const frame = artifactUrl("makes", make.id, goal.frame);
  const tried = goal.tried;
  const off = tried?.lines.find((l) => l.runs.at(-1) !== "pass" && l.runs.at(-1) !== "skipped");
  const making = make.status === "queued" || make.status === "running";
  const steps = tried && tried.lines.length > 0 ? tried : undefined;
  const offAt = off && tried ? tried.lines.indexOf(off) : -1;
  // Where this is among what waits on the owner, and where to go once it is answered or dismissed.
  const at = queue.findIndex((g) => g.ref.makeId === make.id && g.ref.index === index);
  const prev = at > 0 ? queue[at - 1] : undefined;
  const after = at >= 0 ? queue[at + 1] : undefined;
  const next = (after ?? queue.find((_, i) => i !== at))?.href ?? `/apps/${app.id}`;
  const open = !goal.dismissed && !making;

  return (
    <div className="page flex flex-col gap-8">
      <header className="flex flex-col gap-5">
        <div className="flex items-center justify-between gap-4">
          <Link href={`/apps/${app.id}`} className="-ml-1 inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ChevronLeft className="size-4" aria-hidden="true" />
            Tests
          </Link>
          {at >= 0 && queue.length > 1 && (
            <nav aria-label="What needs you" className="flex items-center gap-1 text-sm text-muted-foreground">
              <span className="mr-1.5 tabular-nums">
                {at + 1} of {queue.length} that need you
              </span>
              <Pager href={prev?.href} label="Previous">
                <ChevronLeft aria-hidden="true" />
              </Pager>
              <Pager href={after?.href} label="Next">
                <ChevronRight aria-hidden="true" />
              </Pager>
            </nav>
          )}
        </div>
        <div className="flex items-start justify-between gap-6">
          <div className="flex min-w-0 flex-col gap-2">
            <h1 className="max-w-3xl text-2xl font-semibold tracking-tight text-pretty">{goal.goal}</h1>
            {goal.why && <p className="max-w-3xl text-pretty text-muted-foreground">{goal.why}</p>}
          </div>
          {open && <GoalMenu appId={app.id} goal={{ makeId: make.id, index }} next={next} />}
        </div>
      </header>

      <TestStatus
        word={open ? { label: "Waits on your answer", mark: "answer" } : { label: goal.dismissed ? "Dismissed" : "Being generated again", mark: "never", tone: "text-foreground" }}
        meta={
          <>
            no test yet · tried {timeAgo(make.finishedAt ?? make.createdAt)}
            {tried && tried.runs > 0 && ` · run ${plural(tried.runs, "time")}`}
          </>
        }
      >
        {/* What we went looking for beside what we found, so the question below is which of the two is right. */}
        <StatusNote title={goal.suspicion ? "What we saw" : "Why there's no test"}>
          <dl className={cx("flex flex-col gap-3", goal.suspicion && "pt-1")}>
            {goal.suspicion && <Reading label="Looked wrong in the app">{goal.suspicion}</Reading>}
            <Reading label={goal.suspicion ? "When we tested it" : undefined}>
              <p>{goal.whyNot ?? "It didn't go the same way twice, so no test was kept."}</p>
              {off && (
                <p className="text-muted-foreground">
                  It went differently at{" "}
                  <a href={`#step-${offAt + 1}`} className="text-foreground underline decoration-foreground/30 underline-offset-4 hover:decoration-foreground">
                    “{off.text}”
                  </a>
                  {off.note ? `: ${off.note}` : "."}
                </p>
              )}
            </Reading>
          </dl>
        </StatusNote>

        {/* The engine's own question about this goal, else whether what looked wrong is a bug, else a plain prompt. */}
        <StatusNote title={tried?.ask ?? (goal.suspicion ? "Is it a bug in the app?" : "Anything we should know?")}>
          {!tried?.ask && !goal.suspicion && <p className="text-muted-foreground">Whatever it takes to do this in your app: a step first, the amount to use, how long it takes to show.</p>}
          {open ? (
            <div className="pt-2">
              <AnswerGoal appId={app.id} goal={goal.goal} retries={{ makeId: make.id, index }} ask={tried?.ask} suspected={Boolean(goal.suspicion)} next={next} waits={busy} />
            </div>
          ) : (
            <p className="text-muted-foreground">{goal.dismissed ? "This was dismissed or answered already." : "You can answer once the tests are generated."}</p>
          )}
        </StatusNote>
      </TestStatus>

      <div className={cx("grid items-start gap-10", steps && "lg:grid-cols-[minmax(0,1fr)_minmax(0,28rem)] xl:grid-cols-[minmax(0,1fr)_minmax(0,32rem)]")}>
        {steps && <WhatWeTried tried={steps} off={offAt} />}
        <figure className={cx("flex min-w-0 flex-col gap-3", steps ? "order-first lg:sticky lg:top-20 lg:order-none" : "max-w-2xl")}>
          <BrowserWindow url={app.url}>
            {video ? (
              <video src={video} poster={frame ?? undefined} controls muted playsInline className="block aspect-[16/10] w-full bg-black object-contain" />
            ) : frame ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={frame} alt="Where the browser stopped" className="block aspect-[16/10] w-full bg-muted object-cover object-top" />
            ) : (
              <div className="flex aspect-[16/10] items-center justify-center bg-muted text-sm text-muted-foreground">No recording was kept.</div>
            )}
          </BrowserWindow>
          {(video || frame) && <figcaption className="px-1 text-sm text-muted-foreground">{video ? "The last time we tried it." : "Where the browser stopped."}</figcaption>}
        </figure>
      </div>
    </div>
  );
}

/** One side of what we saw, labelled when there are two. */
function Reading({ label, children }: { label?: string; children: React.ReactNode }) {
  return (
    <div className={cx("flex flex-col gap-1", label && "sm:grid sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-4")}>
      {label && <dt className="text-muted-foreground">{label}</dt>}
      <dd className="flex flex-col gap-1">{children}</dd>
    </div>
  );
}

/** A step through what needs the owner, greyed where there is none that way. */
function Pager({ href, label, children }: { href?: string; label: string; children: React.ReactNode }) {
  return href ? (
    <Button asChild variant="ghost" size="icon-sm" aria-label={label} title={label}>
      <Link href={href}>{children}</Link>
    </Button>
  ) : (
    <Button type="button" variant="ghost" size="icon-sm" aria-label={label} disabled>
      {children}
    </Button>
  );
}

const DOT = {
  pass: "bg-good-bar",
  fail: "bg-bad-mid",
  unsure: "bg-warn-bar",
  skipped: "bg-foreground/15",
} as const;

/**
 * The test as it last stood, a step each on one thread, with how each went in the runs of that wording. `off` is the
 * step where it went differently: tinted, and what "It went differently at" links to.
 */
function WhatWeTried({ tried, off }: { tried: Tried; off: number }) {
  const runs = Math.max(0, ...tried.lines.map((l) => l.runs.length));
  return (
    <section aria-label="What we tried" className="flex min-w-0 flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3 px-2">
        <h2 className="text-sm font-medium">What we tried</h2>
        {runs > 1 && <span className="text-xs text-muted-foreground">A dot for each of the last {runs} runs, oldest first</span>}
      </div>
      <ol className="flex flex-col">
        {tried.lines.map((line, i) => {
          const last = line.runs.at(-1) ?? "skipped";
          return (
            <li key={i} id={`step-${i + 1}`} className={cx("relative flex scroll-mt-24 items-start gap-3 rounded-lg px-2 py-2.5 target:ring-2 target:ring-warn/40", i === off && (last === "fail" ? "bg-bad/[0.06]" : "bg-warn/[0.08]"))}>
              {i < tried.lines.length - 1 && <span aria-hidden="true" className="absolute top-[34px] -bottom-2 left-[17.5px] w-px bg-border" />}
              <StateMark state={LINE_STATE[last]} label={LINE_LABEL[last]} className="relative z-10 mt-px" />
              <span className="w-11 shrink-0 pt-[3px] text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{line.type === "action" ? "Do" : "Check"}</span>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className={cx("text-pretty", last === "skipped" && "text-muted-foreground")}>{line.text}</span>
                {line.note && <span className={cx("text-sm text-pretty [overflow-wrap:anywhere]", last === "fail" ? "text-bad" : last === "unsure" ? "text-warn" : "text-muted-foreground")}>{line.note}</span>}
              </div>
              {line.runs.length > 1 && (
                <span role="img" aria-label={line.runs.map((r) => LINE_LABEL[r]).join(", ")} className="flex shrink-0 gap-1 pt-1.5">
                  {line.runs.map((r, j) => (
                    <span key={j} className={cx("size-2 rounded-full", DOT[r])} />
                  ))}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
