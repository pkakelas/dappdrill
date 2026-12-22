/** Xaman, the XRP Ledger's wallet, on an Android phone. Its screens are in ui.ts. */
import { read, words } from "../../phone/screen.js";
import type { PhoneDriver } from "../phone/driver.js";
import { accept, decline, fields, locked, PACKAGE, passcode, setUp, signScreen, unlock, useAccount } from "./ui.js";

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** How often the screen is read while waiting for Xaman to ask: a read takes about 2 s by itself. */
const POLL_MS = 500;

export const xaman: PhoneDriver = {
  id: "xaman",
  family: "xrpl",
  build: {
    version: "5.4.0",
    package: PACKAGE,
    files: [{ name: "base.apk", sha256: "c19a3d2e4d430ad18529ea4c16871f5c2dbd4e1f2915502fd6bb521c6e4e68c4" }],
    arm64Only: true,
  },
  open(phone, log) {
    /** The link opened last: Xaman locked drops it once it is unlocked, so it is opened again. */
    let opened: string | undefined;
    return {
      setUp: () => setUp(phone, log),
      unlock: () => unlock(phone, log),
      useAccount: (account) => useAccount(phone, account, log),
      async open(uri) {
        opened = uri;
        await phone.openLink(uri, PACKAGE);
      },
      async asked(timeoutMs, stop) {
        const deadline = Date.now() + timeoutMs;
        let last = "";
        while (Date.now() < deadline && !stop()) {
          const nodes = await read(phone);
          const shows = words(nodes, 30);
          if (shows !== last) log(`phone: ${shows}`);
          last = shows;
          if (locked(nodes)) {
            log("phone: unlocking with the passcode");
            await passcode(phone, nodes);
            if (opened) await phone.openLink(opened, PACKAGE);
            continue;
          }
          const screen = signScreen(nodes);
          if (screen) {
            const params = fields(screen);
            const method = screen.title.replace(/\s+/g, "");
            return {
              // Signing in signs nothing that goes to the ledger: Xaman's own way of connecting.
              kind: method === "SignIn" ? "connect" : "sign",
              method,
              params,
              screen: words(nodes),
              yes: () => accept(phone, log),
              no: () => decline(phone, log),
            };
          }
          await pause(POLL_MS);
        }
        return undefined;
      },
    };
  },
};
