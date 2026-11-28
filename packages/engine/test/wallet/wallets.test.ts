import { describe, expect, it } from "vitest";
import { Test } from "@dappdrill/core";
import type { WalletDriver } from "../../src/wallet/extension/driver.js";
import { ExtensionWallet } from "../../src/wallet/extension/wallet.js";
import { DRIVERS, driverFor, sessionWallet } from "../../src/wallet/wallets.js";
import { withWallet } from "../../dev/target.js";
import { FakeChain } from "../signing/fake-chain.js";

const chains = new FakeChain(31337, {});

/** A driver whose screens are never opened: refusals come before any of them. */
const fake: WalletDriver = {
  id: "rabby",
  build: { version: "0.0.0", url: "https://wallet-builds.invalid/rabby.zip", sha256: "0".repeat(64), format: "zip" },
  open: () => Promise.reject(new Error("no screens in this test")),
};

describe("the wallets", () => {
  it("each have a driver of their own, with a build pinned from where its makers publish it", () => {
    expect(new Set(DRIVERS.map((d) => d.id)).size).toBe(DRIVERS.length);
    for (const d of DRIVERS) {
      expect(d.build.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(d.build.url).toMatch(/^https:\/\//);
      // The Chrome Web Store writes the version with underscores in the file's name.
      expect(d.build.url.replaceAll("_", ".")).toContain(d.build.version);
    }
    expect(driverFor("metamask").build).toMatchObject({ version: "13.50.0", sha256: "b759caca275dec1a10edfebb9d1de1d26589a92104d8b0523ec442930e20e47c" });
  });

  it("say plainly which can't be run yet", () => {
    expect(() => driverFor("rabby")).toThrow("Tests with Rabby can't be run yet: DappDrill has no driver for its extension.");
    expect(() => driverFor("coinbase")).toThrow("Tests with Coinbase Wallet can't be run yet");
  });

  it("give the DappDrill wallet for builtin, with no extension to load", async () => {
    const wallet = await sessionWallet("builtin", { chains, startChainId: 31337, brand: "metamask" });
    expect(wallet.id).toBe("builtin");
    expect(wallet.extension).toBeUndefined();
  });
});

describe("a wallet extension refuses what only the DappDrill wallet can do", () => {
  const start = { chains, startChainId: 31337 };

  it("two wallets at once", () => {
    expect(() => new ExtensionWallet(fake, { ...start, twoWallets: true })).toThrow("Two wallets at once needs the DappDrill wallet: the browser has Rabby alone.");
  });

  it("answering a network switch with “unknown chain”", () => {
    expect(() => new ExtensionWallet(fake, { ...start, policy: { unknownChainOnce: true } })).toThrow("Rabby knows the chains it knows: answering a network switch with “unknown chain” needs the DappDrill wallet.");
  });

  it("refusing a request with a code other than a user's 4001", async () => {
    const wallet = new ExtensionWallet(fake, start);
    await expect(wallet.reject("req_1", 4100)).rejects.toThrow("Rabby can only refuse a request as a user does, with 4001. Answering with 4100 needs the DappDrill wallet.");
    await expect(wallet.reject("req_1")).rejects.toThrow("wallet request req_1 is not pending");
  });

  it("and the rest of the policy is its to keep", () => {
    const wallet = new ExtensionWallet(fake, { ...start, policy: { autoConnect: false } });
    expect(wallet.policy()).toMatchObject({ autoConnect: false, autoSwitch: true });
    expect(wallet.id).toBe("rabby");
  });
});

describe("--wallet", () => {
  const test = (id: string, wallet?: string) => Test.parse({ id, name: id, goal: id, wallet, steps: [{ type: "check", by: "llm", claim: "It went." }] });
  const suite = { tests: [test("a"), test("b", "metamask")] };

  it("runs every test with the wallet named, in place of its own", () => {
    expect(withWallet(suite, { wallet: "builtin" }).tests.map((t) => t.wallet)).toEqual(["builtin", "builtin"]);
    expect(withWallet(suite, {})).toBe(suite);
  });

  it("names the wallets there are when it isn't one", () => {
    expect(() => withWallet(suite, { wallet: "phantom" })).toThrow("--wallet phantom: it can be builtin, metamask, rabby, coinbase, trust.");
  });
});
