/**
 * MetaMask's own screens, driven the way a person would: the first-run screens, unlocking, importing an
 * account, adding a network, and the window it opens to ask about a request. The test ids are those of the
 * build pinned in extension.ts (they follow dappwright's, MIT, for the same build).
 *
 * Nothing here runs script inside MetaMask's pages: LavaMoat shuts that out. Locators only.
 */
import type { BrowserContext, Locator, Page } from "playwright";

export const PASSWORD = "dappdrill-test-wallet";

const SHORT = 3_000;

const seen = (page: Page, testId: string, timeout = SHORT) =>
  page.getByTestId(testId).first().waitFor({ state: "visible", timeout }).then(() => true, () => false);

async function clickIfSeen(page: Page, testId: string, timeout = SHORT): Promise<boolean> {
  if (!(await seen(page, testId, timeout))) return false;
  await page.getByTestId(testId).first().click();
  return true;
}

export const homeUrl = (extensionId: string) => `chrome-extension://${extensionId}/home.html`;
/** The page MetaMask shows a request on. In a tab of ours it shows each request as it comes, and MetaMask opens no window of its own. */
export const promptUrl = (extensionId: string) => `chrome-extension://${extensionId}/notification.html`;

/** The id Chromium gave the extension, read from its service worker. */
export async function extensionId(context: BrowserContext): Promise<string> {
  const worker = context.serviceWorkers().find((w) => w.url().startsWith("chrome-extension://")) ?? (await context.waitForEvent("serviceworker", { timeout: 30_000 }));
  return new URL(worker.url()).host;
}

/** MetaMask's own tab: the one it opens by itself a moment into a first run, or a new one. */
export async function homePage(context: BrowserContext, id: string, firstRun: boolean): Promise<Page> {
  const own = () => context.pages().find((p) => p.url().startsWith(homeUrl(id)));
  for (const until = Date.now() + (firstRun ? 6_000 : 0); !own() && Date.now() < until; ) await new Promise((r) => setTimeout(r, 200));
  const open = own();
  if (open) return open;
  const page = await context.newPage();
  await page.goto(homeUrl(id));
  return page;
}

/** The first run: a wallet from a recovery phrase, a password, and every offer declined. Ends on the home screen. */
export async function onboard(page: Page, phrase: string): Promise<void> {
  await page.getByTestId("onboarding-import-wallet").click({ timeout: 60_000 });
  await page.getByTestId("onboarding-import-with-srp-button").click();
  await page.getByTestId("srp-input-import__srp-note").pressSequentially(phrase);
  await page.getByTestId("import-srp-confirm").click();

  await page.getByTestId("create-password-new-input").fill(PASSWORD);
  await page.getByTestId("create-password-confirm-input").fill(PASSWORD);
  await page.getByTestId("create-password-terms").click();
  await page.getByTestId("create-password-submit").click();

  await clickIfSeen(page, "passkey-maybe-later-button", 5_000);
  // Usage data: unticked, then on.
  if (await seen(page, "metametrics-i-agree", 10_000)) {
    const box = page.getByTestId("metametrics-checkbox");
    if (await box.isChecked().catch(() => false)) await box.click();
    await page.getByTestId("metametrics-i-agree").click();
  }
  await page.getByTestId("onboarding-complete-done").click({ timeout: 60_000 });
  // "Open wallet" opens MetaMask beside the page and leaves this tab where it was. Leaving the tab at once
  // loses the click: the profile on disk still says the first run isn't over.
  await page.waitForTimeout(3_000);
  await home(page);
}

/** Goes to the home screen. */
export async function home(page: Page): Promise<void> {
  await page.goto(page.url().split("/").slice(0, 3).join("/") + "/home.html");
  await ready(page);
}

/** The home screen: unlocked when MetaMask is locked (as it is whenever the browser starts), with whatever it put over the screen closed. */
export async function ready(page: Page): Promise<void> {
  const menu = page.getByTestId("account-options-menu-button");
  const password = page.getByTestId("unlock-password");
  const until = Date.now() + 90_000;
  let calm = 0;
  while (Date.now() < until) {
    if (await password.isVisible().catch(() => false)) {
      await password.fill(PASSWORD);
      await page.getByTestId("unlock-submit").click();
      calm = 0;
    } else if (await dismiss(page)) {
      calm = 0;
    } else if (await menu.isVisible().catch(() => false)) {
      // Twice in a row: something may still be on its way over the screen.
      if (++calm >= 2) return;
    }
    await page.waitForTimeout(400);
  }
  throw new Error("MetaMask did not get to its home screen.");
}

/** Unlocks MetaMask, which is locked whenever the browser starts, and leaves its tab on the page it asks on. */
export async function unlock(page: Page, extensionId: string): Promise<void> {
  await page.goto(promptUrl(extensionId));
  const password = page.getByTestId("unlock-password");
  await password.waitFor({ state: "visible", timeout: 60_000 });
  await password.fill(PASSWORD);
  await page.getByTestId("unlock-submit").click();
  await password.waitFor({ state: "hidden", timeout: 60_000 });
}

