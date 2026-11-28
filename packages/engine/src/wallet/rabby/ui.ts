/**
 * Rabby's own screens, driven the way a person would: the first run, unlocking, importing an account,
 * selecting one, adding a network, and the window it opens to ask about a request. The labels and routes are
 * those of the build pinned in driver.ts. Locators only.
 */
import type { BrowserContext, Locator, Page } from "playwright";
import type { Network } from "../extension/driver.js";

const PASSWORD = "dappdrill-test-wallet";

const SHORT = 3_000;

const visible = (locator: Locator, timeout = SHORT) => locator.first().waitFor({ state: "visible", timeout }).then(() => true, () => false);
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

/** A screen of Rabby's popup, opened in its own tab. Loaded afresh, so nothing of the screen before stays over it. */
async function go(page: Page, id: string, route: string): Promise<void> {
  await page.goto("about:blank");
  await page.goto(`chrome-extension://${id}/popup.html#/${route}`);
}

/** The tab Rabby opens by itself on a first run, or a new one. */
export async function ownTab(context: BrowserContext, id: string, firstRun: boolean): Promise<Page> {
  const own = () => context.pages().find((p) => p.url().startsWith(`chrome-extension://${id}/`));
  for (const until = Date.now() + (firstRun ? 6_000 : 0); !own() && Date.now() < until; ) await new Promise((r) => setTimeout(r, 200));
  const open = own();
  if (open) return open;
  const page = await context.newPage();
  await page.goto(`chrome-extension://${id}/index.html`);
  return page;
}

/** The first run: the account imported from its key, a password, usage data off. */
export async function onboard(page: Page, key: string): Promise<void> {
  await page.getByText("I already have an address", { exact: true }).click({ timeout: 60_000 });
  await page.getByText("Seed Phrase or Private Key", { exact: true }).click();
  await page.getByText("Private Key", { exact: true }).click();
  await page.locator("input:visible").first().fill(key);
  await button(page, "Next").click();
  await page.locator("#password").fill(PASSWORD);
  await page.locator("#confirmPassword").fill(PASSWORD);
  const usage = page.getByRole("switch").first();
  if ((await usage.getAttribute("aria-checked")) === "true") await usage.click();
  await button(page, "Confirm").click();
  await button(page, "Open Wallet").waitFor({ timeout: 60_000 });
}

/** Unlocks Rabby, which is locked whenever the browser starts. */
export async function unlock(page: Page, id: string): Promise<void> {
  await go(page, id, "unlock");
  await enterPassword(page);
}

async function enterPassword(page: Page): Promise<void> {
  const password = page.locator('input[type="password"]');
  await password.waitFor({ state: "visible", timeout: 60_000 });
  await password.fill(PASSWORD);
  await button(page, "Unlock").click();
  await password.waitFor({ state: "hidden", timeout: 60_000 });
}

/** Adds an account from its private key. Rabby selects it. */
export async function importKey(page: Page, id: string, key: string): Promise<void> {
  await go(page, id, "import/key");
  await page.locator("input:visible").first().fill(key);
  await button(page, "Confirm").click();
  await button(page, "Done").click({ timeout: 30_000 });
}

/** Selects an account Rabby has. False when it has none with this address. */
export async function selectAccount(page: Page, id: string, address: string): Promise<boolean> {
  await go(page, id, "switch-address");
  const a = address.toLowerCase();
  // The list writes an address short, and also shows the current one above it.
  const row = page.getByText(`${a.slice(0, 8)}...${a.slice(-6)}`, { exact: true }).last();
  if (!(await visible(row))) return false;
  await row.click();
  await page.waitForURL((url) => !url.hash.includes("switch-address"), { timeout: 10_000 }).catch(() => {});
  return true;
}

/** Where the screen that connects a site lists a network, and what finds it there. */
export interface Listed {
  tab: "Custom Network" | "Integrated Network";
  search: string;
}

/**
 * Makes sure Rabby has the network, adding it as a custom network with the RPC the run uses when it doesn't.
 * A chain Rabby integrates itself keeps Rabby's RPC, as a known network does in MetaMask; Rabby says so only
 * once a custom network with its id is confirmed, and its integrated list is searched by name, not by id.
 */
