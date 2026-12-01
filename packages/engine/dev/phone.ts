/**
 * A phone made ready for a wallet's tests (src/phone/prepare.ts). The phone is the first of DAPPDRILL_PHONES,
 * or --phone adb://host:port[/serial].
 *
 *   pnpm phone pull <wallet>      the pinned build from a phone that has it from Play, into the cache
 *   pnpm phone prepare <wallet>   the build installed and set up, saved as the snapshot the wallet's tests start from
 *   pnpm phone snapshots          what the phone has saved
 */
import { isPhone, PhoneWalletId } from "@dappdrill/core";
import { Phone } from "../src/phone/adb.js";
import { prepare, pull } from "../src/phone/prepare.js";
import { phoneDriverFor } from "../src/wallet/wallets.js";

const args = process.argv.slice(2);
const flag = args.indexOf("--phone");
const address = flag >= 0 ? args.splice(flag, 2)[1] : process.env.DAPPDRILL_PHONES?.split(",")[0]?.trim();
const [what, wallet] = args;
const usage = `pnpm phone pull|prepare <${PhoneWalletId.options.join("|")}> [--phone adb://host:port[/serial]], or pnpm phone snapshots`;

if (!address) throw new Error(`No phone: set DAPPDRILL_PHONES or pass --phone. ${usage}`);
const phone = Phone.parse(address);
const log = (m: string) => console.log(m);

if (what === "snapshots") console.log((await phone.snapshots()).join("\n") || "none");
else if ((what === "pull" || what === "prepare") && wallet && isPhone(wallet as PhoneWalletId)) {
  const driver = phoneDriverFor(wallet as PhoneWalletId);
  if (what === "pull") await pull(driver, phone, log);
  else await prepare(driver, phone, log);
} else {
  console.error(usage);
  process.exit(2);
}
