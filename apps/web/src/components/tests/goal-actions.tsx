"use client";

import type { GoalDetail } from "@dappdrill/core";
import { Check, Ellipsis, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { dismissGoalAction, dismissMakeAction, makeTestAction, retryMakeAction, type GoalRef } from "@/actions/tests";
import { cx } from "@/components/ui";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";
import type { OpenGoal } from "@/lib/open-goals";
import { looksLikeKey } from "@/lib/secrets";
import { Details } from "./details";
import { Need } from "./needs-you";

const KEY = "That looks like a private key. This text isn't encrypted, so take it out.";

/**
 * The X that takes an item off the list of what needs the owner. Nothing brings a dismissed item back, and some
 * hold what may be a bug in the app, so the first click only arms it for a few seconds and says so.
 */
function Dismiss({ label, disabled, onDismiss }: { label: string; disabled?: boolean; onDismiss: () => void }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <Button
      type="button"
      variant={armed ? "outline" : "ghost"}
      size={armed ? "sm" : "icon-sm"}
      aria-label={armed ? undefined : label}
      title={armed ? undefined : label}
      disabled={disabled}
      onClick={() => (armed ? onDismiss() : setArmed(true))}
      className={armed ? "border-bad text-bad hover:text-bad" : "text-muted-foreground"}
    >
      {armed ? `Click again to ${label.toLowerCase()}` : <X aria-hidden="true" />}
    </Button>
  );
}

/**
 * What we couldn't write a test for, on the app's list of what needs its owner: our question when we have one,
 * else why there is no test. It is answered on its own page, beside what we tried, so here it only opens that
 * page or is dismissed. Several that wait on the same question, or stopped for the same reason, are one item
 * that lists each. `locked` is while tests are being generated, when nothing can be dismissed yet.
 */
