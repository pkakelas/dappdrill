/**
 * Fetches the pinned build of every wallet extension into the cache, checked and unpacked, so a run (or a
 * worker image) doesn't wait on a download. DAPPDRILL_WALLET_BUILDS, a folder or URL prefix, is tried first.
 *
 *   pnpm wallets
 */
import { WALLET_NAME } from "@dappdrill/core";
import { unpacked } from "../src/wallet/extension/build.js";
import { DRIVERS } from "../src/wallet/wallets.js";

let failed = false;
for (const driver of DRIVERS) {
  const name = `${WALLET_NAME[driver.id]} ${driver.build.version}`;
  try {
    console.log(`${name}: ${await unpacked(driver.id, driver.build)}`);
  } catch (e) {
    failed = true;
    console.error(`${name}: ${(e as Error).message}`);
  }
}
process.exit(failed ? 1 : 0);
