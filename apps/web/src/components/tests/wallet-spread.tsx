"use client";

import { WALLET_NAME, type WalletId } from "@dappdrill/core";
import { Wallet } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { cx } from "@/components/ui";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { WalletIcon } from "@/components/web3-icons";
import { Dot, KIND, type Kind } from "./kinds";
import { STANDS_ORDER, type Kin, type ListItem } from "./list-items";

/** How a wallet's copy of a test is going: running now, or else how it stands. */
const kindOf = (k: Kin): Kind => (k.now ? "running" : k.stands);

/** The wallets of a test by how each went, in `order`, leaving out the ways none of them went. */
function spread(kin: Kin[], order: Kind[], of: (k: Kin) => Kind) {
  return order.map((kind) => ({ kind, kin: kin.filter((k) => of(k) === kind) })).filter((g) => g.kin.length > 0);
}

/** Left to right on the bar: what passed, what needs a look, what hasn't run, what is running now. */
const BAR: Kind[] = ["passed", "unverified", "repair", "failed", "bug", "never", "running"];
/** Top to bottom in the popover: what is running now, then the worst first. */
const LISTED: Kind[] = ["running", ...STANDS_ORDER];

/** The ways a test can go with a wallet that have nothing more to say: their wallets are only named, side by side. */
const QUIET: Kind[] = ["passed", "never"];

/** What is said before the wallets a test went another way with than the rest. */
const WITH: Record<Exclude<Kind, "passed" | "running">, string> = {
  bug: "Bug found with",
  failed: "Failed with",
  repair: "Needs repair with",
  unverified: "Couldn't verify with",
  never: "Not run yet with",
};

/** "MetaMask", "MetaMask and Rabby", "MetaMask, Rabby and Trust Wallet", "MetaMask, Rabby and 3 more". */
function names(kin: Kin[]): string {
  const all = kin.map((k) => WALLET_NAME[k.wallet]);
  if (all.length === 1) return all[0]!;
  if (all.length <= 3) return `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`;
  return `${all.slice(0, 2).join(", ")} and ${all.length - 2} more`;
}

/** "Runs with all 20 wallets", "Runs with 12 of 20 wallets", "Runs only with MetaMask". */
function runsWith(kin: Kin[], of: number): string {
  if (kin.length === 1) return `Runs only with ${WALLET_NAME[kin[0]!.wallet]}`;
  return kin.length === of ? `Runs with all ${of} wallets` : `Runs with ${kin.length} of ${of} wallets`;
}

/** The last run of each, where it did every line and passed, asked the wallet for nothing: not to connect, switch network or sign. */
const askedNothing = (kin: Kin[]) => kin.every((k) => k.asked?.length === 0);

/** What a test asking the wallet for nothing means, in a sentence. */
const notAsked = (kin: Kin[]) =>
  kin.length === 1
    ? "Its last run asked the wallet for nothing: not to connect, to switch network or to sign. Other wallets would most likely go the same way."
    : "None of its last runs asked the wallet for anything: not to connect, to switch network or to sign.";

/** "Runs with all 20 wallets. Failed with 2, couldn't verify with 1, passed with 17." */
function summary(kin: Kin[], of: number): string {
  const how = spread(kin, LISTED, kindOf).map((g, i) => {
    const head = KIND[g.kind].head;
    return `${i === 0 ? head : head.toLowerCase()}${kin.length > 1 ? ` with ${g.kin.length}` : ""}`;
  });
  return `${runsWith(kin, of)}. ${how.join(", ")}.${askedNothing(kin) ? ` ${notAsked(kin)}` : ""}`;
}

/**
 * Under a test's name, when it went differently with some of its wallets: the wallets it didn't pass with, by how
 * it went with them, the worst first. A few are named, with their logos; the rest are counted. Nothing when every
 * wallet went alike, where the test's own note says why.
 */
export function walletNote(kin: Kin[]): { text: string; parts: { kind: Kind; kin: Kin[]; text: string }[] } | undefined {
  if (new Set(kin.map((k) => k.stands)).size < 2) return undefined;
  const parts = spread(
    kin,
    STANDS_ORDER.filter((s) => s !== "passed"),
    (k) => k.stands,
  ).map((g) => ({ ...g, text: `${WITH[g.kind as keyof typeof WITH]} ${names(g.kin)}` }));
  return { text: parts.map((p) => p.text).join(" · "), parts };
}

