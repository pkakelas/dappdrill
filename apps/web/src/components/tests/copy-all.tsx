"use client";

import { WALLET_NAME, WalletProfileId, type WalletId } from "@dappdrill/core";
import { useState, useTransition } from "react";
import { addCopiesAction } from "@/actions/tests";
import { cx } from "@/components/ui";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { WalletIcon } from "@/components/web3-icons";
import { plural } from "@/lib/format";
import { ANOTHER_WALLET } from "./wallet-picker";

/** A test as it was made, for adding a wallet to several: the wallets it runs with, and whether it has to do with the wallet at all (`usesWallet`). */
export interface Original {
  id: string;
  name: string;
  group?: string;
  has: WalletId[];
  uses: boolean;
}

/**
 * Copies of the tests picked for the wallet picked, in one go. The tests that have to do with the wallet come
 * ticked; those that never ask it come unticked, since another wallet can't make them go another way. A test that
 * has a copy for the wallet, or runs with it itself, isn't offered. `families` is each test as it was made.
 */
export function CopyAll({ appId, families, open, onClose }: { appId: string; families: Original[]; open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[min(44rem,calc(100dvh-2rem))] flex-col sm:max-w-lg">{open && <Choose appId={appId} families={families} onClose={onClose} />}</DialogContent>
    </Dialog>
  );
}

function Choose({ appId, families, onClose }: { appId: string; families: Original[]; onClose: () => void }) {
  const left = (w: WalletProfileId) => families.filter((t) => !t.has.includes(w));
  const first = WalletProfileId.options.find((w) => left(w).length > 0);
  const [wallet, setWallet] = useState(first);
  const offered = wallet ? left(wallet) : [];
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(offered.filter((t) => t.uses).map((t) => t.id)));
  const [runNow, setRunNow] = useState(true);
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const uses = offered.filter((t) => t.uses);
  const never = offered.filter((t) => !t.uses);
  const picked = offered.filter((t) => ticked.has(t.id));

  const pick = (w: WalletProfileId) => {
    setWallet(w);
    setTicked(new Set(left(w).filter((t) => t.uses).map((t) => t.id)));
  };
  const tick = (ids: string[], on: boolean) => {
    const next = new Set(ticked);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    setTicked(next);
  };

  const section = (title: string, hint: string, tests: Original[]) =>
    tests.length > 0 && (
      <section className="flex flex-col gap-1">
        <div className="flex items-baseline gap-2 px-1">
          <h3 className="text-[13px] font-medium">{title}</h3>
          <span className="text-xs text-muted-foreground">{hint}</span>
          <button type="button" onClick={() => tick(tests.map((t) => t.id), !tests.every((t) => ticked.has(t.id)))} className="ml-auto text-xs font-medium text-muted-foreground hover:text-foreground hover:underline hover:underline-offset-4">
            {tests.every((t) => ticked.has(t.id)) ? "Untick all" : "Tick all"}
          </button>
        </div>
        <ul className="flex flex-col">
          {tests.map((t) => (
            <li key={t.id}>
              <label className="flex cursor-pointer items-start gap-2.5 rounded-md px-1 py-1.5 text-sm hover:bg-foreground/[0.035]">
                <Checkbox checked={ticked.has(t.id)} onCheckedChange={(on) => tick([t.id], on === true)} className="mt-0.5" />
                <span className="min-w-0 flex-1 text-pretty">{t.name}</span>
                {t.group && <span className="shrink-0 pt-0.5 text-xs text-muted-foreground">{t.group}</span>}
              </label>
            </li>
          ))}
        </ul>
      </section>
    );

  return (
    <form
      className="flex min-h-0 flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!wallet || picked.length === 0) return;
        start(async () => {
          const r = await addCopiesAction(
            appId,
            picked.map((t) => t.id),
            wallet,
            runNow,
          );
          setError(r.error);
          if (!r.error) onClose();
        });
      }}
    >
      <DialogHeader>
        <DialogTitle>{ANOTHER_WALLET}</DialogTitle>
        <DialogDescription className="text-pretty">The tests you tick also run with the wallet you pick. A test that never asks the wallet goes the same way with every wallet, so those start unticked.</DialogDescription>
      </DialogHeader>

      <fieldset disabled={pending} className="grid grid-cols-2 gap-1.5">
        <legend className="sr-only">Wallet</legend>
        {WalletProfileId.options.map((w) => {
          const none = left(w).length === 0;
          return (
            <label
              key={w}
              title={none ? "Every test runs with it already" : undefined}
              className={cx(
                "flex h-10 items-center gap-2.5 rounded-lg border px-3 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                none ? "cursor-not-allowed text-muted-foreground" : "cursor-pointer hover:bg-foreground/[0.035]",
                wallet === w && "border-foreground/30 bg-foreground/[0.05]",
              )}
            >
              <input type="radio" name="wallet" value={w} checked={wallet === w} disabled={none} onChange={() => pick(w)} className="sr-only" />
              <WalletIcon wallet={w} className={cx("size-4", none && "opacity-50")} />
              <span className="font-medium">{WALLET_NAME[w]}</span>
            </label>
          );
        })}
      </fieldset>

      {wallet ? (
        <fieldset disabled={pending} className="-mx-1 flex min-h-0 flex-col gap-4 overflow-y-auto">
          <legend className="sr-only">Tests</legend>
          {section("Have to do with the wallet", `${uses.length}`, uses)}
          {section("Never ask the wallet", `${never.length}`, never)}
          {offered.length < families.length && (
            <p className="px-1 text-xs text-muted-foreground">
              {plural(families.length - offered.length, "test")} {families.length - offered.length === 1 ? "runs" : "run"} with {WALLET_NAME[wallet]} already.
            </p>
          )}
        </fieldset>
      ) : (
        <p className="text-sm text-muted-foreground">Every test runs with every wallet.</p>
      )}

      {error && (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      )}
      <DialogFooter className="items-center sm:justify-between">
        <label className="flex w-fit cursor-pointer items-center gap-2 text-sm">
          <Checkbox checked={runNow} onCheckedChange={(on) => setRunNow(on === true)} disabled={pending} />
          Run them now
        </label>
        <div className="flex gap-2">
          <DialogClose asChild>
            <Button type="button" variant="ghost">
              Cancel
            </Button>
          </DialogClose>
          <Button type="submit" disabled={pending || picked.length === 0}>
            {pending ? "Adding…" : picked.length === 0 ? "Pick a test" : `Add to ${plural(picked.length, "test")}`}
          </Button>
        </div>
      </DialogFooter>
    </form>
  );
}
