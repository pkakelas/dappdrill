import { chainName, shortAddress } from "@dappdrill/core";
import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { cx } from "@/components/ui";
import { ChainIcon } from "@/components/web3-icons";
import { hostFromUrl } from "@/lib/format";
import { AppIcon } from "./app-icon";

/** How many chain icons are stacked; the names say the rest. */
const CHAIN_ICONS = 4;
/** How many chains are named before the rest is a count. */
const CHAIN_NAMES = 2;

/** The account with a key of its own that the tests use, or that pays for each new one. */
export interface TestAccount {
  kept: boolean;
  address: string;
  /** What it holds on the app's first chain ("0.42 ETH"), when the chain answered. */
  balance?: string;
}

/**
 * The top of an app: its name and site beside the one thing to do, and under them what it is tested with,
 * each fact under a label of its own.
 */
export function AppHeader({
  appId,
  name,
  url,
  chains,
  chainUnseen,
  account,
  lastRun,
  daily,
  action,
}: {
  appId: string;
  name: string;
  url: string;
  /** The chains the owner named or the app was seen to use, the first being the one the wallet starts on. */
  chains: number[];
  /** The app was explored and asked the wallet for no chain, so nothing is known yet. */
  chainUnseen?: boolean;
  account?: TestAccount;
  /** How long ago the latest run of any of its tests ended ("2 min ago"), once one has. */
  lastRun?: string;
  /** When every test runs by itself, and the way to change that; once there are tests. */
  daily?: ReactNode;
  action?: ReactNode;
}) {
  const settings = (part: string) => `/apps/${appId}/settings#${part}`;
  const named = chains.slice(0, CHAIN_NAMES).map(chainName).join(", ");
  const more = chains.length - CHAIN_NAMES;

  return (
    <header className="flex flex-col gap-5">
      <div className="flex items-center gap-3.5">
        <AppIcon appId={appId} name={name} site={hostFromUrl(url)} className="size-11 rounded-xl text-lg" />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h1 className="truncate text-xl font-semibold tracking-tight">{name}</h1>
          <a href={url} target="_blank" rel="noreferrer" className="inline-flex w-fit max-w-full items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <span className="truncate">{hostFromUrl(url)}</span>
            <ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0 opacity-60" />
          </a>
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>

      {/* On a narrow screen the account takes a row of its own, and the last run moves up beside the chains. */}
      <dl className="grid grid-flow-row-dense grid-cols-2 gap-x-6 gap-y-4 sm:flex sm:flex-wrap sm:gap-x-10">
        {chains.length > 0 && (
          <Fact label={chains.length === 1 ? "Chain" : "Chains"} href={settings("chains")} title={chains.length > CHAIN_NAMES ? chains.map(chainName).join(", ") : undefined}>
            <span className="flex -space-x-1">
              {chains.slice(0, CHAIN_ICONS).map((id) => (
                <ChainIcon key={id} chain={{ id }} className="size-4 rounded-full ring-2 ring-background" />
              ))}
            </span>
            <span className="truncate">
              {named}
              {more > 0 && <span className="text-muted-foreground"> +{more}</span>}
            </span>
          </Fact>
        )}
        {chainUnseen && (
          <Fact label="Chains" href={settings("chains")} title="Your app hasn't asked the wallet for a chain yet, so the wallet starts on Ethereum. We add each chain as the app asks for it, or you can name them in Settings.">
            <span className="text-muted-foreground">None seen yet</span>
          </Fact>
        )}
        {account && (
          <Fact
            label={account.kept ? "Test account" : "Paid from"}
            href={settings("account")}
            title={[account.kept ? "Every test signs with this account" : "The account that pays each test's new account", account.balance && chains[0] ? `${account.balance} on ${chainName(chains[0])}` : ""].filter(Boolean).join(". ")}
            className="col-span-2"
          >
            <span className="font-mono text-xs">{shortAddress(account.address)}</span>
            {account.balance && (
              <>
                <span aria-hidden="true" className="text-muted-foreground">
                  ·
                </span>
                <span className="tabular-nums">{account.balance}</span>
              </>
            )}
          </Fact>
        )}
        {lastRun && (
          <Fact label="Last run" href={`/apps/${appId}/runs`}>
            {lastRun}
          </Fact>
        )}
        {daily && <Fact label="Daily run">{daily}</Fact>}
      </dl>
    </header>
  );
}

/** One thing the app is tested with: a small label over its value, which may open where it is set. */
function Fact({ label, href, title, className, children }: { label: string; href?: string; title?: string; className?: string; children: ReactNode }) {
  const value = "flex max-w-full min-w-0 items-center gap-1.5 text-[13px] whitespace-nowrap";
  return (
    <div className={cx("flex min-w-0 flex-col gap-1", className)} title={title}>
      <dt className="text-xs text-muted-foreground/80">{label}</dt>
      <dd className="min-w-0">
        {href ? (
          <Link href={href} className={cx(value, "w-fit underline-offset-4 hover:underline")}>
            {children}
          </Link>
        ) : (
          <span className={value}>{children}</span>
        )}
      </dd>
    </div>
  );
}
