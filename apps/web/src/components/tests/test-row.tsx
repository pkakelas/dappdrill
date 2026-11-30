"use client";

import type { WalletId } from "@dappdrill/core";
import type { RunStatus } from "@dappdrill/db";
import { Bug, ChevronDown, Copy, Ellipsis, Globe, Group, Pencil, SquareArrowOutUpRight, Trash2, Wallet, Wrench } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { duplicateTestAction, repairTestsAction } from "@/actions/tests";
import { cx } from "@/components/ui";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { RunButton } from "./run-button";
import { StateMark } from "./status";
import type { ListItem } from "./list-items";
import type { TestItem } from "./test-item";
import { TestOpened } from "./test-opened";
import { WalletNote, walletNote, WalletSlot } from "./wallet-spread";

/** Where a pointer can rest on a line, what can be done with it takes the place of its time; elsewhere both show. */
const GIVES_WAY = "transition-opacity [@media(hover:hover)]:group-hover/test:opacity-0 [@media(hover:hover)]:group-has-[[data-acts]_:focus-visible]/test:opacity-0 [@media(hover:hover)]:group-has-[[data-acts]_[data-state=open]]/test:opacity-0";
const TAKES_OVER =
  "transition-opacity [@media(hover:hover)]:absolute [@media(hover:hover)]:right-0 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/test:opacity-100 [@media(hover:hover)]:has-[:focus-visible]:opacity-100 [@media(hover:hover)]:has-[[data-state=open]]:opacity-100";

/** How a test stands as a coloured glyph: a bug the test found, a test a run can't do as it is, or its last result. */
function Stand({ item }: { item: TestItem }) {
  if (item.stands === "bug")
    return (
      <span role="img" aria-label="Bug found" className="inline-flex size-7 shrink-0 items-center justify-center text-bad">
        <Bug className="size-4" strokeWidth={2.25} aria-hidden="true" />
      </span>
    );
  if (item.stands === "repair")
    return (
      <span role="img" aria-label="Needs repair" className="inline-flex size-7 shrink-0 items-center justify-center text-warn">
        <Wrench className="size-4" strokeWidth={2.25} aria-hidden="true" />
      </span>
    );
  return <StateMark state={item.mark} size="lg" />;
}

/** How many of a test's last runs its line shows. */
const HISTORY = 10;

const BAR: Partial<Record<RunStatus, string>> = { passed: "bg-good-bar", failed: "bg-bad-mid", unverified: "bg-warn-bar" };
const SAID: Partial<Record<RunStatus, string>> = { passed: "passed", failed: "failed", unverified: "couldn't verify" };

/** How a test's last runs went, oldest to newest, a bar each: a run going now is the last, and a short stub stands for a run it hasn't had. */
function RunHistory({ recent, running }: { recent: RunStatus[]; running: boolean }) {
  const runs = recent.slice(0, running ? HISTORY - 1 : HISTORY).reverse();
  const empty = HISTORY - runs.length - Number(running);
  const counts = Object.entries(SAID).flatMap(([s, word]) => {
    const n = runs.filter((r) => r === s).length;
    return n > 0 ? [`${n} ${word}`] : [];
  });
  return (
    <span className="hidden h-4 shrink-0 items-center gap-[3px] md:flex">
      <span className="sr-only">{runs.length === 0 ? "No runs yet. " : `Last ${runs.length} ${runs.length === 1 ? "run" : "runs"}: ${counts.join(", ")}. `}</span>
      {Array.from({ length: empty }, (_, i) => (
        <span key={`e${i}`} aria-hidden="true" className="h-1 w-[3px] rounded-full bg-foreground/10" />
      ))}
      {runs.map((r, i) => (
        <span key={i} aria-hidden="true" className={cx("h-4 w-[3px] rounded-full", BAR[r] ?? "bg-foreground/20")} />
      ))}
      {running && <span aria-hidden="true" className="h-4 w-[3px] animate-pulse rounded-full bg-live motion-reduce:animate-none" />}
    </span>
  );
}

/**
 * A test as one line of the app's list: how it stands, its name with what went wrong under it, and when it
 * last ran. Its name opens it in place. The box that picks it for what is done to several takes the place of
 * its mark under the pointer, and what can be done with it the place of its time. Where the app's tests run with
 * several wallets (`wallets`; none while the list shows one wallet), a column says which of them the test runs
 * with and how it went with each, and a test that went another way with some of them names those under its name.
 * Run runs it with all its wallets; opening it shows how each went.
 */
