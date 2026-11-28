/**
 * Coinbase Wallet as a wallet extension: its pinned build, from the Chrome Web Store, and its screens (ui.ts)
 * as the driver interface wants them. It asks about each request in a window of its own, and keeps a network
 * for each site rather than one for all: a site it connects starts on Ethereum, and is put on the network
 * chosen here as soon as the connection is given.
 */
import type { BrowserContext, Page } from "playwright";
import type { Network, WalletDriver, WalletScreens } from "../extension/driver.js";
import * as ui from "./ui.js";

export const coinbase: WalletDriver = {
  id: "coinbase",
  build: {
    version: "3.151.1",
    url: "https://clients2.googleusercontent.com/crx/blobs/ARGaeZJYa_mD8-WXCCMiytKuib_fmRE3tRsiSyNZvo0_8-n06HabPulpl-6HES6kERFiWzCYSlI6efD7LyOiNLXNtcLZNlHiqsAKbEADq0Og7Znr60Ct4bwHESAQKXONeP-dAMZSmuUSeBed3Uk4i6V_ayG48lmP2gU1NQ/HNFANKNOCFEOFBDDGCIJNMHNFNKDNAAD_3_151_1_0.crx",
    sha256: "091bcea68c23c04ec14e2ed3c9ce992ea3dce1b57fe75732f75eab1e8ad7f1d3",
    format: "crx",
  },
  open: async (context, extensionId, log) => {
    await ui.makeRoom(context, extensionId);
    return screens(context, extensionId, log);
  },
};

function screens(context: BrowserContext, id: string, log: (m: string) => void): WalletScreens {
  let cb!: Page;
  /** The network a site is put on when it connects. Unknown in a session that carries a profile on: its sites have theirs already. */
  let network: Network | undefined;
  return {
    async setUp(key) {
      cb = await ui.walletPage(context, id);
      await ui.onboard(cb, key);
    },
    async unlock() {
      cb = await ui.walletPage(context, id);
      await ui.unlock(cb);
    },
    async useAccount(address, key) {
      if (!(await ui.selectAccount(cb, address))) await ui.importKey(cb, key);
    },
    async useNetwork(to) {
      if (!(await ui.hasNetwork(cb, to))) {
        if (!to.rpcUrl) throw new Error(`Coinbase Wallet has no network with chain id ${to.id}, and the run has no RPC to add it with.`);
        await ui.addNetwork(cb, { ...to, rpcUrl: to.rpcUrl });
        if (!(await ui.hasNetwork(cb, to))) throw new Error(`Coinbase Wallet doesn't list ${to.name} (chain ${to.id}) after it was added.`);
      }
      network = to;
    },
    async asked(request, over, timeoutMs) {
      const q = await ui.asked(context, id, over, timeoutMs);
      if (!q) return undefined;
      return {
        no: () => q.no.click(),
        async yes() {
          const host = request.kind === "connect" && network && request.chainId !== network.id ? await ui.site(q.window) : undefined;
          if (!(await ui.agree(q, over))) {
            // It keeps Confirm shut on what the account can't pay for.
            const why = await ui.warning(q.window);
            await q.no.click().catch(() => {});
            return { pressed: false, why };
          }
          if (host && network) {
            await q.window.waitForEvent("close", { timeout: 10_000 }).catch(() => {});
            if (await ui.siteNetwork(cb, host, network)) log(`put ${host} on ${network.name}`);
            else log(`could not put ${host} on ${network.name}: it stays on the network Coinbase Wallet gave it`);
          }
          return { pressed: true };
        },
      };
    },
  };
}
