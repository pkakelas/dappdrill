"use client";

import { WALLET_NAME, type WalletId, type WalletProfileId } from "@dappdrill/core";
import { MessageCircleQuestion, Plus, Wrench } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { openWithWalletAction } from "@/actions/tests";
import { cx } from "@/components/ui";
import { WalletIcon } from "@/components/web3-icons";
import { StateMark } from "./status";
import type { StatusWord } from "./test-status";

/** The test with one wallet, as the switcher shows it. */
export interface WalletTest {
  id: string;
  wallet: WalletId;
  /** How it stands, as its own page says it. */
  word: StatusWord;
}

const PILL = "inline-flex h-8 shrink-0 items-center gap-2 rounded-full border px-3 text-[13px] font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * A test and its copies, one for each wallet it runs with, each with how it stands: the one on screen is
 * pressed, another opens that one. Then the wallets it has no copy for yet: one of them makes the copy and opens it.
 */
export function WalletSwitcher({ appId, testId, tests, left }: { appId: string; testId: string; tests: WalletTest[]; left: WalletProfileId[] }) {
  const [pending, start] = useTransition();
  const [adding, setAdding] = useState<WalletProfileId>();
  const [error, setError] = useState<string>();
  return (
    <div className="flex flex-col gap-2">
      <nav aria-label="This test with each wallet" className="-m-1 flex flex-wrap items-center gap-1.5 p-1">
        {tests.map((t) => {
          const current = t.id === testId;
          return (
            <Link
              key={t.id}
              href={`/apps/${appId}/tests/${t.id}`}
              aria-current={current ? "page" : undefined}
              className={cx(PILL, current ? "border-foreground/25 bg-foreground/[0.06] shadow-xs" : "border-transparent text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground")}
            >
              <WalletIcon wallet={t.wallet} className="size-4" />
              {WALLET_NAME[t.wallet]}
              {t.word.mark === "repair" || t.word.mark === "answer" ? (
                <span role="img" aria-label={t.word.label} title={t.word.label} className="inline-flex size-4 items-center justify-center rounded-[5px] bg-amber-500/10 text-amber-600">
                  {t.word.mark === "repair" ? <Wrench className="size-2.5" aria-hidden="true" /> : <MessageCircleQuestion className="size-2.5" aria-hidden="true" />}
                </span>
              ) : (
                <span title={t.word.label} className="flex">
                  <StateMark state={t.word.mark} label={t.word.label} className="size-4 rounded-[5px] [&_svg]:size-2.5" />
                </span>
              )}
            </Link>
          );
        })}
        {left.map((w) => (
          <button
            key={w}
            type="button"
            disabled={pending}
            title={`Test with ${WALLET_NAME[w]}`}
            aria-label={`Test with ${WALLET_NAME[w]}`}
            onClick={() => {
              setAdding(w);
              start(async () => setError((await openWithWalletAction(testId, w)).error));
            }}
            className={cx(PILL, "cursor-pointer border-dashed border-foreground/20 text-muted-foreground hover:border-foreground/35 hover:text-foreground disabled:cursor-default disabled:opacity-60")}
          >
            <Plus className="size-3.5" aria-hidden="true" />
            {pending && adding === w ? "Adding…" : WALLET_NAME[w]}
          </button>
        ))}
      </nav>
      {error && (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      )}
    </div>
  );
}
