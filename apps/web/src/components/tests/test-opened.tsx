"use client";

import { ArrowRight, Images, Play } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { WALLET_NAME } from "@dappdrill/core";
import { WalletIcon } from "@/components/web3-icons";
import { cx } from "@/components/ui";
import { RunButton } from "./run-button";
import { STATE_LABEL, StateMark } from "./status";
import { STEP_ROW, StepLine, stepNumbers, stepText } from "./steps";
import type { Found, TestItem } from "./test-item";

/** Where an opened test's words start: under the test's name, past its mark. */
const UNDER_NAME = "pl-[3.375rem]";

/**
 * A test opened in its place in the list, the lower part of one card whose top is the test's own line. What it is
 * for comes first, across the card: a bug as what was expected beside what the app did, any other test as its goal.
 * Under that, its steps numbered, and beside them the page where the run went wrong (or where it ended), with the
 * recording a click away; pointing at a step shows the page after it. The card closes with the wallets it runs with
 * and what is done from it. `told`: what the test's line already says under its name, not said again here.
 */
export function TestOpened({ appId, item: lead, kin = [lead], told }: { appId: string; item: TestItem; kin?: TestItem[]; told?: string }) {
  // A test that runs with several wallets opens as the copy its line reads as; the others are a pick away.
  const [shown, setShown] = useState(lead.id);
  const item = kin.find((k) => k.id === shown) ?? lead;
  const active = Boolean(item.now);
  return (
    <div id={`lines-${lead.id}`} className="animate-in duration-200 fade-in-0 motion-reduce:animate-none">
      {item.found ? <Finding found={item.found} bad={item.stands !== "unverified"} told={told} /> : <p className={cx("border-b py-3 pr-4 text-sm text-pretty text-muted-foreground", UNDER_NAME)}>{item.goal}</p>}
      <Body key={item.id} item={item} />
      <footer className={cx("flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t bg-muted/40 py-2 pr-2", UNDER_NAME)}>
        {kin.length > 1 ? <WalletPick kin={kin} shown={item.id} onPick={setShown} /> : <span className="font-mono text-[11px] text-muted-foreground/80">{active ? undefined : item.when}</span>}
        <div className="flex items-center gap-1">
          <RunButton target={{ appId, testIds: [item.id] }} active={active} label="Run again" size="sm" quiet />
          <Link
            href={`/apps/${appId}/tests/${item.id}`}
            className="group/open inline-flex h-8 items-center gap-1 rounded-md px-2.5 text-sm font-medium outline-none transition-colors hover:bg-foreground/[0.05] focus-visible:ring-2 focus-visible:ring-ring"
          >
            Open the test
            <ArrowRight aria-hidden="true" className="size-3.5 transition-transform group-hover/open:translate-x-0.5 motion-reduce:transition-none" />
          </Link>
        </div>
      </footer>
    </div>
  );
}

/** The wallets a test runs with, each with how it went there; picking one shows the test as it went with it. */
function WalletPick({ kin, shown, onPick }: { kin: TestItem[]; shown: string; onPick: (id: string) => void }) {
  return (
    <div role="radiogroup" aria-label="Wallet" className="-ml-2 flex flex-wrap gap-0.5">
      {kin.map((k) => {
        const on = k.id === shown;
        const said = k.now ? "Running" : (k.label ?? STATE_LABEL[k.mark]);
        return (
          <button
            key={k.id}
            type="button"
            role="radio"
            aria-checked={on}
            title={`${WALLET_NAME[k.wallet]}: ${said}`}
            onClick={() => onPick(k.id)}
            className={cx(
              "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
              on ? "bg-live-bg font-medium text-live" : "text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground",
            )}
          >
            <WalletIcon wallet={k.wallet} className="size-3.5" />
            {WALLET_NAME[k.wallet]}
            <StateMark state={k.now ? "running" : k.mark} className="-mr-1 size-4" />
          </button>
        );
      })}
    </div>
  );
}

