"use client";

import { WALLET_NAME, WalletProfileId, type WalletId } from "@dappdrill/core";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { addCopiesAction } from "@/actions/tests";
import { cx } from "@/components/ui";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { WalletIcon } from "@/components/web3-icons";
import { plural } from "@/lib/format";
import { ANOTHER_WALLET } from "./wallet-picker";

/**
 * A copy of every test for the wallet picked, in one go. Each wallet says how many copies it makes; a test that
 * has a copy for it, or runs with it itself, is skipped and said to be. `families` is each test's family's wallets.
 */
export function CopyAll({ appId, families, open, onClose }: { appId: string; families: WalletId[][]; open: boolean; onClose: () => void }) {
  const left = (w: WalletProfileId) => families.filter((has) => !has.includes(w)).length;
  const first = WalletProfileId.options.find((w) => left(w) > 0);
  const [wallet, setWallet] = useState(first);
  const [runNow, setRunNow] = useState(true);
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const router = useRouter();
  // What was picked may have been made since: the first wallet with copies left takes its place.
  const picked = wallet && left(wallet) > 0 ? wallet : first;
  const made = picked ? left(picked) : 0;
  const skipped = families.length - made;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form
          className="flex flex-col gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (!picked) return;
            start(async () => {
              const r = await addCopiesAction(appId, "all", picked, runNow);
              setError(r.error);
              if (r.error) return;
              onClose();
              router.push(`/apps/${appId}?wallet=${picked}`);
            });
          }}
        >
          <DialogHeader>
            <DialogTitle>{ANOTHER_WALLET}</DialogTitle>
            <DialogDescription>Every test gets a copy that runs with the wallet you pick. The copies are listed under the wallet&apos;s own tab.</DialogDescription>
          </DialogHeader>

          <fieldset disabled={pending} className="flex flex-col gap-1.5">
            <legend className="sr-only">Wallet</legend>
            {WalletProfileId.options.map((w) => {
              const n = left(w);
              return (
                <label
                  key={w}
                  className={cx(
                    "flex h-11 items-center gap-3 rounded-lg border px-3 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                    n === 0 ? "cursor-not-allowed text-muted-foreground" : "cursor-pointer hover:bg-foreground/[0.035]",
                    picked === w && "border-foreground/30 bg-foreground/[0.05]",
                  )}
                >
                  <input type="radio" name="wallet" value={w} checked={picked === w} disabled={n === 0} onChange={() => setWallet(w)} className="sr-only" />
                  <WalletIcon wallet={w} className={cx("size-5", n === 0 && "opacity-50")} />
                  <span className="font-medium">{WALLET_NAME[w]}</span>
                  <span className="ml-auto text-muted-foreground tabular-nums">{n === 0 ? "Every test has one" : plural(n, "copy", "copies")}</span>
                </label>
              );
            })}
          </fieldset>

          {picked ? (
            <div className="flex flex-col gap-3 text-sm">
              <p className="text-pretty text-muted-foreground">
                {skipped === 0
                  ? families.length === 1
                    ? `Your test gets a copy for ${WALLET_NAME[picked]}.`
                    : `Each of your ${families.length} tests gets a copy for ${WALLET_NAME[picked]}.`
                  : `${made} of your ${families.length} tests ${made === 1 ? "gets" : "get"} a copy for ${WALLET_NAME[picked]}. ${skipped === 1 ? "The other one is skipped: it has" : `The other ${skipped} are skipped: they have`} one already.`}
              </p>
              <label className="flex w-fit cursor-pointer items-center gap-2">
                <Checkbox checked={runNow} onCheckedChange={(on) => setRunNow(on === true)} disabled={pending} />
                Run them now
              </label>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Every test has a copy for every wallet.</p>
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
            <Button type="submit" disabled={pending || !picked}>
              {pending ? "Making copies…" : `Make ${plural(made, "copy", "copies")}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
