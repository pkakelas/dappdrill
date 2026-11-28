/**
 * Coinbase Wallet's own screens, driven the way a person would: the first-run screens, unlocking, importing an
 * account, the networks it lists, the network it keeps for each site, and the window it opens to ask about a
 * request. The test ids are those of the build pinned in driver.ts.
 *
 * Coinbase Wallet has no network of its own: each site it is connected to has one, and a site starts on
 * Ethereum. Its window opens beside the browser's, and only when that one leaves it room on the screen.
 */
import type { BrowserContext, Locator, Page } from "playwright";
import type { Network } from "../extension/driver.js";

/** At least 8 characters with a digit, as Coinbase Wallet wants it. */
const PASSWORD = "dappdrill-test-wallet-1";

const SHORT = 3_000;

const homeUrl = (extensionId: string) => `chrome-extension://${extensionId}/index.html`;

const visible = (l: Locator) => l.first().isVisible().catch(() => false);
const sleep = (page: Page, ms: number) => page.waitForTimeout(ms);

/**
 * Keeps the browser's windows small. Coinbase Wallet opens its window to the right of the one in front, and a
 * headless browser's screen is no wider than that one: with no room there, it opens no window and asks
 * nothing. A page of a headless browser has a window of its own, and what it shows keeps its own size.
 */
export async function makeRoom(context: BrowserContext, extensionId: string): Promise<void> {
  const small = async (page: Page) => {
    if (prompts(page, extensionId)) return;
    const cdp = await context.newCDPSession(page);
    try {
      const { windowId } = await cdp.send("Browser.getWindowForTarget");
      await cdp.send("Browser.setWindowBounds", { windowId, bounds: { left: 0, top: 0, width: 800, height: 600 } });
    } finally {
      await cdp.detach().catch(() => {});
    }
  };
  context.on("page", (page) => void small(page).catch(() => {}));
  for (const page of context.pages()) await small(page).catch(() => {});
}

/** A tab of the wallet's own. It opens on the screen it was last left on. */
export async function walletPage(context: BrowserContext, extensionId: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(homeUrl(extensionId));
  return page;
}

/** The first run: a wallet imported from the private key, a password, and its terms. Ends on the home screen. */
export async function onboard(page: Page, key: string): Promise<void> {
  await page.getByTestId("btn-import-existing-wallet").click({ timeout: 60_000 });
  await page.getByTestId("btn-import-recovery-phrase").click();
  await page.getByRole("button", { name: "Acknowledge" }).click();
  await page.getByTestId("secret-input").fill(key);
  await page.getByTestId("btn-import-wallet").click();
  await page.getByTestId("setPassword").fill(PASSWORD);
  await page.getByTestId("setPasswordVerify").fill(PASSWORD);
  await page.getByTestId("terms-and-privacy-policy").check();
  await page.getByTestId("btn-password-continue").click();
  await page.getByTestId("portfolio-navigation-link").waitFor({ state: "visible", timeout: 60_000 });
}

/**
 * Unlocks the wallet when it shows its lock screen, which it does a moment after it opens. Ends unlocked, on
 * whatever screen it was last left on.
 */
export async function unlock(page: Page): Promise<void> {
  // A screen of its own, twice in a row: the lock screen may still be on its way.
  const own = page.locator('[data-testid="primary-navigation"]:visible, [data-testid="nav-title-back"]:visible');
  let calm = 0;
  for (const until = Date.now() + 60_000; Date.now() < until; await sleep(page, 400)) {
    if (await locked(page)) calm = 0;
    else if (!(await own.count())) calm = 0;
    else if (++calm >= 2) return;
  }
  throw new Error("Coinbase Wallet did not unlock.");
}

/** Types the password on the lock screen when it shows one. False when it doesn't. */
async function locked(page: Page): Promise<boolean> {
  const password = page.locator('[data-testid="unlock-with-password"]:visible').first();
  if (!(await visible(password))) return false;
  // Typed once: a lock screen that is still there a moment later is on its way out.
  if (!(await password.inputValue().catch(() => "x"))) {
    await password.fill(PASSWORD);
    // Its button may still be moving into place, and stay so: Enter unlocks all the same.
    await password.press("Enter");
  }
  return true;
}

/** Goes to one of the wallet's three tabs, back out of whatever screen it is on. */
async function tab(page: Page, name: "portfolio" | "settings"): Promise<void> {
  await unlock(page);
  const link = page.getByTestId(`${name}-navigation-link`);
  for (let i = 0; i < 8 && !(await visible(link)); i++) {
    await page.getByTestId("nav-title-back").first().click({ timeout: SHORT }).catch(() => {});
    await sleep(page, 300);
  }
  await link.click();
}

