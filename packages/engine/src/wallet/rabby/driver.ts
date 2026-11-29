/**
 * Rabby as a wallet extension: its pinned build, and its screens (ui.ts) as the driver interface wants them.
 * Rabby asks about each request in a window it opens itself. It has no network of its own: each site is on the
 * network it was connected on, so the network chosen here is the one picked on the screen that connects a site.
 */
import type { BrowserContext, Page } from "playwright";
import type { Network, WalletDriver, WalletScreens } from "../extension/driver.js";
import * as ui from "./ui.js";

export const rabby: WalletDriver = {
  id: "rabby",
  build: {
    version: "0.94.17",
    url: "https://github.com/RabbyHub/Rabby/releases/download/v0.94.17/Rabby_v0.94.17.zip",
    sha256: "e09fbda55da5fec3c32a68eac49ead4909ce34cf64b6c5a4b2098c1a34a90f9a",
    format: "zip",
  },
  open: async (context, extensionId, log) => screens(context, extensionId, log),
};

function screens(context: BrowserContext, id: string, log: (m: string) => void): WalletScreens {
  let home!: Page;
  let chosen: { network: Network; listed: ui.Listed } | undefined;
  return {
    async setUp(key) {
      home = await ui.ownTab(context, id, true);
      await ui.onboard(home, key);
    },
    async unlock() {
      home = await ui.ownTab(context, id, false);
      await ui.unlock(home, id);
    },
    async useAccount(address, key) {
      if (!(await ui.selectAccount(home, id, address))) await ui.importKey(home, id, key);
    },
    async useNetwork(network) {
      chosen = { network, listed: await ui.ensureNetwork(home, id, network) };
    },
    async asked(request, over, timeoutMs) {
      const prompt = await ui.asked(context, id, over, timeoutMs);
      if (!prompt) return undefined;
      return {
        no: () => prompt.no.click(),
        async yes() {
          if (request.kind === "connect" && chosen && !(await ui.pickNetwork(prompt.page, chosen.listed))) {
            log(`${chosen.network.name} isn't listed on the screen that connects a site; the site was connected on the network Rabby offered`);
          }
          const agreed = await ui.agree(prompt);
          if (!agreed.pressed) await prompt.no.click().catch(() => {});
          return agreed;
        },
      };
    },
  };
}