export async function ensureNetwork(page: Page, id: string, network: Network): Promise<Listed> {
  const custom: Listed = { tab: "Custom Network", search: String(network.id) };
  await go(page, id, "custom-testnet");
  const add = button(page, "Add Custom Network");
  await add.waitFor();
  const listed = page.getByText(`ID: ${network.id}`, { exact: true });
  if (await visible(listed, 1_000)) return custom;
  if (!network.rpcUrl) return { tab: "Integrated Network", search: network.name };
  // Rabby brings back a form left half filled, even after a reload.
  const form = page.locator("#id");
  if (!(await form.isVisible())) await add.click();
  const close = async () => {
    await page.locator(".ant-drawer").filter({ has: form }).getByRole("button", { name: "Cancel", exact: true }).click().catch(() => {});
    await form.waitFor({ state: "hidden", timeout: 5_000 }).catch(() => {});
  };
  await form.fill(String(network.id));
  await page.locator("#name").fill(network.name);
  await page.locator("#rpcUrl").fill(network.rpcUrl);
  await page.locator("#nativeTokenSymbol").fill(network.symbol);
  await button(page, "Confirm").first().click();
  const integrated = page.locator(".ant-modal").filter({ hasText: "already integrated by Rabby" });
  // Rabby checks that the RPC answers with this chain id.
  await Promise.race([listed.waitFor({ timeout: 30_000 }), integrated.waitFor({ timeout: 30_000 })]).catch(() => {});
  if (await integrated.isVisible()) {
    // Its name for the chain is the line above the RPC it shows.
    const lines = (await integrated.innerText()).split("\n").map((l) => l.trim()).filter(Boolean);
    const name = lines[lines.findIndex((l) => /^https?:\/\//.test(l)) - 1];
    await integrated.getByRole("button", { name: "Cancel", exact: true }).click();
    await integrated.waitFor({ state: "hidden", timeout: 5_000 }).catch(() => {});
    await close();
    return { tab: "Integrated Network", search: name ?? network.name };
  }
  if (await listed.isVisible()) return custom;
  const said = (await page.locator(".ant-form-item-explain-error").allInnerTexts().catch(() => [])).join(" ");
  await close();
  throw new Error(`Rabby did not add ${network.name} (chain ${network.id})${said ? `: ${said}` : "."}`);
}

/** Rabby asks in a window of its own, one request at a time: the newest is the one showing. */
const promptPage = (context: BrowserContext, id: string) =>
  context
    .pages()
    .filter((p) => !p.isClosed() && p.url().startsWith(`chrome-extension://${id}/notification.html`))
    .at(-1);

/** What agrees on each screen Rabby asks on: a connection, a transaction or signature, a network to add. */
const YES = ["Connect", "Sign", "Add"];

export interface Prompt {
  page: Page;
  yes: Locator;
  no: Locator;
}

/** Waits for Rabby to ask about a request. Undefined when `over` says it was answered without a question, or nothing was asked in time. */
export async function asked(context: BrowserContext, id: string, over: () => boolean, timeoutMs: number): Promise<Prompt | undefined> {
  for (const until = Date.now() + timeoutMs; Date.now() < until && !over(); await new Promise((r) => setTimeout(r, 250))) {
    const page = promptPage(context, id);
    if (!page) continue;
    if (await page.locator('input[type="password"]').isVisible().catch(() => false)) await enterPassword(page).catch(() => {});
    for (const name of YES) {
      const yes = button(page, name);
      if (await yes.isVisible().catch(() => false)) return { page, yes, no: button(page, "Cancel") };
    }
  }
  return undefined;
}

/** Picks the network a site that connects is put on. False when it isn't listed. */
export async function pickNetwork(page: Page, where: Listed): Promise<boolean> {
  await page.locator(".chain-selector").first().click();
  await page.getByText(where.tab, { exact: true }).last().click();
  await page.locator("input.ant-input").last().fill(where.search);
  const item = page.locator(".select-chain-item").first();
  if (!(await visible(item, 2_000))) {
    await page.keyboard.press("Escape");
    return false;
  }
  await item.click();
  return true;
}

/**
 * Agrees on what Rabby is asking. Its security check may hold the button until its alerts are dismissed, as a
 * user can with "Ignore all", and an account whose key Rabby holds asks once more with Confirm. Returns what
 * Rabby says when it keeps the button shut.
 */
export async function agree(prompt: Prompt): Promise<{ pressed: true } | { pressed: false; why?: string }> {
  const { page, yes } = prompt;
  const ignore = page.getByText("Ignore all", { exact: true });
  // Its checks come a moment after the screen, and the button waits for them.
  await page.waitForTimeout(1_000);
  let [pressed, ignored] = [false, false];
  for (const until = Date.now() + 15_000; !pressed && Date.now() < until; await page.waitForTimeout(250).catch(() => {})) {
    if (!ignored && (await ignore.isVisible().catch(() => false))) ignored = await ignore.click().then(() => true, () => false);
    else if (await yes.isEnabled().catch(() => false)) pressed = await yes.click({ timeout: 5_000 }).then(() => true, () => false);
  }
  if (!pressed) return { pressed: false, why: await warning(page) };
  const confirm = button(page, "Confirm");
  if (await visible(confirm, 5_000)) await confirm.click();
  return { pressed: true };
}

/** What Rabby says over the button it keeps shut, in a tooltip it leaves open there. */
async function warning(page: Page): Promise<string | undefined> {
  const said = await page.locator(".ant-tooltip-inner:visible").allInnerTexts().catch(() => []);
  return said.map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean).join(" ") || undefined;
}
