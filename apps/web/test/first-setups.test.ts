import { describe, expect, it } from "vitest";
import type { Action, Suite } from "@dappdrill/core";
import { firstSetups, neverSetUp } from "../src/lib/lines";

const asked: Action = { type: "action", by: "llm", do: "Connect the wallet: it is listed as Rabby" };
const recorded: Action = { type: "action", by: "code", do: "Connect the wallet: it is listed as Rabby", run: [{ kind: "wait", ms: 1 }] } as Action;
const suite = (rabby: Action[], trust?: Action[]): Pick<Suite, "wallets"> => ({ wallets: { rabby: { setup: { startPath: "/", steps: rabby } }, ...(trust ? { trust: { setup: { startPath: "/", steps: trust } } } : {}) } });

const tests = [
  { id: "t1", wallet: null },
  { id: "t2", wallet: "rabby" as const },
  { id: "t3", wallet: "rabby" as const },
  { id: "t4", wallet: "trust" as const },
];

describe("a wallet's first setup", () => {
  it("is one with no step recorded yet", () => {
    expect(neverSetUp(suite([asked, asked]), "rabby")).toBe(true);
    expect(neverSetUp(suite([recorded, asked]), "rabby")).toBe(false);
    // The default wallet, and a wallet listed as the default is, have no setup of their own.
    expect(neverSetUp(suite([asked]), "builtin")).toBe(false);
    expect(neverSetUp(suite([asked]), "metamask")).toBe(false);
  });

  it("is what a repair is for when every test of it runs with such a wallet", () => {
    expect(firstSetups(suite([asked]), { tests: [], then: ["t2", "t3"] }, tests)).toEqual(["rabby"]);
    expect(firstSetups(suite([asked], [asked]), { tests: [{ testId: "t2", name: "a", status: "waiting" }], then: ["t2", "t4"] }, tests)).toEqual(["rabby", "trust"]);
  });

  it("is not what a repair is for once a setup was recorded, or when it repairs other tests too", () => {
    expect(firstSetups(suite([recorded]), { tests: [], then: ["t2"] }, tests)).toEqual([]);
    expect(firstSetups(suite([asked]), { tests: [], then: ["t1", "t2"] }, tests)).toEqual([]);
    expect(firstSetups(suite([asked], [recorded]), { tests: [], then: ["t2", "t4"] }, tests)).toEqual([]);
    expect(firstSetups(suite([asked]), { tests: [], then: [] }, tests)).toEqual([]);
  });
});
