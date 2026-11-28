/**
 * Trust Wallet's own screens, driven the way a person would: the first run, unlocking, importing a wallet,
 * adding a network, and the window it opens to ask about a request. The test ids and labels are those of the
 * build pinned in driver.ts. Locators only: nothing runs script inside Trust Wallet's pages.
 */
import type { BrowserContext, Locator, Page } from "playwright";
import type { Network } from "../extension/driver.js";

const PASSWORD = "dappdrill-test-wallet";

const SHORT = 3_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const popupUrl = (id: string) => `chrome-extension://${id}/popup.html`;
const onboardingUrl = (id: string) => `chrome-extension://${id}/home.html#/onboarding`;

/** The tabs Trust Wallet opens by itself on every start, to offer adding a wallet. */
export const onboardingTabs = (context: BrowserContext, id: string) => context.pages().filter((p) => p.url().startsWith(onboardingUrl(id)));

/** The tab of the first run: the one Trust Wallet opens by itself a moment after the browser starts, or a new one. */
export async function firstRunPage(context: BrowserContext, id: string): Promise<Page> {
  for (const until = Date.now() + 10_000; !onboardingTabs(context, id).length && Date.now() < until; ) await sleep(200);
  const open = onboardingTabs(context, id)[0];
  if (open) return open;
  const page = await context.newPage();
  await page.goto(onboardingUrl(id));
  return page;
}

/** The first run: a password, every offer of usage data declined, and a wallet named `name` imported from the key. */
export async function onboard(page: Page, key: string, name: string): Promise<void> {
  await page.getByRole("checkbox", { name: /I have read and agree/ }).waitFor({ timeout: 60_000 });
  for (const data of [/error reports/, /analytics/]) await page.getByRole("checkbox", { name: data }).uncheck();
  await page.getByRole("checkbox", { name: /I have read and agree/ }).check();
  await page.getByRole("button", { name: "I already have a wallet" }).click();
  await page.getByRole("button", { name: "Password" }).click();
  const password = page.locator("input[type=password]");
  await password.nth(1).waitFor();
  await password.nth(0).fill(PASSWORD);
  await password.nth(1).fill(PASSWORD);
  // The button's name is its untranslated key.
  await page.getByRole("button", { name: /continue/i }).click();
  await importWallet(page, key, name);
}

/** From the screen that asks where the wallet comes from: a wallet of one EVM account from its private key. */
async function importWallet(page: Page, key: string, name: string): Promise<void> {
  await page.getByTestId("onboarding-select-import-method-other").click();
  await page.getByTestId("wallet-name-input").fill(name);
  await page.getByTestId("import-wallet-secret").fill(key);
  // A private key is for one chain family, chosen here.
  await page.getByRole("button", { name: "Select Network" }).click();
  await page.getByRole("button", { name: "EVM chains" }).click();
  await page.getByTestId("import-wallet-submit").click();
  const warning = page.getByRole("dialog");
  await warning.waitFor();
  for (const box of await warning.getByRole("checkbox").all()) await box.check();
  await page.getByTestId("accept-import-secret-warning").click();
  await page.getByRole("button", { name: "Open my wallet" }).waitFor({ timeout: 60_000 });
}

/** A tab of ours on Trust Wallet's home screen, unlocked. */
export async function home(context: BrowserContext, id: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(popupUrl(id));
  const settings = page.getByTestId("wallet-header-settings-button");
  await settings.or(page.getByTestId("password-field")).first().waitFor({ timeout: 60_000 });
  if (!(await settings.isVisible())) await unlock(page);
  await settings.waitFor({ timeout: 60_000 });
  return page;
}

async function unlock(page: Page): Promise<void> {
  await page.getByTestId("password-field").fill(PASSWORD);
  await page.getByRole("button", { name: "Unlock" }).click();
  await page.getByTestId("password-field").waitFor({ state: "hidden", timeout: 30_000 });
}

/** Selects the wallet named `name`. False when Trust Wallet has none by that name. */
export async function selectWallet(page: Page, name: string): Promise<boolean> {
  await page.getByTestId("wallet-select-button").click();
  const label = page.getByTestId("wallet-select-popup-wallet-name").getByText(new RegExp(`^${name}$`, "i"));
  if (!(await label.waitFor({ state: "visible", timeout: SHORT }).then(() => true, () => false))) {
    await page.keyboard.press("Escape");
    return false;
  }
  // A wallet is its name over its accounts; one imported from a key has one.
  await label.locator("xpath=ancestor::div[.//div[@role='button']][1]").getByRole("button").first().click();
  await page.getByTestId("selected-wallet-name").getByText(new RegExp(`^${name}$`, "i")).waitFor();
  return true;
}