function Body({ item }: { item: TestItem }) {
  const active = Boolean(item.now);
  const went = item.lines.filter((l) => l.state !== "never" && l.state !== "running");
  const passed = went.filter((l) => l.state === "passed").length;
  const tally = active ? <span className="text-live">{item.now}</span> : went.length === 0 ? undefined : passed === item.lines.length ? `All ${passed} passed` : `${passed} of ${item.lines.length} passed`;

  // The page shown first: after the step that went wrong, else the last page the run saw.
  const wrong = item.lines.findIndex((l) => l.tone === "bad" && l.shot);
  const still = wrong >= 0 ? item.lines[wrong]!.shot : (item.poster ?? undefined);
  const [playing, setPlaying] = useState(!still && Boolean(item.video));
  const seen = Boolean(still || item.video);

  // The step whose page is shown over that: the one under the pointer, or else the one clicked.
  const [pointed, setPointed] = useState<number>();
  const [picked, setPicked] = useState<number>();
  const at = [pointed, picked].find((i) => i !== undefined && item.lines[i]?.shot);
  const shot = at === undefined ? undefined : item.lines[at]!.shot;
  // The pages are fetched once the pointer comes near, so each is there by the time its step is pointed at.
  const fetched = useRef(false);
  const fetchPages = () => {
    if (fetched.current) return;
    fetched.current = true;
    for (const line of item.lines) if (line.shot) new window.Image().src = line.shot;
  };
  const step = stepNumbers(item.lines);
  const after = (i: number) => (step[i] ? `After step ${step[i]}` : "Before the first step");
  const caption = at !== undefined ? after(at) : playing ? "The whole run" : wrong >= 0 ? `${after(wrong)}, where it went wrong` : active ? "The page now" : "Where the last run ended";

  return (
    <div className={cx("grid items-start gap-x-8 gap-y-5 py-3 pr-4 pl-3", seen && "lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]")}>
      <section aria-label="Steps" className={cx("flex min-w-0 flex-col gap-1", !seen && "max-w-3xl")}>
        <div className="flex items-baseline justify-between gap-3 pb-1 pl-[2.625rem] text-xs text-muted-foreground tabular-nums">
          <h3 className="font-medium text-foreground">Steps</h3>
          {tally}
        </div>
        <ol className="flex flex-col text-sm" onMouseEnter={fetchPages} onMouseLeave={() => setPointed(undefined)}>
          {item.lines.map((line, i) => {
            // After the line a run stopped at, the rest weren't done.
            const unreached = line.state === "never" && went.length > 0;
            const body = (
              <StepLine line={line} step={step[i]!}>
                <span className={stepText(line, unreached)}>{line.text}</span>
                {line.note && <span className={cx("text-[13px] text-pretty [overflow-wrap:anywhere]", line.tone === "bad" ? "text-bad-ink/80" : line.tone === "warn" ? "text-warn-ink" : "text-muted-foreground")}>{line.note}</span>}
              </StepLine>
            );
            const row = cx(STEP_ROW, "rounded-md py-1.5 pr-2 text-left transition-colors", (at === i || picked === i) && "bg-foreground/[0.04]");
            return (
              <li key={line.key} onMouseEnter={() => setPointed(i)}>
                {line.shot && seen ? (
                  <button type="button" aria-pressed={picked === i} onFocus={fetchPages} onClick={() => setPicked(picked === i ? undefined : i)} className={cx(row, "cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring")}>
                    {body}
                  </button>
                ) : (
                  <div className={row}>{body}</div>
                )}
              </li>
            );
          })}
        </ol>
        {item.stale && <p className="pt-1 pl-[2.625rem] text-sm text-pretty text-muted-foreground">The test was edited after its last result, so the steps don&apos;t show how each went. Run it again.</p>}
      </section>

      {seen && (
        <aside aria-label="The page" className="flex min-w-0 flex-col gap-2 max-lg:pl-[2.625rem] lg:sticky lg:top-20">
          <div className="relative aspect-[16/10] overflow-hidden rounded-lg border bg-muted">
            {playing && item.video ? (
              <video src={item.video} poster={item.poster ?? undefined} controls muted playsInline autoPlay={Boolean(still)} aria-label="The last run" className="absolute inset-0 size-full bg-black object-contain" />
            ) : (
              still && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={still} alt={caption} className="absolute inset-0 size-full object-cover object-top" />
              )
            )}
            {shot && <Page key={shot} src={shot} alt={`The page after step ${at! + 1}`} />}
          </div>
          <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
            <span className="min-w-0 truncate">{caption}</span>
            {picked !== undefined ? (
              <button type="button" onClick={() => setPicked(undefined)} className="shrink-0 cursor-pointer font-medium text-foreground underline-offset-4 outline-none hover:underline focus-visible:underline">
                Back
              </button>
            ) : (
              item.video &&
              still && (
                <button type="button" onClick={() => setPlaying(!playing)} className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 font-medium text-foreground underline-offset-4 outline-none hover:underline focus-visible:underline">
                  {playing ? <Images className="size-3.5" aria-hidden="true" /> : <Play className="size-3 fill-current" aria-hidden="true" />}
                  {playing ? "Show the page" : "Play the run"}
                </button>
              )
            )}
          </div>
        </aside>
      )}
    </div>
  );
}

