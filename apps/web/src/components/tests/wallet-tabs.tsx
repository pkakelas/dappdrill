"use client";

import { WALLET_NAME, type WalletId } from "@dappdrill/core";
import Link from "next/link";
import { cx } from "@/components/ui";
import { WalletIcon } from "@/components/web3-icons";
import { RunButton } from "./run-button";
import type { TestItem } from "./test-item";
import { Dot, is, KINDS } from "./test-list";

export type TabTest = Pick<TestItem, "id" | "stands" | "now">;

/**
 * The wallets the app's tests run with, one tab each with how many tests it has and a dot for the worst of how
 * they stand, the default wallet first. The tab is in the address (`?wallet=rabby`). Beside the tabs, the button
 * that runs the tests of the one picked.
 */
export function WalletTabs({ appId, tabs, on }: { appId: string; tabs: { wallet: WalletId; tests: TabTest[] }[]; on: WalletId }) {
  const here = tabs.find((t) => t.wallet === on)?.tests ?? [];
  return (
    <div className="flex flex-wrap-reverse items-end gap-x-4 gap-y-2 border-b">
      <nav aria-label="Wallets" className="relative -mb-px flex min-w-0 basis-full gap-5 sm:basis-auto overflow-x-auto [scrollbar-width:none]">
        {tabs.map(({ wallet, tests }) => {
          const worst = KINDS.find((k) => tests.some((t) => is(t, k.kind)));
          const current = wallet === on;
          return (
            <Link
              key={wallet}
              href={`/apps/${appId}?wallet=${wallet}`}
              scroll={false}
              aria-current={current ? "page" : undefined}
              className={cx(
                "inline-flex h-10 shrink-0 items-center gap-2 border-b-2 px-0.5 text-sm font-medium whitespace-nowrap transition-colors outline-none focus-visible:text-foreground focus-visible:underline",
                current ? "border-foreground text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              <WalletIcon wallet={wallet} className="size-4" />
              {WALLET_NAME[wallet]}
              <span className="font-normal text-muted-foreground tabular-nums">{tests.length}</span>
              {worst && (
                <span className="flex" title={worst.words(tests.filter((t) => is(t, worst.kind)).length)}>
                  <Dot kind={worst} />
                  <span className="sr-only">, {worst.words(tests.filter((t) => is(t, worst.kind)).length)}</span>
                </span>
              )}
            </Link>
          );
        })}
      </nav>
      <div className="ml-auto shrink-0 pb-1.5">
        <RunButton
          target={{ appId, testIds: here.map((t) => t.id) }}
          active={here.some((t) => t.now)}
          label="Run these"
          size="sm"
          quiet
        />
      </div>
    </div>
  );
}