/** Adds a wallet from a private key. Trust Wallet takes it to a tab of the first run's screens, and selects the wallet. */
export async function addWallet(context: BrowserContext, page: Page, id: string, key: string, name: string): Promise<void> {
  await page.getByTestId("wallet-select-button").click();
  const opened = context.waitForEvent("page", { predicate: (p) => p.url().startsWith(onboardingUrl(id)), timeout: 10_000 }).catch(() => undefined);
  await page.getByRole("button", { name: "Add wallet" }).click();
  // It may show the screens in a tab it has open already.
  const tab = (await opened) ?? onboardingTabs(context, id).at(-1);
  if (!tab) throw new Error("Trust Wallet opened no tab to add a wallet in.");
  await tab.getByRole("button", { name: "I already have a wallet" }).click();
  await importWallet(tab, key, name);
  await tab.close();
}

/** Adds a network Trust Wallet doesn't have, with the RPC the run uses. Found in its settings, under Developer. */
export async function addNetwork(page: Page, id: string, network: Network & { rpcUrl: string }): Promise<void> {
  await page.goto(`${popupUrl(id)}#/settings/developer`);
  await page.getByTestId("advanced-custom-networks-row").click();
  await page.getByTestId("networks-add-network-button").click();
  await page.getByTestId("custom-network-name").fill(network.name);
  await page.getByTestId("custom-network-rpcUrl").fill(network.rpcUrl);
  await page.getByTestId("custom-network-chainId").fill(String(network.id));
  await page.getByTestId("custom-network-currency-symbol").fill(network.symbol);
  // Enabled once the RPC answers with the chain id given.
  const add = page.getByTestId("custom-network-add-button");
  await add.click({ timeout: 30_000 });
  await add.waitFor({ state: "hidden" });
}

/** The windows Trust Wallet opens to ask about a request, one per request. */
const askPages = (context: BrowserContext, id: string) => context.pages().filter((p) => p.url().startsWith(popupUrl(id)) && p.url().includes("notification"));

export interface Buttons {
  page: Page;
  yes: Locator;
  no: Locator;
}

/** The buttons of each screen Trust Wallet asks on: a connection, a transaction, a signature, a network to add or switch to. */
const shown = (page: Page): Buttons => ({
  page,
  yes: page
    .getByTestId("connect-wallet-confirm")
    .or(page.getByTestId("confirm-button"))
    .or(page.getByRole("button", { name: /^(Confirm|Switch|Approve)$/ }))
    .first(),
  no: page.getByTestId("reject-button").or(page.getByRole("button", { name: "Cancel" })).first(),
});

/**
 * Waits for Trust Wallet to ask about a request. Undefined when `over` says the request was answered without a
 * question (a site that is already connected), or nothing was asked in time.
 */
export async function asked(context: BrowserContext, id: string, over: () => boolean, timeoutMs: number): Promise<Buttons | undefined> {
  for (const until = Date.now() + timeoutMs; Date.now() < until && !over(); await sleep(250)) {
    for (const page of askPages(context, id)) {
      if (await page.getByTestId("password-field").isVisible().catch(() => false)) await unlock(page).catch(() => {});
      const buttons = shown(page);
      if (await buttons.yes.isVisible().catch(() => false)) return buttons;
    }
  }
  return undefined;
}

/**
 * After Confirm, Trust Wallet may ask once more about what its security check flags (an address it has seen in
 * scams). A user told to approve goes on, and so do we. Returns what it said, or undefined when it asked nothing.
 */
export async function goOnPastAlert(page: Page): Promise<string | undefined> {
  const go = page.getByRole("button", { name: "Continue anyway" });
  // Asked at once, or the window closes with the answer given.
  if (!(await go.waitFor({ state: "visible", timeout: SHORT }).then(() => true, () => false))) return undefined;
  const said = (await page.getByRole("dialog").first().innerText().catch(() => "")).replace(/\s+/g, " ").replace(/ ?Stop and go back.*$/, "").trim();
  await go.click();
  return said;
}

/** What Trust Wallet warns about on the request it is showing. */
export async function warning(page: Page): Promise<string | undefined> {
  const texts: string[] = [];
  for (const el of await page.locator('[role="alert"], [data-testid*="warning"], [data-testid*="error"]').all()) {
    const text = (await el.innerText().catch(() => "")).replace(/\s+/g, " ").trim();
    if (text && !texts.includes(text)) texts.push(text);
  }
  return texts.join(" ") || undefined;
}
