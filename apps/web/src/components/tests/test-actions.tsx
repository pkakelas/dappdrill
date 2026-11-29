"use client";

import type { WalletProfileId } from "@dappdrill/core";
import { CopyCheck, Ellipsis, Pencil, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { deleteTestAction, openWithWalletAction, takeOriginalStepsAction } from "@/actions/tests";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { RunButton } from "./run-button";
import { WalletSubmenu } from "./wallet-picker";

/** A test runs with another wallet than the default one: the test it is a copy of, or null once that is deleted. */
export type Original = { id: string; name: string } | null;

/**
 * What can be done with a test: Run, and the rest behind "…". Editing is the page with `?edit`. `left` is the
 * wallets it has no copy for yet; `copies` says it has some. A copy (`original` given) can take its original's steps again.
 */
export function TestActions({
  appId,
  testId,
  active,
  left,
  copies,
  original,
}: {
  appId: string;
  testId: string;
  active: boolean;
  left: WalletProfileId[];
  copies: boolean;
  original?: Original;
}) {
  const [asking, setAsking] = useState<"delete" | "take">();
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const open = (which: "delete" | "take") => (setError(undefined), setAsking(which));
  return (
    <div className="flex items-center gap-2">
      <RunButton target={{ appId, testIds: [testId] }} active={active} label="Run" size="md" />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="outline" size="icon" aria-label="More">
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-56">
          <DropdownMenuItem asChild disabled={active}>
            <Link href={`/apps/${appId}/tests/${testId}?edit`}>
              <Pencil aria-hidden="true" />
              Edit the test
            </Link>
          </DropdownMenuItem>
          <WalletSubmenu left={left} disabled={pending} onPick={(wallet) => start(async () => setError((await openWithWalletAction(testId, wallet)).error))} />
          {original !== undefined && (
            <DropdownMenuItem disabled={active || !original} onSelect={() => open("take")}>
              <CopyCheck aria-hidden="true" />
              <span className="flex flex-col">
                Take the original&apos;s steps again
                {!original && <span className="text-xs text-muted-foreground">Its original was deleted</span>}
              </span>
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => open("delete")}>
            <Trash2 aria-hidden="true" />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {error && !asking && (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      )}
      <Dialog open={Boolean(asking)} onOpenChange={(o) => !o && setAsking(undefined)}>
        <DialogContent className="sm:max-w-md">
          {asking === "take" && original ? (
            <DialogHeader>
              <DialogTitle>Take the original&apos;s steps again?</DialogTitle>
              <DialogDescription>
                This copy&apos;s steps are replaced with those of “{original.name}” as they are now, with what each recorded. The steps it has now go.
              </DialogDescription>
            </DialogHeader>
          ) : (
            <DialogHeader>
              <DialogTitle>Delete this test?</DialogTitle>
              <DialogDescription>Its results go with it{copies ? ". Its copies for other wallets stay" : ""}. This can&apos;t be undone.</DialogDescription>
            </DialogHeader>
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
            {asking === "take" ? (
              <Button
                type="button"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const r = await takeOriginalStepsAction(testId);
                    setError(r.error);
                    if (!r.error) setAsking(undefined);
                  })
                }
              >
                {pending ? "Taking…" : "Take the steps"}
              </Button>
            ) : (
              <Button type="button" variant="destructive" disabled={pending} onClick={() => start(() => deleteTestAction(testId))}>
                {pending ? "Deleting…" : "Delete"}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
