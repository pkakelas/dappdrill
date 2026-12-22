import { chainName, DEFAULT_WALLET, formatFixedResponse, usesWallet, WALLET_NAME, WalletId } from "@dappdrill/core";
import { accountOf, appTests, db, isMake, isOriginal, makes, rowWallet } from "@dappdrill/db";
import { and, desc, eq } from "drizzle-orm";
import { X } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Fragment } from "react";
import { deleteAppAction, removeNoteAction } from "@/actions/apps";
import { ConfirmButton } from "@/components/confirm-button";
import { DailyRunForm } from "@/components/daily-run";
import { SettingsForm } from "@/components/settings-form";
import { ShowAll } from "@/components/show-all";
import { SubmitButton } from "@/components/submit-button";
import { SetupEditor } from "@/components/tests/lines-editor";
import { PageHeader, SettingsSection } from "@/components/ui";
import { buttonVariants } from "@/components/ui/button";
import { artifactUrl } from "@/lib/artifacts";
import { timeAgo } from "@/lib/format";
import { ownerHints } from "@/lib/hints";
import { isCode } from "@/lib/lines";
import { can } from "@/lib/permissions";
import { requireApp } from "@/lib/session";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage({ params }: { params: Promise<{ appId: string }> }) {
  const { appId } = await params;
  const { app, user, role } = await requireApp(appId);
  const manage = can(role, "apps.manage");
  const [[seen], rows] = await Promise.all([
    db()
      .select({ id: makes.id, status: makes.status, state: makes.state, finishedAt: makes.finishedAt, createdAt: makes.createdAt })
      .from(makes)
      .where(and(eq(makes.appId, app.id), isMake))
      .orderBy(desc(makes.createdAt))
      .limit(1),
    appTests(db(), app.id),
  ]);
  // What our browser last saw there: the look's last picture, or a goal's.
  const making = seen?.status === "queued" || seen?.status === "running";
  const frame = seen ? artifactUrl("makes", seen.id, seen.state.frame ?? seen.state.goals.findLast((g) => g.frame)?.frame) : null;
  const lines = (part: typeof app.suite.setup) => part && { startPath: part.startPath, steps: part.steps.map((s) => ({ text: s.do, code: isCode(s) })) };
  const kept = accountOf(app) === "kept";
  // Every other wallet the tests run with, or that has a start of its own, gets the same two sections.
  const others = WalletId.options.filter((w) => w !== DEFAULT_WALLET && (rows.some((t) => rowWallet(t) === w) || app.suite.wallets?.[w]?.setup || app.suite.wallets?.[w]?.reset));
  // What the look and the maker wrote down about the app. The owner's own answers are in the form above.
  const learned = app.suite.notes.filter((n) => n.from !== "owner");
  // The tests as they were made, and how many run with each other wallet.
  const originals = rows.filter(isOriginal);
  const copies = Object.fromEntries(WalletId.options.map((w) => [w, rows.filter((t) => rowWallet(t) === w).length]));

  return (
    <div className="page flex flex-col">
      <PageHeader title="Settings" description={`How DappDrill opens and tests ${app.name}.`} />

      <SettingsForm
        appId={app.id}
        readOnly={!manage}
        defaults={{
          name: app.name,
          url: app.url,
          hints: ownerHints(app.suite.notes),
          funding: app.settings.funding ?? "",
          signing: app.suite.signing,
          chains: app.settings.chains.map((c) => ({ rpcUrl: c.rpcUrl, chainId: c.id, name: c.name })),
          // Exploring keeps a chain given by its RPC with the app's own: it is listed once, and goes when its RPC is taken out.
          found: app.chains.filter((c) => !c.fallback && !app.settings.chains.some((n) => n.rpcUrl === c.rpcUrl)).map((c) => ({ id: c.id, name: c.name ?? chainName(c.id) })),
          unseen: app.chains.length > 0 && app.chains.every((c) => c.fallback),
          testWith: app.settings.testWith ?? [],
          copies,
          uses: originals.filter(usesWallet).length,
          total: originals.length,
          account: accountOf(app),
          fund: (app.settings.fund ?? []).map(({ chainId, token, amount }) => ({ chainId, token, amount })),
          keyAddress: app.liveKeyAddress,
          headerNames: app.accessHeaderNames,
          storage: Object.entries(app.settings.storage ?? {})
            .map(([k, v]) => `${k}=${v}`)
            .join("\n"),
          responses: (app.settings.responses ?? []).map(formatFixedResponse).join("\n"),
        }}
        frame={frame}
        seen={!seen ? "Not opened yet" : making ? "Generating tests now" : `Last opened ${timeAgo(seen.finishedAt ?? seen.createdAt)}`}
      />

      <SettingsSection id="schedule" title="Daily run" hint={app.scheduleTime ? "Every test runs once a day by itself." : "Off. Turned on, every test runs once a day by itself."}>
        <DailyRunForm key={app.scheduleTime ?? "off"} appId={app.id} time={app.scheduleTime} email={app.settings.dailyEmail} me={user.email} readOnly={!manage} />
      </SettingsSection>

      {/* The app page links here as #setup. */}
      {/* Once tests run with other wallets too, each setup says which wallet it is for. */}
      <SettingsSection id="setup" title={others.length ? `Setup with the ${WALLET_NAME[DEFAULT_WALLET]}` : "Setup"} hint="What every test needs first, like connecting the wallet or signing in. Tests start where it ends, so they don't repeat it.">
        <SetupEditor appId={app.id} setup={lines(app.suite.setup)} canEdit={manage} />
      </SettingsSection>

      {/* Only a kept account is put back; a new one has nothing on it yet. */}
      {(kept || app.suite.reset) && (
        <SettingsSection
          id="reset"
          title={others.length ? `Before each test with the ${WALLET_NAME[DEFAULT_WALLET]}` : "Before each test"}
          hint={
            kept
              ? "What puts the kept account back, like cancelling every open order. It is done before each test, so no test starts with what another left behind."
              : "Only done on a kept account. This app uses a new account for every test, so these steps are left out."
          }
        >
          <SetupEditor appId={app.id} which="reset" setup={lines(app.suite.reset)} canEdit={manage} />
        </SettingsSection>
      )}

      {others.map((w) => {
        const own = app.suite.wallets?.[w];
        return (
          <Fragment key={w}>
            <SettingsSection id={`setup-${w}`} title={`Setup with ${WALLET_NAME[w]}`} hint={`What every test with ${WALLET_NAME[w]} needs first. Its way into your app can differ, like the name it is picked by.`}>
              <SetupEditor appId={app.id} wallet={w} shared={!own?.setup} setup={lines(own?.setup ?? app.suite.setup)} canEdit={manage} />
            </SettingsSection>
            {(kept || own?.reset) && (
              <SettingsSection
                id={`reset-${w}`}
                title={`Before each test with ${WALLET_NAME[w]}`}
                hint={kept ? `What puts the kept account back before each test with ${WALLET_NAME[w]}.` : "Only done on a kept account. This app uses a new account for every test, so these steps are left out."}
              >
                <SetupEditor appId={app.id} which="reset" wallet={w} shared={!own?.reset} setup={lines(own?.reset ?? app.suite.reset)} canEdit={manage} />
              </SettingsSection>
            )}
          </Fragment>
        );
      })}

      {learned.length > 0 && (
        <SettingsSection id="learned" title="What DappDrill learned" hint="Written down while exploring the app and generating tests, and read each time a test is generated or repaired. Take out any that are wrong.">
          <ShowAll first={5} className="w-full divide-y rounded-xl border bg-card">
            {learned.map((n, i) => (
              <li key={i} className="flex items-start gap-3 px-4 py-2.5 text-sm">
                <span className="min-w-0 flex-1 text-pretty whitespace-pre-line">
                  {n.text}
                  {n.from === "unkept" && <span className="text-muted-foreground"> · from a test we couldn't finish</span>}
                </span>
                {manage && (
                  <form action={removeNoteAction.bind(null, app.id, n.text)}>
                    <SubmitButton variant="ghost" size="icon-sm" busy="" aria-label="Remove this note" className="text-muted-foreground">
                      <X aria-hidden="true" />
                    </SubmitButton>
                  </form>
                )}
              </li>
            ))}
          </ShowAll>
        </SettingsSection>
      )}

      {manage && (
        <SettingsSection id="danger" title="Delete app" hint="Deletes its tests and every run. This can't be undone.">
          <ConfirmButton className={buttonVariants({ variant: "outline", size: "sm", className: "w-fit max-w-full" })} confirm="Click again to delete the app" onConfirm={deleteAppAction.bind(null, app.id)}>
            <span className="truncate">Delete {app.name}</span>
          </ConfirmButton>
        </SettingsSection>
      )}

      <p className="pt-4 text-sm text-muted-foreground">
        Test wallets, domains and alerts are shared by the organization:{" "}
        <Link href="/organization" className="underline underline-offset-4 hover:text-foreground">
          Organization settings
        </Link>
        .
      </p>
    </div>
  );
}