const WARM_URL = "http://metamask.dappdrill.test/";
const WARM_PAGE = `<title>MetaMask</title><body><script>(async () => {
  for (;;) {
    try { if (window.ethereum) { document.body.textContent = "answered " + (await window.ethereum.request({ method: "eth_chainId" })); return; } } catch (e) {}
    await new Promise((r) => setTimeout(r, 50));
  }
})()</script>`;

/**
 * Waits until MetaMask answers a page. For a few seconds after an unlock it answers nothing, and an app that
 * asked for its accounts in that time would look as if no wallet were connected. A page of ours asks instead.
 */
export async function answering(context: BrowserContext, timeoutMs = 30_000): Promise<boolean> {
  await context.route(WARM_URL, (route) => route.fulfill({ contentType: "text/html", body: WARM_PAGE }));
  const page = await context.newPage();
  try {
    await page.goto(WARM_URL, { waitUntil: "domcontentloaded" });
    return await page.getByText(/^answered 0x/).waitFor({ timeout: timeoutMs }).then(() => true, () => false);
  } finally {
    await page.close().catch(() => {});
    await context.unroute(WARM_URL).catch(() => {});
  }
}

/** Closes one thing MetaMask put over the screen; false when there was nothing. */
async function dismiss(page: Page): Promise<boolean> {
  for (const over of [page.getByTestId("popover-close"), page.getByRole("button", { name: "Not now" }), page.getByRole("button", { name: "Got it" })]) {
    if (await over.first().isVisible().catch(() => false)) {
      await over.first().click().catch(() => {});
      return true;
    }
  }
  return false;
}


/** Adds an account from its private key. MetaMask selects it. */
export async function importKey(page: Page, key: string): Promise<void> {
  await home(page);
  await page.getByTestId("account-menu-icon").click();
  await page.getByTestId("account-list-add-wallet-button").click();
  await page.getByTestId("choose-wallet-type-import-account").click();
  await page.getByLabel("Enter your private key string here:").fill(key);
  await page.getByTestId("import-account-confirm-button").click();
  await page.getByTestId("import-account-confirm-button").waitFor({ state: "hidden" });
}

/** Selects an account MetaMask has. False when it has none with this address. */
export async function selectAccount(page: Page, address: string): Promise<boolean> {
  await home(page);
  await page.getByTestId("account-menu-icon").click();
  const cell = page.locator(`[data-testid^="multichain-account-cell-"][data-testid$="/${address.toLowerCase()}"]`).first();
  if (!(await cell.waitFor({ state: "visible", timeout: SHORT }).then(() => true, () => false))) return false;
  await cell.click();
  return true;
}

export interface Network {
  id: number;
  name: string;
  rpcUrl: string;
  symbol: string;
}

/** Adds a network MetaMask doesn't have, with the RPC the run uses. */
export async function addNetwork(page: Page, network: Network): Promise<void> {
  await home(page);
  await page.getByTestId("account-options-menu-button").click();
  await page.getByTestId("global-menu-networks").click();
  await page.getByTestId("networks-page-add-custom-network-button").click();
  await page.getByTestId("network-form-network-name").fill(network.name);
  await page.getByTestId("test-add-rpc-drop-down").click();
  await page.getByRole("button", { name: "Add RPC URL" }).click();
  await page.getByTestId("rpc-url-input-test").fill(network.rpcUrl);
  await page.getByRole("button", { name: "Add URL" }).click();
  await page.getByTestId("network-form-chain-id").fill(String(network.id));
  await page.getByTestId("network-form-ticker-input").fill(network.symbol);
  const save = page.getByRole("button", { name: "Save" });
  await save.click();
  await save.waitFor({ state: "hidden" });
}

/**
 * Picks the network on MetaMask's home screen, which is the one a site that isn't connected yet finds itself on.
 * False when MetaMask doesn't have the network.
 */
export async function selectNetwork(page: Page, chainId: number): Promise<boolean> {
  await home(page);
  await page.getByTestId("sort-by-networks").click();
  // The dialog's own element has no size: its rows are what shows.
  const rows = page.locator('[data-testid="home-network-filter-modal"] [data-testid^="home-network-filter-"]');
  await rows.first().waitFor({ state: "visible" });
  const hex = `0x${chainId.toString(16)}`;
  // Its own networks, then the ones added by hand.
  const item = page.locator(`[data-testid="home-network-filter-network-${hex}"], [data-testid="home-network-filter-custom-${hex}"]`).first();
  if (!(await item.isVisible().catch(() => false))) {
    await page.keyboard.press("Escape");
    await rows.first().waitFor({ state: "hidden" });
    return false;
  }
  await item.click();
  await rows.first().waitFor({ state: "hidden" });
  return true;
}