/** The address of the wallet selected. */
async function selected(page: Page): Promise<string> {
  await tab(page, "portfolio");
  await page.locator('[data-testid="portfolio-menu-receive-button"]:visible').first().click();
  const address = (await page.locator('[data-testid="wallet-address-string"]:visible').first().innerText()).trim();
  await tab(page, "portfolio");
  return address;
}

/** Selects a wallet it has. False when it has none with this address. */
export async function selectAccount(page: Page, address: string): Promise<boolean> {
  const is = (a: string) => a.toLowerCase() === address.toLowerCase();
  if (is(await selected(page))) return true;
  // The switcher names its wallets, and only the Receive screen shows the address of each.
  await page.getByTestId("portfolio-header--switcher-cell-pressable").click({ timeout: 30_000 });
  const count = await page.getByTestId("wallet-switcher--wallet-item-cell-pressable").count();
  await page.keyboard.press("Escape");
  for (let i = 0; i < count; i++) {
    await tab(page, "portfolio");
    await page.getByTestId("portfolio-header--switcher-cell-pressable").click({ timeout: 30_000 });
    await page.getByTestId("wallet-switcher--wallet-item-cell-pressable").nth(i).click();
    if (is(await selected(page))) return true;
  }
  return false;
}

/** Adds a wallet from its private key. Coinbase Wallet selects it. */
export async function importKey(page: Page, key: string): Promise<void> {
  await tab(page, "settings");
  await page.getByTestId("manage-all-wallets-pressable").click();
  await page.getByTestId("manage-wallets-account-item--action-cell-pressable").click();
  await page.getByTestId("secret-input").fill(key);
  await page.getByTestId("btn-import-wallet").click();
  await page.getByTestId("verify-password-input").fill(PASSWORD);
  await page.getByTestId("verify-password-next-btn").click();
  await page.getByText("Wallet imported.").first().waitFor({ state: "visible", timeout: 30_000 });
}

/**
 * The names it lists its own networks by, by chain id. A network of its own uses its own RPC, whatever RPC the
 * run has. It lists the local node under either name, as it finds it.
 */
const ITS_OWN: Record<number, string[]> = {
  1: ["Ethereum"],
  10: ["OP Mainnet"],
  56: ["BNB (Binance Smart) Chain"],
  97: ["BNB (Binance Smart) Chain Testnet"],
  100: ["Gnosis"],
  137: ["Polygon"],
  143: ["Monad"],
  4663: ["Robinhood Chain"],
  8453: ["Base"],
  31337: ["Localhost 8545", "Hardhat (localhost)"],
  42161: ["Arbitrum"],
  43113: ["Avalanche Fuji"],
  43114: ["Avalanche C-Chain"],
  84532: ["Base Sepolia"],
  421614: ["Arbitrum Sepolia"],
  7777777: ["Zora"],
  11155111: ["Sepolia"],
  11155420: ["OP Sepolia"],
};

/** The names the network may be listed by: its own, or ours for one we added. */
const names = (network: Network) => ITS_OWN[network.id] ?? [network.name];

/**
 * The row of the network on a screen that lists networks, in whichever of its tabs it is.
 * Undefined when it isn't listed.
 */
async function row(page: Page, network: Network): Promise<Locator | undefined> {
  await page.getByTestId("tabNavigation-tabLabel--mainnets").waitFor({ state: "visible" });
  for (const which of ["mainnets", "testnets", "custom"]) {
    const label = page.getByTestId(`tabNavigation-tabLabel--${which}`);
    if (!(await visible(label))) continue;
    await label.click();
    await sleep(page, 300);
    for (const name of names(network)) {
      const title = page.locator('[data-testid^="list-item-"][data-testid$="-title"]').getByText(name, { exact: true });
      if (await visible(title)) return page.getByRole("option").filter({ has: title }).first();
    }
  }
  return undefined;
}

/** Whether the wallet has the network. */
export async function hasNetwork(page: Page, network: Network): Promise<boolean> {
  await tab(page, "settings");
  await page.getByTestId("network-setting-cell-pressable").click();
  return (await row(page, network)) !== undefined;
}

/** Adds a network it doesn't have, with the RPC the run uses. */
export async function addNetwork(page: Page, network: Network & { rpcUrl: string }): Promise<void> {
  await tab(page, "settings");
  await page.getByTestId("network-setting-cell-pressable").click();
  await page.getByTestId("add-custom-network").click();
  await page.getByTestId("custom-network-name-input").fill(network.name);
  await page.getByTestId("custom-network-rpc-url-input").fill(network.rpcUrl);
  await page.getByTestId("custom-network-chain-id-input").fill(String(network.id));
  await page.getByTestId("custom-network-currency-symbol-input").fill(network.symbol);
  const save = page.getByTestId("custom-network-save");
  await save.click();
  if (!(await save.waitFor({ state: "hidden", timeout: 10_000 }).then(() => true, () => false))) {
    const said = (await page.getByTestId("app-main").innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 300);
    throw new Error(`Coinbase Wallet would not add ${network.name} (chain ${network.id}): ${said}`);
  }
}

