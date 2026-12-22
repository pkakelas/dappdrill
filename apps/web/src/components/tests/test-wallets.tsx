"use client";

import { isPhone, WALLET_NAME, WalletId } from "@dappdrill/core";
import { useState, useTransition } from "react";
import { setWalletsAction } from "@/actions/tests";
import { cx } from "@/components/ui";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { WalletIcon } from "@/components/web3-icons";
import type { ListItem } from "./list-items";

/**
 * The wallets one test runs with, ticked: ticking one makes the test a copy for it, unticking one deletes its copy
 * and that copy's results, which is said before it is saved. The wallet of the test the copies were made from
 * can't be unticked. `test` unset is the dialog closed.
 */
export function TestWallets({ test, onClose }: { test?: ListItem; onClose: () => void }) {
  return (
    <Dialog open={Boolean(test)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">{test && <Choose key={test.family} test={test} onClose={onClose} />}</DialogContent>
    </Dialog>
  );
}

/** The wallets a test can be copied for here. A wallet on a phone needs the phones in the worker first (docs/plans/phone-wallets.md, step 2). */
const CHOICES = WalletId.options.filter((w) => !isPhone(w));

function Choose({ test, onClose }: { test: ListItem; onClose: () => void }) {
  const had = test.kin.map((k) => k.wallet);
  // The test the others were copied from; a copy whose original was deleted is one of its own.
  const own = test.kin.find((k) => k.id === test.family)?.wallet;
  const [on, setOn] = useState<ReadonlySet<WalletId>>(new Set(had));
  const [runNow, setRunNow] = useState(true);
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const added = WalletId.options.filter((w) => on.has(w) && !had.includes(w));
  const removed = had.filter((w) => !on.has(w));
  const names = (ws: WalletId[]) => ws.map((w) => WALLET_NAME[w]).join(", ");

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await setWalletsAction(test.family, [...on], runNow);
          setError(r.error);
          if (!r.error) onClose();
        });
      }}
    >
      <DialogHeader>
        <DialogTitle>Wallets for this test</DialogTitle>
        <DialogDescription className="text-pretty">“{test.name}” runs once with each wallet ticked. Leave a wallet out where it can&apos;t change how the test goes.</DialogDescription>
      </DialogHeader>

      <fieldset disabled={pending} className="flex flex-col gap-1.5">
        <legend className="sr-only">Wallets</legend>
        {CHOICES.map((w) => {
          const fixed = w === own;
          return (
            <label key={w} className={cx("flex h-11 items-center gap-3 rounded-lg border px-3 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring", fixed ? "cursor-default" : "cursor-pointer hover:bg-foreground/[0.035]")}>
              <Checkbox
                checked={on.has(w)}
                disabled={fixed}
                onCheckedChange={(checked) => {
                  const next = new Set(on);
                  if (checked === true) next.add(w);
                  else next.delete(w);
                  setOn(next);
                }}
              />
              <WalletIcon wallet={w} className="size-5" />
              <span className="font-medium">{WALLET_NAME[w]}</span>
              <span className="ml-auto text-xs text-muted-foreground">{fixed ? "The original" : had.includes(w) && !on.has(w) ? "Its copy goes" : !had.includes(w) && on.has(w) ? "A copy is made" : ""}</span>
            </label>
          );
        })}
      </fieldset>

      {(added.length > 0 || removed.length > 0) && (
        <div className="flex flex-col gap-3 text-sm">
          {removed.length > 0 && (
            <p className="text-pretty text-bad">
              {removed.length === 1 ? `The copy for ${names(removed)} and its results` : `The ${removed.length} copies for ${names(removed)} and their results`} will be deleted. This can&apos;t be undone.
            </p>
          )}
          {added.length > 0 && (
            <label className="flex w-fit cursor-pointer items-center gap-2">
              <Checkbox checked={runNow} onCheckedChange={(checked) => setRunNow(checked === true)} disabled={pending} />
              Run the new {added.length === 1 ? "copy" : "copies"} now
            </label>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="ghost">
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" variant={removed.length > 0 ? "destructive" : "default"} disabled={pending || (added.length === 0 && removed.length === 0)}>
          {pending ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </form>
  );
}
