/**
 * Trust Wallet as a wallet extension: its pinned build, and its screens (ui.ts) as the driver interface wants them.
 * Trust Wallet opens a window of its own for every request and closes it once answered. Each wallet in it is
 * named after its account's address, which is how an account is found again.
 */
import type { BrowserContext, Page } from "playwright";
import { privateKeyToAccount } from "viem/accounts";
import type { WalletDriver, WalletScreens } from "../extension/driver.js";
import * as ui from "./ui.js";

export const trust: WalletDriver = {
  id: "trust",
  // From the Chrome Web Store, the build its update service hands out; no other official build is published.
  build: {
    version: "26.48.1",
    url: "https://clients2.googleusercontent.com/crx/blobs/ARGaeZKTM_XgMUMFJFYDvxCgRa7lOqKc8dDd8Vu5eWQqvYJSagkd-fYq4CMiKlOizaGvc3rLmjYNCtlKEiRTdIkRrRxIkcaz8POx4Cd4FFuWsE3eIEdfwGFgb_oPOm-b5ezLAMZSmuUzRAUY_SnycO6mtczg7eYE6CyD7Q/EGJIDJBPGLICHDCONDBCBDNBEEPPGDPH_26_48_1_0.crx",
    sha256: "83c2ddc69cb2069cb38843ebcf90d46b38ae62aba925e68d15ee32a4a1a817fe",
    format: "crx",
  },
  open: async (context, extensionId, log) => screens(context, extensionId, log),
};

/**
 * A page of ours that a site's network is chosen from. Trust Wallet has no screen for the network of a site
 * that isn't connected: it is the one the last such site switched to. It shows itself on https pages only.
 * The page asks for the chain in its address when its button is pressed and writes what it was answered:
 * a script of ours wouldn't see the wallet in every browser (a stealth one runs ours in a world of its own).
 */
const SITE_URL = "https://network.dappdrill.test/";
const SITE_PAGE = `<title>Network</title><body><button id="switch">Switch</button><pre id="said"></pre><script>
const said = document.getElementById("said");
document.getElementById("switch").onclick = async () => {
  said.textContent = "";
  while (!window.ethereum) await new Promise((r) => setTimeout(r, 50));
  window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: location.hash.slice(1) }] }).then(
    () => (said.textContent = "switched"),
    (e) => (said.textContent = JSON.stringify({ code: e.code, message: e.message })),
  );
};
</script>`;

type RpcError = { code: number; message: string };

function screens(context: BrowserContext, id: string, log: (m: string) => void): WalletScreens {
  /** Does `work` on a tab of ours on Trust Wallet's home screen, closed after. */
  const onHome = async (work: (page: Page) => Promise<void>) => {
    const page = await ui.home(context, id);
    try {
      await work(page);
    } finally {
      await page.close().catch(() => {});
    }
  };
  // The tab offering to add a wallet, opened on every start, shows nothing the tests need.
  const closeOnboarding = () => Promise.all(ui.onboardingTabs(context, id).map((p) => p.close().catch(() => {})));

  /** Has `site` ask Trust Wallet to switch to the chain in its address, and agrees when it asks. Undefined once switched. */
  const switchFrom = async (site: Page): Promise<RpcError | undefined> => {
    await site.locator("#switch").click();
    const said = site.locator("#said:not(:empty)");
    let done = false;
    const answered = said.waitFor({ timeout: 60_000 }).then(() => (done = true), () => (done = true));
    const ask = await ui.asked(context, id, () => done, 30_000);
    await ask?.yes.click();
    await answered;
    const answer = await said.textContent({ timeout: 1_000 }).catch(() => null);
    if (!answer) return { code: -32603, message: "it gave no answer" };
    return answer === "switched" ? undefined : (JSON.parse(answer) as RpcError);
  };

  return {
    async setUp(key) {
      const page = await ui.firstRunPage(context, id);
      await ui.onboard(page, key, privateKeyToAccount(key).address);
      await closeOnboarding();
      await onHome(async () => {});
    },
    async unlock() {
      await onHome(async () => {});
      await closeOnboarding();
    },
    async useAccount(address, key) {
      await onHome(async (page) => {
        if (!(await ui.selectWallet(page, address))) await ui.addWallet(context, page, id, key, address);
      });
    },
    async useNetwork(network) {
      const chainId = `0x${network.id.toString(16)}`;
      await context.route(SITE_URL, (route) => route.fulfill({ contentType: "text/html", body: SITE_PAGE }));
      const site = await context.newPage();
      try {
        await site.goto(`${SITE_URL}#${chainId}`);
        let error = await switchFrom(site);
        if (error?.code === 4902) {
          const rpcUrl = network.rpcUrl;
          if (!rpcUrl) throw new Error(`Trust Wallet has no network with chain id ${network.id}, and the run has no RPC to add it with.`);
          await onHome((page) => ui.addNetwork(page, id, { ...network, rpcUrl }));
          error = await switchFrom(site);
        }
        if (error) throw new Error(`Trust Wallet didn't switch to ${network.name} (chain ${network.id}): ${error.message}`);
      } finally {
        await site.close().catch(() => {});
        await context.unroute(SITE_URL).catch(() => {});
      }
    },
    async asked(_request, over, timeoutMs) {
      const buttons = await ui.asked(context, id, over, timeoutMs);
      if (!buttons) return undefined;
      return {
        no: () => buttons.no.click(),
        async yes() {
          if (await buttons.yes.click({ timeout: 20_000 }).then(() => true, () => false)) {
            const alert = await ui.goOnPastAlert(buttons.page);
            if (alert) log(`went on past its alert: ${alert}`);
            return { pressed: true };
          }
          const why = await ui.warning(buttons.page);
          await buttons.no.click().catch(() => {});
          return { pressed: false, why };
        },
      };
    },
  };
}