/** The site a connection is asked for, as the wallet names it. */
export async function site(prompt: Page): Promise<string | undefined> {
  const lines = (await prompt.locator("body").innerText().catch(() => "")).split("\n").map((l) => l.trim()).filter(Boolean);
  const at = lines.indexOf("Connect to website");
  return at >= 0 ? lines[at + 1] : undefined;
}

/** Puts a connected site on the network. False when the wallet lists no such site, or not the network. */
export async function siteNetwork(page: Page, host: string, network: Network): Promise<boolean> {
  // A tab of the wallet's that was open already doesn't list a connection given since: loaded again, it does.
  await page.goto(`${page.url().split("/").slice(0, 3).join("/")}/index.html`);
  await tab(page, "settings");
  await page.getByTestId("wallets-setting-cell-pressable").click();
  await page.getByTestId("connected-dapps-setting-cell-pressable").click();
  const more = page.getByTestId(`dapp-connection-more-options-${host}`);
  if (!(await more.waitFor({ state: "visible", timeout: 10_000 }).then(() => true, () => false))) return false;
  await more.click();
  await page.getByText("Change network", { exact: true }).click();
  const item = await row(page, network);
  if (!item) return false;
  await item.click();
  await page.getByTestId("tabNavigation-tabLabel--mainnets").waitFor({ state: "hidden", timeout: 10_000 }).catch(() => {});
  return true;
}

/** The two buttons of each window it asks in: a connection or a network, a message or typed data, a transaction. */
const ASKS = [
  { yes: "allow-authorize-button", no: "deny-authorize-button" },
  { yes: "sign-message", no: "cancel-message" },
  { yes: "request-confirm-button", no: "request-cancel-button" },
];

export interface Question {
  window: Page;
  yes: Locator;
  no: Locator;
}

/** Whether the page is a window it opened to ask about a request. Each request has one, and it closes once answered. */
const prompts = (page: Page, extensionId: string) => page.url().startsWith(homeUrl(extensionId)) && page.url().includes("inPageRequest=true");

const windows = (context: BrowserContext, extensionId: string) => context.pages().filter((p) => !p.isClosed() && prompts(p, extensionId));

/**
 * Waits for the wallet to ask about a request. Undefined when `over` says the request was answered without a
 * question (a site that is connected already), or nothing was asked in time.
 */
export async function asked(context: BrowserContext, extensionId: string, over: () => boolean, timeoutMs = 30_000): Promise<Question | undefined> {
  for (const until = Date.now() + timeoutMs; Date.now() < until && !over(); await new Promise((r) => setTimeout(r, 250))) {
    for (const window of windows(context, extensionId)) {
      // A window that came while the wallet was locked asks for the password first.
      if (await locked(window)) continue;
      for (const ask of ASKS) {
        const yes = window.getByTestId(ask.yes).first();
        if (await visible(yes)) return { window, yes, no: window.getByTestId(ask.no).first() };
      }
    }
  }
  return undefined;
}

/**
 * Presses yes, and sees the window through until the page has its answer. A wallet carried over from an
 * earlier browser asks for its password once more as it signs: typed, it goes on by itself. False when the
 * button can't be pressed.
 */
export async function agree(q: Question, over: () => boolean): Promise<boolean> {
  if (!(await q.yes.click({ timeout: 20_000 }).then(() => true, () => false))) return false;
  for (const until = Date.now() + 10_000; Date.now() < until && !over() && !q.window.isClosed(); await new Promise((r) => setTimeout(r, 250))) {
    await locked(q.window).catch(() => false);
  }
  return true;
}

/** What the window warns about on the request it shows: a fee it can't estimate, a preview it can't make. */
export async function warning(window: Page): Promise<string | undefined> {
  const said = await window.locator('[data-testid="warning-banner"], [data-testid="txn-detail-error"], [data-testid="txScanner-error-component"]').allInnerTexts().catch(() => []);
  // Its icons are letters of a font of its own.
  const plain = said.map((t) => t.replace(/[\u{F0000}-\u{FFFFD}]/gu, "").replace(/\s+/g, " ").trim()).filter(Boolean);
  return [...new Set(plain)].join(" ") || undefined;
}
