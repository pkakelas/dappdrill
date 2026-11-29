import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CodeAssert, fillValues, LineResult, linesForWallet, outcomeOf, setupForWallet, Suite, Test, TestResult, withRecordings, type Action, type Check } from "../src/suite.js";

const line = (status: LineResult["status"]) => LineResult.parse({ status, by: "code" });

describe("outcomeOf", () => {
  it("is Passed only when every line passed", () => {
    expect(outcomeOf([line("pass"), line("pass")])).toBe("passed");
  });

  it("is Failed when any line failed, whatever the others say", () => {
    expect(outcomeOf([line("pass"), line("unsure"), line("fail"), line("skipped")])).toBe("failed");
  });

  it("is Couldn't verify when nothing failed but a line is unsure or wasn't reached", () => {
    expect(outcomeOf([line("pass"), line("unsure")])).toBe("unverified");
    expect(outcomeOf([line("pass"), line("skipped")])).toBe("unverified");
  });
});

describe("Test", () => {
  const base = { id: "t", name: "T", goal: "G" };

  it("takes actions and checks done by code or by a model", () => {
    const test = Test.parse({
      ...base,
      steps: [
        { type: "action", by: "code", do: "Click Deposit.", run: [{ kind: "click", target: { role: "button", name: "Deposit" } }] },
        { type: "action", by: "llm", do: "Pick the first market in the list." },
        { type: "check", by: "code", claim: "It was mined.", expect: { kind: "mined" } },
        { type: "check", by: "llm", claim: "The page says the deposit went through." },
      ],
    });
    expect(test.startPath).toBe("/");
    expect(test.steps.map((s) => `${s.type} ${s.by}`)).toEqual(["action code", "action llm", "check code", "check llm"]);
  });

  it("takes a code action that isn't recorded yet, and refuses a code check with nothing to expect", () => {
    expect(Test.parse({ ...base, steps: [{ type: "action", by: "code", do: "Click." }] }).steps[0]).toMatchObject({ run: [] });
    expect(Test.safeParse({ ...base, steps: [{ type: "check", by: "code", claim: "It worked." }] }).success).toBe(false);
  });
});

describe("what a test's account starts with", () => {
  const base = { id: "t", name: "T", goal: "G", steps: [{ type: "action", by: "llm", do: "Bridge 0.01 ETH." }] };

  it("is the app's own list when the test says nothing, and may be nothing at all", () => {
    expect(Test.parse(base).fund).toBeUndefined();
    expect(Test.parse({ ...base, fund: [] }).fund).toEqual([]);
    expect(Test.parse({ ...base, fund: [{ chainId: 84532, amount: "0.02" }] }).fund).toEqual([{ chainId: 84532, amount: "0.02" }]);
    expect(Test.safeParse({ ...base, fund: [{ amount: "1" }] }).success).toBe(false);
  });
});

describe("fillValues", () => {
  const written = Test.parse({
    id: "w",
    name: "Withdraw",
    goal: "Take {{amount}} out.",
    values: { amount: { from: 20, to: 21 }, price: { from: 100, to: 200, decimals: 1 } },
    steps: [
      { type: "action", by: "code", do: "Enter {{amount}}.", run: [{ kind: "fill", target: { role: "textbox", name: "Amount" }, value: "{{amount}}" }] },
      { type: "check", by: "code", claim: "Cash fell by {{amount}}.", expect: { kind: "changes", figure: "Cash", by: "-{{amount}}" } },
      { type: "check", by: "llm", claim: "An order at {{price}} is listed, and {{other}} is left alone." },
    ],
    cleanup: [{ type: "action", by: "llm", do: "Cancel the order at {{price}}." }],
  });

  it("writes one pick of each value everywhere it is named", () => {
    const { test, values } = fillValues(written, () => 0.5);
    expect(values).toEqual({ amount: "20.50", price: "150.0" });
    expect(JSON.stringify(test.steps[0])).toContain('"value":"20.50"');
    expect(test.steps[1]).toMatchObject({ claim: "Cash fell by 20.50.", expect: { by: "-20.50" } });
    expect(test.steps[2]).toMatchObject({ claim: "An order at 150.0 is listed, and {{other}} is left alone." });
    expect(test.cleanup[0]).toMatchObject({ do: "Cancel the order at 150.0." });
  });

  it("leaves a test with no values as it was", () => {
    const plain = Test.parse({ id: "t", name: "T", goal: "G", steps: [{ type: "check", by: "code", claim: "Mined.", expect: { kind: "mined" } }] });
    expect(fillValues(plain)).toEqual({ test: plain, values: {} });
  });
});