export function WalletNote({ note }: { note: NonNullable<ReturnType<typeof walletNote>> }) {
  return (
    <p className="truncate text-[13px]" title={note.text}>
      {note.parts.map((p, i) => (
        <span key={p.kind} className={p.kind === "bug" || p.kind === "failed" ? "text-bad-ink" : "text-muted-foreground"}>
          {i > 0 && <span className="text-muted-foreground"> · </span>}
          {p.kin.slice(0, 2).map((k) => (
            <WalletIcon key={k.id} wallet={k.wallet} className="mr-1 inline-block size-3.5 align-[-0.2em]" />
          ))}
          {p.text}
        </span>
      ))}
    </p>
  );
}

/**
 * The wallets a test runs with, in a column every line keeps at the same place: a bar as long as the share of the
 * app's wallets (`wallets`) it runs with, coloured by how it went with each, and how many of them that is. A test
 * that runs with one says which. Pointing at it (or tapping it) lists each wallet by how it went, each a way to its
 * own page, and the ones it isn't tested with yet, with the way to choose its wallets.
 */
export function WalletSlot({ appId, item, wallets, onWallets }: { appId: string; item: ListItem; wallets: WalletId[]; onWallets: () => void }) {
  const { kin } = item;
  const [open, setOpen] = useState(false);
  // Opened by pointing, it closes once the pointer leaves and leaves the focus alone; opened by a click, a tap or a
  // key, it stays until dismissed, and the focus goes into it and back to the bar after.
  const pressed = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const point = (on: boolean) => (e: PointerEvent) => {
    if (e.pointerType !== "mouse" || (open && pressed.current)) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(
      () => {
        if (on) pressed.current = false;
        setOpen(on);
      },
      on ? 250 : 150,
    );
  };
  const close = () => {
    clearTimeout(timer.current);
    setOpen(false);
  };
  const missing = wallets.filter((w) => !kin.some((k) => k.wallet === w));
  const said = summary(kin, wallets.length);
  const one = kin.length === 1 ? kin[0]! : undefined;
  const idle = askedNothing(kin);

  return (
    <Popover open={open} onOpenChange={(on) => (on ? setOpen(true) : close())}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`${said} Show each wallet`}
          onPointerEnter={point(true)}
          onPointerLeave={point(false)}
          onClick={(e) => {
            // The trigger's own toggle would close what pointing at it opened.
            e.preventDefault();
            clearTimeout(timer.current);
            if (open && pressed.current) return close();
            pressed.current = true;
            setOpen(true);
          }}
          className="relative z-10 flex h-7 min-w-0 shrink-0 cursor-pointer items-center gap-2 rounded-md px-1.5 text-xs text-muted-foreground tabular-nums outline-none transition-colors hover:bg-foreground/[0.05] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-foreground/[0.05] data-[state=open]:text-foreground sm:w-28 sm:justify-end"
        >
          {one ? (
            <>
              <WalletIcon wallet={one.wallet} className={cx("size-3.5", idle && "opacity-60 grayscale")} />
              {/* A name where the other lines have a bar says it is the only one; "Only" before a long name wouldn't fit. */}
              <span className="hidden truncate sm:inline">{idle ? "Wallet not asked" : WALLET_NAME[one.wallet]}</span>
            </>
          ) : (
            <>
              {wallets.length <= SQUARES ? <Squares kin={kin} of={wallets.length} /> : <Bar kin={kin} of={wallets.length} />}
              {/* A hollow square says which wallets it doesn't run with; a bar needs the count. */}
              {wallets.length > SQUARES && <span className="hidden whitespace-nowrap sm:inline">{kin.length === wallets.length ? `All ${kin.length}` : `${kin.length} of ${wallets.length}`}</span>}
            </>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0" onPointerEnter={point(true)} onPointerLeave={point(false)} onOpenAutoFocus={(e) => !pressed.current && e.preventDefault()} onCloseAutoFocus={(e) => !pressed.current && e.preventDefault()}>
        <div className="border-b px-3 py-2.5">
          <p className="text-[13px] font-medium">{runsWith(kin, wallets.length)}</p>
          {idle && <p className="mt-1 text-xs text-pretty text-muted-foreground">{notAsked(kin)}</p>}
        </div>
        <div className="flex max-h-80 flex-col gap-1 overflow-y-auto p-1.5">
          {spread(kin, LISTED, kindOf).map((g) => {
            const k = KIND[g.kind];
            return (
              <section key={g.kind} aria-label={k.head}>
                <h3 className={cx("flex items-center gap-1.5 px-1.5 pt-1 pb-0.5 text-xs font-medium", k.tone ?? "text-good")}>
                  <Dot kind={k} />
                  {k.head}
                  <span className="font-normal text-muted-foreground tabular-nums">{g.kin.length}</span>
                </h3>
                {QUIET.includes(g.kind) ? (
                  <ul className="flex flex-wrap gap-x-0.5 pb-0.5">
                    {g.kin.map((w) => (
                      <li key={w.id}>
                        <Link href={`/apps/${appId}/tests/${w.id}`} onClick={close} title={w.when} className="flex h-7 items-center gap-1.5 rounded-md px-1.5 text-[13px] outline-none hover:bg-accent focus-visible:bg-accent">
                          <WalletIcon wallet={w.wallet} className="size-4" />
                          {WALLET_NAME[w.wallet]}
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <ul>
                    {g.kin.map((w) => {
                      const detail = w.now ?? w.note?.text;
                      return (
                        <li key={w.id}>
                          <Link href={`/apps/${appId}/tests/${w.id}`} onClick={close} className="flex h-8 min-w-0 items-center gap-2 rounded-md px-1.5 text-[13px] outline-none hover:bg-accent focus-visible:bg-accent">
                            <WalletIcon wallet={w.wallet} className="size-4" />
                            <span className="shrink-0 font-medium">{WALLET_NAME[w.wallet]}</span>
                            {detail && (
                              <span className="ml-auto min-w-0 truncate pl-2 text-xs text-muted-foreground" title={detail}>
                                {detail}
                              </span>
                            )}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })}
          {missing.length > 0 && (
            <section aria-label="Not tested with">
              <h3 className="px-1.5 pt-1 pb-0.5 text-xs font-medium text-muted-foreground">
                Not tested with <span className="font-normal tabular-nums">{missing.length}</span>
              </h3>
              <ul className="flex flex-wrap gap-x-0.5 pb-0.5 text-[13px] text-muted-foreground">
                {missing.map((w) => (
                  <li key={w} className="flex h-7 items-center gap-1.5 px-1.5">
                    <WalletIcon wallet={w} className="size-4 opacity-60 grayscale" />
                    {WALLET_NAME[w]}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
        <div className="border-t p-1.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="w-full justify-start font-normal"
            onClick={() => {
              close();
              onWallets();
            }}
          >
            <Wallet aria-hidden="true" />
            Choose wallets
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Up to this many wallets, each is a square of its own; past it, one bar. */
const SQUARES = 8;

/** How a test went with each of its wallets, a small square each in the bar's order, then a hollow one for each of the app's `of` wallets it doesn't run with. */
function Squares({ kin, of }: { kin: Kin[]; of: number }) {
  return (
    <span aria-hidden="true" className="flex shrink-0 gap-[3px]">
      {spread(kin, BAR, kindOf).flatMap((g) => g.kin.map((k) => <span key={k.id} className={cx("size-1.5 rounded-[2px]", KIND[g.kind].dot, g.kind === "running" && "animate-pulse motion-reduce:animate-none")} />))}
      {Array.from({ length: Math.max(0, of - kin.length) }, (_, i) => (
        <span key={`none-${i}`} className="size-1.5 rounded-[2px] ring-1 ring-foreground/15 ring-inset" />
      ))}
    </span>
  );
}

/** How a test went with each of its wallets, as one bar: its length the share of the app's `of` wallets the test runs with. */
function Bar({ kin, of }: { kin: Kin[]; of: number }) {
  return (
    <span aria-hidden="true" className="flex h-1.5 w-8 shrink-0 gap-px overflow-hidden rounded-full bg-foreground/[0.08] sm:w-14">
      {spread(kin, BAR, kindOf).map((g) => (
        <span key={g.kind} style={{ flexGrow: g.kin.length }} className={cx("min-w-[3px] basis-0", KIND[g.kind].dot, g.kind === "running" && "animate-pulse motion-reduce:animate-none")} />
      ))}
      {kin.length < of && <span style={{ flexGrow: of - kin.length }} className="basis-0" />}
    </span>
  );
}