export function GoalNeed({ appId, goals, ask, why, locked }: { appId: string; goals: OpenGoal[]; ask?: string; why?: string; locked?: boolean }) {
  const [pending, start] = useTransition();
  const [one] = goals;
  const many = goals.length > 1;
  const dismiss = () =>
    start(async () => {
      for (const g of goals) await dismissGoalAction(appId, g.ref);
    });

  return (
    <Need
      title={
        many ? (
          ask ? (
            `${goals.length} tests wait on one answer`
          ) : (
            `${goals.length} tests we couldn't write, for one reason`
          )
        ) : (
          <Link href={one!.href} className="hover:underline hover:underline-offset-4">
            {one!.goal}
          </Link>
        )
      }
      actions={
        <>
          {!many && (
            <Button asChild variant="outline" size="sm">
              <Link href={one!.href}>Open</Link>
            </Button>
          )}
          {!locked && <Dismiss label={many ? `Dismiss all ${goals.length}` : "Dismiss"} disabled={pending} onDismiss={dismiss} />}
        </>
      }
    >
      {ask && <p className="text-foreground">{ask}</p>}
      {why && <p className={ask ? "line-clamp-2" : "line-clamp-3"}>{why}</p>}
      {many && (
        <ul className="mt-1 flex flex-col gap-1.5 border-l-2 pl-3.5">
          {goals.map((g) => (
            <li key={`${g.ref.makeId}:${g.ref.index}`}>
              <Link href={g.href} className="text-pretty text-foreground hover:underline hover:underline-offset-4">
                {g.goal}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Need>
  );
}

/**
 * A test the owner added whose generating broke before anything came of it, on the app's list of what needs its
 * owner. There is nothing to answer: it is tried again as it was asked for, or let go.
 */
export function LostNeed({ makeId, name, why }: { makeId: string; name: string; why: string }) {
  const [error, setError] = useState<string>();
  const [retrying, retry] = useTransition();
  const [dismissing, dismiss] = useTransition();
  const pending = retrying || dismissing;

  return (
    <Need
      title={name}
      actions={
        <>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={() =>
              retry(async () => {
                const r = await retryMakeAction(makeId);
                if (r.error) setError(r.error);
              })
            }
          >
            {retrying ? "Starting…" : "Try again"}
          </Button>
          <Dismiss label="Dismiss" disabled={pending} onDismiss={() => dismiss(() => dismissMakeAction(makeId))} />
        </>
      }
    >
      <p>We couldn&apos;t generate this test. {why}</p>
      {error && (
        <p role="alert" className="text-bad">
          {error}
        </p>
      )}
    </Need>
  );
}

type Verdict = "works" | "bug";

/** The two answers most goals that found something odd in the app get, and how the maker reads each. */
const VERDICT: Record<Verdict, { label: string; detail: string }> = {
  works: { label: "That's how the app works", detail: "No. That is how the app works, so the test should expect what the app does." },
  bug: { label: "That's a bug in the app", detail: "Yes. It is a bug in the app: keep a test that fails until it is fixed." },
};

/**
 * The answer to a goal without a test, on its own page, and the test generated again with it. When something
 * looked wrong in the app, whether it is a bug is a click. Whatever is said goes to the maker as details of the
 * goal, beside what was said about it before. `next` is where the owner goes after: the next thing that needs
 * them, else the app's page. `waits` is when tests are being generated for the app already.
 */
export function AnswerGoal({ appId, goal, retries, ask, suspected, next, waits }: { appId: string; goal: string; retries: GoalRef; ask?: string; suspected?: boolean; next: string; waits?: boolean }) {
  const [verdict, setVerdict] = useState<Verdict>();
  const [answer, setAnswer] = useState("");
  const [details, setDetails] = useState<GoalDetail[]>([]);
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const router = useRouter();
  const field = useRef<HTMLTextAreaElement>(null);
  const hasKey = looksLikeKey(answer) || details.some((d) => looksLikeKey(d.answer));
  const typed = answer.trim();
  const said: GoalDetail[] = [
    ...(verdict ? [{ topic: "Is it a bug in the app?", answer: VERDICT[verdict].detail }] : []),
    ...(typed ? [ask ? { topic: "Our question", answer: `We asked: ${ask.slice(0, 200)} The answer: ${typed}` } : { topic: "Good to know", answer: typed }] : []),
    ...details.filter((d) => d.answer.trim()).map((d) => ({ topic: d.topic, answer: d.answer.trim() })),
  ];
  const ready = said.length > 0 && !hasKey;

  const submit = () => {
    if (!ready || pending) return;
    start(async () => {
      const r = await makeTestAction(appId, goal, retries, undefined, undefined, said);
      if (r.error) return setError(r.error);
      router.push(next);
    });
  };

  return (
    <form
      className="flex max-w-2xl flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit();
      }}
    >
      {suspected && (
        <div role="group" aria-label="Is it a bug in the app?" className="flex flex-wrap gap-2">
          {(["works", "bug"] as const).map((v) => (
            <Choice key={v} pressed={verdict === v} disabled={pending} onClick={() => setVerdict(verdict === v ? undefined : v)}>
              {VERDICT[v].label}
            </Choice>
          ))}
          <Choice
            pressed={false}
            disabled={pending}
            onClick={() => {
              setVerdict(undefined);
              field.current?.focus();
            }}
          >
            Something else
          </Choice>
        </div>
      )}
      <Textarea
        ref={field}
        aria-label={ask ? "Your answer" : "Anything we should know"}
        rows={3}
        maxLength={300}
        disabled={pending}
        value={answer}
        onChange={(e) => setAnswer(e.target.value)}
        placeholder={verdict ? "Anything else, in your own words (optional)" : suspected ? "Or say it in your own words" : ask ? "Your answer, in a sentence" : "e.g. Withdrawals take a minute to show. Use 1 USDC."}
        className="min-h-20 resize-none bg-background px-3.5 py-3"
      />
      <Details compact details={details} onChange={setDetails} disabled={pending} />
      {(hasKey || error) && (
        <p role="alert" className="text-sm text-bad">
          {hasKey ? KEY : error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
        <Button type="submit" disabled={pending || !ready}>
          {pending ? "Starting…" : "Generate the test again"}
        </Button>
        <span className="text-xs text-pretty text-muted-foreground">{waits ? "It starts once the tests being generated now are done. " : ""}Takes a few minutes.</span>
      </div>
    </form>
  );
}

/** One of the quick answers: pressed, it is the answer. */
function Choice({ pressed, disabled, onClick, children }: { pressed: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        "flex h-9 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50",
        pressed ? "border-foreground bg-foreground text-background" : "bg-background hover:border-foreground/30",
      )}
    >
      {pressed && <Check className="size-3.5" aria-hidden="true" />}
      {children}
    </button>
  );
}

/** The ⋯ beside a goal without a test: dismiss it, and go on to `next`. */
export function GoalMenu({ appId, goal, next }: { appId: string; goal: GoalRef; next: string }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" size="icon" aria-label="More" disabled={pending}>
          <Ellipsis aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44">
        <DropdownMenuItem
          onSelect={() =>
            start(async () => {
              await dismissGoalAction(appId, goal);
              router.push(next);
            })
          }
        >
          <X aria-hidden="true" />
          Dismiss
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
