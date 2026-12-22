"use client";

import { BOT_GUIDE_URL, chainName, DEFAULT_WALLET, WALLET_NAME, WalletProfileId } from "@dappdrill/core";
import { Globe, Plus, X } from "lucide-react";
import Link from "next/link";
import { startTransition, useActionState, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { saveSettingsAction } from "@/actions/apps";
import { AccountField, type AccountChoice, type FundDefault } from "@/components/account-field";
import { HintRows, useHints } from "@/components/app-hints";
import { RpcField, useRpcCheck } from "@/components/rpc-field";
import { BrowserWindow, LastFrame } from "@/components/site-preview";
import { cx, SettingsSection } from "@/components/ui";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FieldDescription } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { WalletChips } from "@/components/wallet-chips";
import { ChainIcon, WalletIcon } from "@/components/web3-icons";
import type { ActionResult } from "@/lib/action-result";
import { plural } from "@/lib/format";
import { CHAINS } from "@/lib/chains";

/** A chain the owner gave an RPC for. */
type GivenChain = { rpcUrl: string; chainId?: number; name?: string };

export interface SettingsDefaults {
  name: string;
  url: string;
  hints: string;
  funding: string;
  signing: "allowed" | "setup" | "refused";
  chains: GivenChain[];
  /** The chains the app was seen to use. */
  found: { id: number; name: string }[];
  /** The app was explored and showed no chain. */
  unseen: boolean;
  /** The real wallets the app is tested with too. */
  testWith: WalletProfileId[];
  /** How many tests run with each real wallet: all of them are deleted when the wallet is unticked. */
  copies: Partial<Record<WalletProfileId, number>>;
  /** How many of the app's tests have to do with the wallet, so would be copied for a wallet ticked, of `total`. */
  uses: number;
  total: number;
  account: AccountChoice;
  fund: FundDefault[];
  /** The address of the saved key that holds funds. */
  keyAddress: string | null;
  headerNames: string[];
  storage: string;
  responses: string;
  schedule: string;
  verified: boolean;
}

const MAX_TOOLBAR_CHAINS = 3;

/** Lines up the questions with the sections around them. */
const SECTION_ROW = "sm:grid-cols-1 sm:gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] md:gap-6";

const TIMES = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, "0")}:00`);

/** Where the tests run, or why that isn't known yet. */
function chainsNote(names: string[], adding: boolean, unseen: boolean) {
  if (names.length) return `Tests run on ${names.join(", ").replace(/, ([^,]*)$/, " and $1")}. What a test signs is sent there.`;
  if (adding) return "Paste the RPC your app uses and we'll work out the chain.";
  return unseen ? "We couldn't see which chains your app uses, so tests start on Ethereum. If that's wrong, add your chain." : "We find the chains your app uses as we explore it.";
}

function GivenChainRow({ row, onChange, onRemove }: { row: GivenChain; onChange: (change: Partial<GivenChain>) => void; onRemove: () => void }) {
  const check = useRpcCheck(row.rpcUrl, true);
  const found = check.status === "ok" ? check.chainId : undefined;
  useEffect(() => {
    if (found !== undefined) onChange({ chainId: found });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [found]);
  return (
    <div className="flex animate-in flex-col gap-3 duration-200 fade-in-0 slide-in-from-top-1">
      <div className="flex items-center gap-1">
        <RpcField
          autoFocus={!row.rpcUrl}
          value={row.rpcUrl}
          onChange={(rpcUrl) => onChange({ rpcUrl, chainId: undefined, name: undefined })}
          check={check}
          chain={row.chainId === undefined ? undefined : (row.name ?? chainName(row.chainId))}
          invalid={check.status === "bad"}
          className="flex-1"
        />
        <Button type="button" variant="ghost" size="icon" aria-label="Remove this chain" onClick={onRemove} className="text-muted-foreground">
          <X />
        </Button>
      </div>
      {check.status === "bad" && (
        <p role="alert" className="text-sm text-bad">
          {check.error}
        </p>
      )}
    </div>
  );
}

/** What ticking a wallet does to the tests there are. */
function testWithNote(uses: number, total: number): string {
  if (total === 0) return "Tests are made with the DappDrill wallet. Those that connect, sign or refuse run with each wallet ticked too.";
  if (uses === 0) return "None of your tests connect, sign or refuse yet. Those kept later that do run with each wallet ticked too.";
  return `${uses === total ? `All ${total} of your tests` : `${uses} of your ${total} tests`} connect, sign or refuse: they run with each wallet ticked too. A wallet's first run records how it gets into your app.`;
}