/** The page after a step, over what is shown once it has come: what was there stays in sight until then. */
function Page({ src, alt }: { src: string; alt: string }) {
  const [here, setHere] = useState(false);
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} ref={(img) => void (img?.complete && setHere(true))} onLoad={() => setHere(true)} className={cx("absolute inset-0 size-full bg-background object-cover object-top", !here && "opacity-0")} />
  );
}

/**
 * What the last run found, as one strip across the card: what a user should get beside what the app did, so the
 * difference is seen before it is read. What no single line explains is the strip alone.
 */
function Finding({ found, bad, told }: { found: Found; bad: boolean; told?: string }) {
  const soft = bad ? "bg-bad-soft" : "bg-warn-soft";
  const ink = bad ? "text-bad" : "text-warn";
  // A bug whose title is what the app did says it once, in the strip.
  const saw = found.saw ?? found.title;
  const title = found.title && found.title !== told && found.title !== saw ? found.title : undefined;
  return (
    <section aria-label="What was found" className="border-b text-sm">
      {title && <p className={cx("pt-3 pr-4 font-medium text-pretty text-bad-ink", UNDER_NAME)}>{title}</p>}
      {found.why ? (
        <div className={cx("flex flex-col gap-1 py-3 pr-4", UNDER_NAME, soft)}>
          <span className={cx("text-xs font-medium", ink)}>{bad ? "Why it failed" : "Why it couldn't be verified"}</span>
          <p className="max-w-3xl [overflow-wrap:anywhere]">{found.why}</p>
        </div>
      ) : (
        <dl className="grid sm:grid-cols-2">
          {found.expected && (
            <div className={cx("flex min-w-0 flex-col gap-1 py-3 pr-4", UNDER_NAME)}>
              <dt className="text-xs font-medium text-muted-foreground">Expected</dt>
              <dd className="text-pretty [overflow-wrap:anywhere]">{found.expected}</dd>
            </div>
          )}
          {saw && (
            <div className={cx("flex min-w-0 flex-col gap-1 px-4 py-3 max-sm:pl-[3.375rem]", soft, !found.expected && "sm:col-span-2 sm:pl-[3.375rem]")}>
              <dt className={cx("text-xs font-medium", ink)}>What the app did</dt>
              <dd className="text-pretty [overflow-wrap:anywhere]">{saw}</dd>
            </div>
          )}
        </dl>
      )}
    </section>
  );
}
