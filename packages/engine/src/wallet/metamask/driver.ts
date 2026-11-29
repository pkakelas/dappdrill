/**
 * MetaMask as a wallet extension: its pinned build, and its screens (ui.ts) as the driver interface wants them.
 * MetaMask asks about every request on one page of its own, kept open in a tab of ours.
 */
import type { BrowserContext, Page } from "playwright";
import { english, generateMnemonic } from "viem/accounts";
import type { WalletDriver, WalletScreens } from "../extension/driver.js";
import * as ui from "./ui.js";

export const metamask: WalletDriver = {
  id: "metamask",
  build: {
    version: "13.50.0",
    url: "https://github.com/MetaMask/metamask-extension/releases/download/v13.50.0/metamask-chrome-13.50.0.zip",
    sha256: "b759caca275dec1a10edfebb9d1de1d26589a92104d8b0523ec442930e20e47c",
    format: "zip",
  },
  open: async (context, extensionId, log) => screens(context, extensionId, log),
};

function screens(context: BrowserContext, id: string, log: (m: string) => void): WalletScreens {
  let mm!: Page;
  const prompt = () => mm.goto(ui.promptUrl(id));
  // One screen of MetaMask's is enough, and a second would show the same request: a tab it opens by itself is closed.
  const closeStrays = async () => {
    const stray = async (page: Page) => {
      await page.waitForLoadState("domcontentloaded").catch(() => {});
      if (page !== mm && page.url().startsWith(`chrome-extension://${id}/`)) await page.close().catch(() => {});
    };
    for (const other of context.pages()) await stray(other);
    context.on("page", (page) => void stray(page));
  };
  return {
    async setUp(key) {
      mm = await ui.homePage(context, id, true);
      // The recovery phrase is nobody's: the account the tests use is imported from its key.
      await ui.onboard(mm, generateMnemonic(english));
      await ui.importKey(mm, key);
      await closeStrays();
    },
    async unlock() {
      mm = await ui.homePage(context, id, false);
      await ui.unlock(mm, id);
      await closeStrays();
    },
    async useAccount(address, key) {
      if (!(await ui.selectAccount(mm, address))) await ui.importKey(mm, key);
      await prompt();
    },
    async useNetwork(network) {
      if (!(await ui.selectNetwork(mm, network.id))) {
        if (!network.rpcUrl) throw new Error(`MetaMask has no network with chain id ${network.id}, and the run has no RPC to add it with.`);
        await ui.addNetwork(mm, { ...network, rpcUrl: network.rpcUrl });
        if (!(await ui.selectNetwork(mm, network.id))) throw new Error(`MetaMask doesn't list ${network.name} (chain ${network.id}) after it was added.`);
      }
      await prompt();
    },
    async asked(request, over, timeoutMs) {
      const buttons = await ui.asked(mm, id, over, timeoutMs);
      if (!buttons) return undefined;
      return {
        no: () => buttons.no.click(),
        async yes() {
          if (request.method === "eth_sendTransaction") {
            // Never in the way of the answer: a fee left as MetaMask offered it is what a user gets too.
            const room = await ui.feeHeadroom(mm).catch((e) => void log(`the network fee was left as offered: ${(e as Error).message.split("\n")[0]}`));
            if (room) log(`only the gas price of the moment was offered as the fee on chain ${request.chainId}: ${room}`);
          }
          if (await buttons.yes.click({ timeout: 20_000 }).then(() => true, () => false)) return { pressed: true };
          // MetaMask keeps Confirm shut on what its security check flags and on what the account can't pay for.
          const why = await ui.warning(mm);
          await buttons.no.click().catch(() => {});
          return { pressed: false, why };
        },
      };
    },
  };
}