describe("withRecordings", () => {
  const test = Test.parse({
    id: "o",
    name: "Order",
    goal: "Place an order.",
    values: { size: { from: 0.01, to: 0.05 }, price: { from: 100, to: 200 } },
    steps: [
      { type: "action", by: "code", do: "Enter {{size}} as the size and {{price}} as the price." },
      { type: "action", by: "code", do: "Click Place order.", run: [{ kind: "click", target: { role: "button", name: "Old" } }] },
      { type: "action", by: "llm", do: "Cancel whatever is open." },
      { type: "check", by: "llm", claim: "The order is listed." },
    ],
  });
  const fill = (name: string, value: string) => ({ kind: "fill" as const, target: { role: "textbox", name }, value });
  const click = (name: string) => ({ kind: "click" as const, target: { role: "button", name } });
  const result = (steps: Partial<LineResult>[]) =>
    TestResult.parse({ testId: "o", outcome: "passed", values: { size: "0.03", price: "150.03" }, steps: steps.map((s) => ({ status: "pass", by: "llm", ...s })), durationMs: 0, costUsd: 0 });

  it("writes in what a model did for an action as its code, with the run's values under their names", () => {
    const made = withRecordings(test, result([{ recorded: [fill("Size", "0.03"), fill("Price", "150.03")] }, { recorded: [click("Place 0.03")] }, { recorded: [click("Cancel")] }, {}]));
    expect(made.steps[0]).toMatchObject({ run: [{ value: "{{size}}" }, { value: "{{price}}" }] });
    expect(made.steps[1]).toMatchObject({ run: [{ target: { name: "Place {{size}}" } }] });
    // A line that was only a sentence is code once a model has done it.
    expect(made.steps[2]).toEqual({ type: "action", by: "code", do: "Cancel whatever is open.", run: [click("Cancel")] });
    expect(made.steps[3]).toEqual(test.steps[3]);
  });

  it("leaves a line alone when the action didn't pass or code did it", () => {
    const made = withRecordings(test, result([{ status: "unsure", recorded: [fill("Size", "0.03")] }, { by: "code" }, {}, {}]));
    expect(made).toEqual(test);
  });

  it("doesn't keep a recording that lost a value the sentence names", () => {
    const made = withRecordings(test, result([{ recorded: [fill("Size", "0.03"), fill("Price", "150")] }, {}, {}, {}]));
    expect(made.steps[0]).toEqual(test.steps[0]);
  });
});

describe("a copy with a wallet the app lists under another name", () => {
  const pick: Action = { type: "action", by: "code", do: "Open the list of wallets and pick the first.", run: [{ kind: "click", target: { text: "MetaMaskInstalled", withinDialog: true } }] };
  const bridge: Action = { type: "action", by: "code", do: "Click Bridge.", run: [{ kind: "click", target: { role: "button", name: "Bridge" } }] };
  const shown: Check = { type: "check", by: "code", claim: "The header shows Metamask as connected.", expect: { kind: "shows", text: "Metamask" } };

  it("leaves the lines that name the default's brand to be written again, with the wallet's own name", () => {
    expect(linesForWallet([pick, bridge, shown], "rabby", "metamask")).toEqual([
      { type: "action", by: "llm", do: pick.do },
      bridge,
      { type: "check", by: "llm", claim: "The header shows Rabby as connected." },
    ]);
  });

  it("keeps every line for the default wallet and for the wallet of that brand", () => {
    for (const wallet of ["builtin", "metamask"] as const) expect(linesForWallet([pick, bridge, shown], wallet, "metamask")).toEqual([pick, bridge, shown]);
  });

  it("gets a setup to record only when the default's doesn't fit it", () => {
    const setup = { startPath: "/", steps: [{ ...pick, do: "Connect the wallet (it is listed as MetaMask)." }] };
    expect(setupForWallet(setup, "trust", "metamask")).toEqual({ startPath: "/", steps: [{ type: "action", by: "llm", do: "Connect the wallet (it is listed as Trust Wallet)." }] });
    expect(setupForWallet(setup, "metamask", "metamask")).toBeUndefined();
    expect(setupForWallet(setup, "builtin", "metamask")).toBeUndefined();
  });
});

describe("the suites written by hand", () => {
  it.each(["harbor-vault", "pod", "axelar"])("%s parses, with every value it names declared", (name) => {
    const file = new URL(`../../../fixtures/${name}/tests.json`, import.meta.url);
    const suite = Suite.parse(JSON.parse(readFileSync(file, "utf8")));
    expect(suite.setup?.steps.length).toBeGreaterThan(0);
    expect(new Set(suite.tests.map((t) => t.id)).size).toBe(suite.tests.length);
    for (const test of suite.tests) expect(JSON.stringify(fillValues(test).test), test.id).not.toMatch(/\{\{\w+\}\}/);
  });
});

describe("CodeAssert", () => {
  it("takes a page's path for where a figure is read, and not a label", () => {
    expect(CodeAssert.safeParse({ kind: "changes", figure: "Cash", by: 20, on: "/home" }).success).toBe(true);
    expect(CodeAssert.safeParse({ kind: "changes", figure: "Your position", by: 20, on: "Your position" }).success).toBe(false);
  });
});