/** One form, one Save, sections in the order people need them. */
export function SettingsForm({ appId, defaults: d, frame, seen, readOnly }: { appId: string; defaults: SettingsDefaults; frame: string | null; seen: string; readOnly?: boolean }) {
  const [state, act, pending] = useActionState<ActionResult, FormData>(saveSettingsAction, undefined);
  const [given, setGiven] = useState(() => d.chains.map((row, key) => ({ ...row, key })));
  const nextKey = useRef(d.chains.length);
  const [also, setAlso] = useState<ReadonlySet<WalletProfileId>>(() => new Set(d.testWith));
  // Unticking a wallet deletes its copies once saved: said before Save, not after.
  const dropping = d.testWith.filter((w) => !also.has(w) && d.copies[w]);
  // Wallets some tests were copied for one by one, from the tests page, without the app being tested with them.
  const oneByOne = WalletProfileId.options.filter((w) => !also.has(w) && !d.testWith.includes(w) && d.copies[w]);
  const hints = useHints(d);

  // Typing marks the form as edited; the rest is compared, since buttons change it without a change event.
  const [edited, setEdited] = useState(false);
  const snapshot = JSON.stringify([given.map((c) => c.rpcUrl), [...also].sort(), hints.text, hints.funding]);
  const [savedSnapshot, setSavedSnapshot] = useState(snapshot);
  const dirty = edited || snapshot !== savedSnapshot;
  const [saved, setSaved] = useState(false);
  const [saves, setSaves] = useState(0);
  useEffect(() => {
    if (!state?.ok) return;
    setEdited(false);
    setSavedSnapshot(snapshot);
    setSaved(true);
    setSaves((n) => n + 1);
    const t = setTimeout(() => setSaved(false), state.ok === "Saved." ? 2500 : 8000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const givenIds = [...new Set(given.flatMap((c) => (c.chainId === undefined ? [] : [c.chainId])))];
  // A chain found that the owner gave an RPC for is shown once, with that RPC.
  const found = d.found.filter((c) => !givenIds.includes(c.id));
  const chains = [...givenIds.map((id) => ({ id, name: d.found.find((c) => c.id === id)?.name ?? given.find((c) => c.chainId === id)?.name ?? chainName(id) })), ...found];
  // What a new account is sent can be on any chain we know: the app's come first.
  const fundChains = [...chains, ...CHAINS.filter((c) => !chains.some((own) => own.id === c.id))];

  // Not action={act}: React resets a form after its action runs, and on an error that throws away what was typed.
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => act(data));
  }

  return (
    <form onSubmit={submit} onChange={() => setEdited(true)} aria-busy={pending} className="flex flex-col">
      <input type="hidden" name="appId" value={appId} />
      {/* People who can only look get every field disabled. */}
      <fieldset disabled={readOnly} className="contents">
        <section aria-labelledby="app" className="grid gap-8 border-t py-8 lg:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-5">
            <h2 id="app" className="text-base font-semibold">
              App
            </h2>
            <Field label="Name">
              <Input name="name" defaultValue={d.name} required maxLength={60} className="h-11" />
            </Field>
            <Field label="App URL">
              <InputGroup className="h-11">
                <InputGroupAddon>
                  <Globe />
                </InputGroupAddon>
                <InputGroupInput name="url" defaultValue={d.url} required autoComplete="url" inputMode="url" spellCheck={false} placeholder="app.example.com" />
              </InputGroup>
            </Field>
          </div>

          <div className="flex min-w-0 flex-col gap-2">
            <BrowserWindow
              url={d.url}
              toolbar={
                <>
                  {chains.slice(0, MAX_TOOLBAR_CHAINS).map(({ id }) => (
                    <span key={id} className="flex animate-in duration-300 zoom-in-50">
                      <ChainIcon chain={{ id }} />
                    </span>
                  ))}
                  {[DEFAULT_WALLET, ...WalletProfileId.options.filter((w) => also.has(w) || oneByOne.includes(w))].map((w) => (
                    <span key={w} className="flex animate-in duration-300 zoom-in-50">
                      <WalletIcon wallet={w} />
                    </span>
                  ))}
                </>
              }
            >
              <LastFrame src={frame} alt={`What DappDrill last saw on ${d.name}`} />
            </BrowserWindow>
            <p className="text-sm text-muted-foreground">{seen}</p>
          </div>
        </section>

        <SettingsSection id="wallets" title="Test with" hint="The wallets your tests run with.">
          <WalletChips also={also} onChange={setAlso} name="testWith" />
          <p className="text-sm text-muted-foreground">{testWithNote(d.uses, d.total)}</p>
          {oneByOne.map((w) => (
            <p key={w} className="text-sm text-muted-foreground">
              {plural(d.copies[w]!, "test")} also {d.copies[w] === 1 ? "runs" : "run"} with {WALLET_NAME[w]}, copied one by one. Tick it to run every test that connects or signs with it too.
            </p>
          ))}
          {dropping.length > 0 && <p className="text-sm text-warn">Saving deletes {dropping.map((w) => `${WALLET_NAME[w]}'s ${plural(d.copies[w]!, "test")}`).join(" and ")} with their results.</p>}
        </SettingsSection>

        <SettingsSection id="chains" title="Chains" hint="Found as we explore your app. Add one we missed, or give the RPC to reach one through.">
          {found.length > 0 && (
            <ul aria-label="Chains found" className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
              {found.map((c) => (
                <li key={c.id} className="flex items-center gap-2">
                  <ChainIcon chain={c} />
                  {c.name}
                </li>
              ))}
            </ul>
          )}
          {given.map((row) => (
            <GivenChainRow key={row.key} row={row} onChange={(change) => setGiven((rows) => rows.map((r) => (r.key === row.key ? { ...r, ...change } : r)))} onRemove={() => setGiven((rows) => rows.filter((r) => r.key !== row.key))} />
          ))}
          <Button type="button" variant="ghost" size="sm" onClick={() => setGiven((rows) => [...rows, { key: nextKey.current++, rpcUrl: "" }])} className="-ml-2 self-start text-muted-foreground">
            <Plus />
            Add a chain by RPC
          </Button>
          <FieldDescription>
            {chainsNote(
              chains.map((c) => c.name),
              given.length > 0,
              d.unseen,
            )}
          </FieldDescription>
        </SettingsSection>

        {/* The app page links here as #account. */}
        <SettingsSection id="account" title="Account" hint="Who the tests are, and what pays for them on the chain.">
          <AccountField defaults={{ account: d.account, fund: d.fund }} chains={fundChains} chain={chains[0]?.id} saved={d.keyAddress} cleared={saves} onEdit={() => setEdited(true)} />
        </SettingsSection>

        <section aria-labelledby="context" className="flex flex-col gap-7 border-t py-8">
          <div className="flex flex-col gap-1.5">
            <h2 id="context" className="text-base font-semibold">
              What DappDrill should know
            </h2>
            <p className="text-sm text-muted-foreground">It reads these each time it makes or repairs a test.</p>
          </div>
          <HintRows hints={hints} rowClassName={SECTION_ROW} />
        </section>

        <SettingsSection id="signing" title="Signing" hint="What tests may approve in the wallet. Rejecting a request is always allowed.">
          <Field label="In the wallet, tests may">
            <NativeSelect name="signing" defaultValue={d.signing}>
              <NativeSelectOption value="allowed">Approve what the test needs</NativeSelectOption>
              <NativeSelectOption value="setup">Approve only during setup, such as signing in</NativeSelectOption>
              <NativeSelectOption value="refused">Approve nothing</NativeSelectOption>
            </NativeSelect>
          </Field>
          <p className="text-sm text-muted-foreground">What a test approves is sent to the chain the app uses. Pick one of the others for tests that should only look, or for an app that makes an account of whoever signs in.</p>
        </SettingsSection>

        <SettingsSection id="schedule" title="Daily run" hint="Runs every test once a day and alerts the organization when one stops passing.">
          <Field label="Time (UTC)">
            <NativeSelect name="schedule" defaultValue={d.schedule}>
              <NativeSelectOption value="">Off</NativeSelectOption>
              {TIMES.map((t) => (
                <NativeSelectOption key={t} value={t}>
                  {t}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          {!d.verified && (
            <p className="text-sm text-muted-foreground">
              Needs the app&apos;s domain verified first, in{" "}
              <Link href="/organization#domains" className="underline underline-offset-4 hover:text-foreground">
                Organization settings
              </Link>
              .
            </p>
          )}
        </SettingsSection>

        {/* Remounted after a save, which clears the secret that was just stored. */}
        <SettingsSection
          key={saves}
          id="access"
          title="Bot protection"
          hint={
            <>
              DappDrill never solves CAPTCHAs. If your site has a bot check, let it in with a header your firewall allows.{" "}
              <a href={BOT_GUIDE_URL} className="underline underline-offset-4 hover:text-foreground">
                How to set it up
              </a>
            </>
          }
        >
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
            <Field label="Header name">
              <Input name="headerName" className="font-mono" placeholder={d.headerNames[0] ?? "x-dappdrill-token"} autoComplete="off" spellCheck={false} />
            </Field>
            <Field label="Value">
              <Input name="headerValue" type="password" className="font-mono" placeholder={d.headerNames.length ? "Saved. Paste a new one to replace it." : ""} autoComplete="off" />
            </Field>
          </div>
          <p className="text-sm text-muted-foreground">Sent only to your own domain, never to RPCs or other sites.</p>
          {d.headerNames.length > 0 && <Check name="removeHeaders">Remove the saved header ({d.headerNames.join(", ")})</Check>}
        </SettingsSection>

        <SettingsSection id="app-setup" title="Before the app loads" hint="For an app that needs a flag set to be tested, or a request the tests shouldn't depend on.">
          <Field label="localStorage" hint="key=value, one per line. Set before the app loads.">
            <Textarea name="storage" defaultValue={d.storage} rows={2} className="font-mono" placeholder="testMode=true" spellCheck={false} />
          </Field>
          <Field label="Fixed responses" hint='"<url> [status] <body>", one per line. * matches anything.'>
            <Textarea name="responses" defaultValue={d.responses} rows={2} className="font-mono" placeholder='https://api.example.com/health {"ok":true}' spellCheck={false} />
          </Field>
        </SettingsSection>
      </fieldset>

      {readOnly && <p className="border-t py-4 text-sm text-muted-foreground">Only admins and owners can change an app&apos;s settings.</p>}

      {/* Only there while there is something to save, and briefly to say it saved. */}
      <div className={cx("sticky bottom-0 z-10 flex items-center gap-4 border-t bg-background py-4", (readOnly || !(dirty || pending || saved || state?.error)) && "hidden")}>
        <Button type="submit" disabled={pending || !dirty}>
          {pending ? "Saving…" : "Save settings"}
        </Button>
        {dirty && !pending && !state?.error && <p className="text-sm text-muted-foreground">Unsaved changes</p>}
        {state?.error && (
          <p role="alert" className="text-sm text-bad">
            {state.error}
          </p>
        )}
        {saved && !dirty && (
          <p role="status" className="text-sm text-muted-foreground">
            {state?.ok}
          </p>
        )}
      </div>
    </form>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-2">
      <span className="text-sm leading-none font-medium">{label}</span>
      {children}
      {hint && <span className="text-sm text-muted-foreground">{hint}</span>}
    </label>
  );
}

function Check({ name, children }: { name: string; children: ReactNode }) {
  return (
    <label className="flex w-fit cursor-pointer items-center gap-2 text-sm text-muted-foreground">
      <Checkbox name={name} value="1" />
      {children}
    </label>
  );
}