/** The two buttons of each screen MetaMask asks on: a connection, a transaction or signature, a network. */
const ASKS = [
  { yes: "confirm-btn", no: "cancel-btn" },
  { yes: "confirm-footer-button", no: "confirm-footer-cancel-button" },
  { yes: "confirmation-submit-button", no: "confirmation-cancel-button" },
  { yes: "page-container-footer-next", no: "page-container-footer-cancel" },
];

export interface Ask {
  yes: Locator;
  no: Locator;
}

/**
 * Waits for MetaMask to ask about a request. Undefined when `over` says the request was answered without a
 * question (a site that is already connected), or nothing was asked in time.
 */
export async function asked(page: Page, extensionId: string, over: () => boolean, timeoutMs = 30_000): Promise<Ask | undefined> {
  const until = Date.now() + timeoutMs;
  for (let looked = 0; Date.now() < until && !over(); looked++) {
    if (await page.getByTestId("unlock-password").isVisible().catch(() => false)) await ready(page);
    for (const ask of ASKS) {
      const yes = page.getByTestId(ask.yes).first();
      if (await yes.isVisible().catch(() => false)) return { yes, no: page.getByTestId(ask.no).first() };
    }
    // The page shows a request that came while it was open. One that came before, or while it was elsewhere, it shows when loaded.
    if (looked % 10 === 9 || !page.url().startsWith(promptUrl(extensionId))) await page.goto(promptUrl(extensionId)).catch(() => {});
    await page.waitForTimeout(250);
  }
  return undefined;
}

/**
 * Gives the transaction MetaMask is asking about room over the base fee, where MetaMask gives it none. On a
 * network it has no fee levels for (Arbitrum Sepolia), all it offers is the gas price of the moment as the most
 * the transaction may pay, and the chain turns the transaction down when the base fee is a hair higher a block
 * later. A user who knows that opens Advanced and raises the max base fee, and so do we: to twice what was
 * offered. Returns what was changed, or undefined where MetaMask has levels of its own or shows no fee to edit.
 */
export async function feeHeadroom(page: Page): Promise<string | undefined> {
  const edit = page.getByTestId("edit-gas-fee-icon").first();
  if (!(await edit.isVisible().catch(() => false))) return undefined;
  try {
    return await editFee(page, edit);
  } finally {
    // Nothing of ours stays over Confirm: loaded again, the page shows the request as it was.
    if (await page.getByRole("dialog").first().isVisible().catch(() => false)) await page.reload().catch(() => {});
  }
}

async function editFee(page: Page, edit: Locator): Promise<string | undefined> {
  await edit.click();
  const modal = page.getByTestId("gas-fee-estimates-modal").first();
  const close = async () => {
    await modal.getByRole("button", { name: "Close" }).first().click();
    await modal.waitFor({ state: "hidden" });
  };
  if (!(await modal.waitFor({ state: "visible", timeout: SHORT }).then(() => true, () => false))) return undefined;
  if (!(await page.getByTestId("gas-option-gasPrice").first().isVisible().catch(() => false))) {
    await close();
    return undefined;
  }
  await page.getByTestId("gas-option-advanced").first().click();
  const field = page.getByTestId("gas-fee-advanced-eip1559-modal").getByRole("textbox", { name: "Max base fee" });
  await field.waitFor({ state: "visible" });
  const offered = Number(await field.inputValue());
  const save = page.getByTestId("gas-fee-modal-save-button").first();
  if (!(offered > 0)) {
    await page.getByTestId("gas-fee-modal-cancel-button").first().click();
    await save.waitFor({ state: "hidden" });
    return undefined;
  }
  const raised = String(Number((offered * 2).toPrecision(12)));
  await field.fill(raised);
  await save.click();
  await save.waitFor({ state: "hidden" });
  // Confirm sends the fee this screen holds, and the saved one reaches it a moment after Save: pressed before
  // that, it sends the fee as it was offered. The screen has it once it shows Advanced as the fee chosen.
  await edit.click();
  await page.locator('[data-testid="gas-option-advanced"].gas-fee-token-list-item--selected').first().waitFor({ state: "visible", timeout: 10_000 });
  await close();
  return `max base fee raised from ${offered} to ${raised} gwei`;
}

/** What MetaMask warns about on the request it is showing: its security check, or an account that can't pay. */
export async function warning(page: Page): Promise<string | undefined> {
  const texts: string[] = [];
  for (const el of await page.locator('[data-testid="confirm-banner-alert"], [data-testid="inline-alert"], .mm-banner-alert').all()) {
    const text = (await el.innerText().catch(() => "")).replace(/\s+/g, " ").trim();
    if (text && !texts.includes(text)) texts.push(text);
  }
  return texts.join(" ") || undefined;
}