export function TestRow({
  appId,
  item,
  open,
  onOpen,
  selected,
  onSelect,
  onDelete,
  onRunAgainst,
  onMove,
  onWallets,
  wallets,
}: {
  appId: string;
  item: ListItem;
  wallets: WalletId[];
  open: boolean;
  onOpen: () => void;
  selected: boolean;
  onSelect: (on: boolean) => void;
  onDelete: () => void;
  onRunAgainst: () => void;
  onMove: () => void;
  onWallets: () => void;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string>();
  const repair = item.broken.length > 0;
  const active = Boolean(item.now);
  const href = `/apps/${appId}/tests/${item.id}`;
  // The last words on the line give way to its actions; a status with a time after it stays, unless the line under
  // the name already says what went wrong.
  const stays = item.now || item.note ? undefined : item.when ? item.label : undefined;
  const gives = item.now ? undefined : (item.when ?? item.label);
  const several = wallets.length > 1;
  // Which wallets went another way says more than why one of them did, which pointing at its wallets tells.
  const spread = several ? walletNote(item.kin) : undefined;
  return (
    <li className={cx(item.fresh && "animate-in duration-500 fade-in-0 slide-in-from-top-2 motion-reduce:animate-none")}>
      {/* Opened, the line is the top of all of the test, in its place in the panel. */}
      <div>
        <div className={cx("group/test relative flex min-h-12 items-center gap-3.5 px-3 py-2 transition-colors", open ? "items-start border-b" : "hover:bg-foreground/[0.025]", selected && "bg-foreground/[0.035]")}>
          <span className="relative flex size-7 shrink-0 items-center justify-center">
            <span className={cx("flex transition-opacity", selected ? "opacity-0" : "group-has-[[role=checkbox]:focus-visible]/test:opacity-0 [@media(hover:hover)]:group-hover/test:opacity-0")}>
              <Stand item={item} />
            </span>
            <Checkbox
              checked={selected}
              onCheckedChange={(on) => onSelect(on === true)}
              aria-label={`Select ${item.name}`}
              className={cx("absolute z-10 bg-background transition-opacity after:absolute after:-inset-1.5", !selected && "opacity-0 focus-visible:opacity-100 [@media(hover:hover)]:group-hover/test:opacity-100")}
            />
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className={cx("flex min-w-0 gap-2", open ? "items-start pt-1" : "items-center")}>
              <button
                type="button"
                aria-expanded={open}
                aria-controls={`lines-${item.id}`}
                onClick={onOpen}
                className={cx("min-w-0 cursor-pointer text-left text-sm font-medium outline-none after:absolute after:inset-0 focus-visible:underline", open ? "text-pretty" : "max-sm:line-clamp-2 sm:truncate")}
              >
                {item.name}
              </button>
              {item.fresh && <span className="shrink-0 rounded-full bg-live-soft px-1.5 py-px text-[11px] font-medium text-live">New</span>}
            </span>
            {spread ? (
              <WalletNote note={spread} />
            ) : (
              item.note && (
                <p className={cx("text-[13px]", open ? "text-pretty" : "truncate", item.note.tone)} title={item.note.text}>
                  {item.note.text}
                </p>
              )
            )}
          </div>
          <span className={cx("flex shrink-0 items-center gap-2.5 text-xs tabular-nums", open && "h-7")}>
            <RunHistory recent={item.recent} running={active} />
            {item.now && <span className="hidden font-medium text-live sm:inline">{item.now}</span>}
            {stays && <span className={cx("hidden font-medium whitespace-nowrap sm:inline", item.tone)}>{stays}</span>}
            {/* One width on every line, so the times and the wallets after them stand in columns. */}
            <span className="relative flex items-center justify-end sm:w-36">
              {gives && <span className={cx("hidden whitespace-nowrap sm:inline", item.when ? "font-mono text-[11px] text-muted-foreground/80" : cx("font-medium", item.tone), GIVES_WAY)}>{gives}</span>}
              <span data-acts className={cx("relative z-10 flex items-center", !active && TAKES_OVER)}>
                <RunButton target={{ appId, testIds: item.ids }} active={active} label={item.ids.length > 1 ? `Run with ${item.ids.length} wallets` : "Run test"} />
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`More for ${item.name}`} className="rounded-full text-muted-foreground hover:text-foreground">
                      <Ellipsis aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-52">
                    <DropdownMenuItem asChild>
                      <Link href={href}>
                        <SquareArrowOutUpRight aria-hidden="true" />
                        Open the test
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild disabled={active}>
                      <Link href={`${href}?edit`}>
                        <Pencil aria-hidden="true" />
                        Edit
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem disabled={pending} onSelect={() => start(() => duplicateTestAction(item.id))}>
                      <Copy aria-hidden="true" />
                      Duplicate
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={onWallets}>
                      <Wallet aria-hidden="true" />
                      Choose wallets
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={onMove}>
                      <Group aria-hidden="true" />
                      Move to a group
                    </DropdownMenuItem>
                    <DropdownMenuItem disabled={active} onSelect={onRunAgainst}>
                      <Globe aria-hidden="true" />
                      Run against another URL
                    </DropdownMenuItem>
                    {repair && (
                      <DropdownMenuItem disabled={pending} onSelect={() => start(async () => setError((await repairTestsAction(appId, item.broken)).error))}>
                        <Wrench aria-hidden="true" />
                        Repair
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onSelect={onDelete}>
                      <Trash2 aria-hidden="true" />
                      Delete
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </span>
            </span>
            {several && <WalletSlot appId={appId} item={item} wallets={wallets} onWallets={onWallets} />}
            <ChevronDown aria-hidden="true" className={cx("pointer-events-none hidden size-4 text-muted-foreground/50 transition-transform sm:block", open && "rotate-180")} />
          </span>
        </div>
        {error && (
          <p role="alert" className="px-2 pb-1 text-sm text-bad sm:pl-12">
            {error}
          </p>
        )}
        {open && <TestOpened appId={appId} item={item} kin={item.kin} told={spread ? undefined : item.note?.text} />}
      </div>
    </li>
  );
}
