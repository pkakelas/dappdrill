import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Suite, Test } from "@dappdrill/core";
import { repairCommand } from "../src/commands/repair.js";
import { TestsFile, UsageError } from "../src/files.js";

const click = (name: string) => ({ kind: "click", target: { role: "button", name } });
const asked = vi.hoisted(() => ({ testIds: undefined as string[] | undefined, wallets: [] as (string | undefined)[], edit: undefined as (() => Promise<void>) | undefined }));

vi.mock("@dappdrill/engine/fake", () => ({
  loadEngine: async () => ({
    // Every line that isn't code is written as code, except in a test named "Borrow", which can't be repaired.
    repairSuite: async ({ suite, testIds }: { suite: Suite; testIds?: string[] }, _sink: unknown, progress: { onStart?: (id: string) => void; onTest?: (done: { testId: string; test?: Test; why?: string }) => Promise<void> | void }) => {
      asked.testIds = testIds;
      asked.wallets = suite.tests.map((t) => t.wallet);
      await asked.edit?.();
      const tests = [];
      for (const t of suite.tests.filter((t) => (testIds ? testIds.includes(t.id) : t.steps.some((line) => line.by === "llm")))) {
        progress.onStart?.(t.id);
        const done = t.name === "Borrow" ? { testId: t.id, why: "The borrow button never appeared." } : { testId: t.id, test: { ...t, steps: t.steps.map((line) => (line.type === "action" ? { type: "action" as const, by: "code" as const, do: line.do, run: [click(line.do)] } : line)) } as Test };
        await progress.onTest?.(done);
        tests.push(done);
      }
      // The setup of a test's wallet is recorded under that wallet, the default's at the top.
      const record = (part: Suite["setup"]) => part && { ...part, steps: part.steps.map((line) => ({ type: "action" as const, by: "code" as const, do: line.do, run: [click("Connect")] })) };
      const others = [...new Set(suite.tests.flatMap((t) => (t.wallet && t.wallet !== "builtin" ? [t.wallet] : [])))];
      const wallets = others.length ? Object.fromEntries(others.map((w) => [w, { setup: record(suite.wallets?.[w]?.setup ?? suite.setup) }])) : undefined;
      const setup = suite.tests.some((t) => !t.wallet || t.wallet === "builtin") ? record(suite.setup) : undefined;
      return { setup, wallets, tests, costUsd: 0.2, durationMs: 10 };
    },
  }),
}));

const test = (id: string, name: string, by: "code" | "llm" = "llm") => ({ id, name, goal: `${name}.`, steps: [by === "llm" ? { type: "action", by, do: `Click ${name}` } : { type: "action", by, do: `Click ${name}`, run: [click(name)] }] });

async function saved(tests: object[], more: object = {}): Promise<string> {
  const path = join(await mkdtemp(join(tmpdir(), "dappdrill-")), "tests.json");
  await writeFile(path, JSON.stringify({ url: "https://app.example", setup: { startPath: "/", steps: [{ type: "action", by: "llm", do: "Connect the wallet" }] }, tests, ...more }));
  return path;
}

const repair = async (path: string, more: object = {}) => {
  const out = await mkdtemp(join(tmpdir(), "dappdrill-"));
  const code = await repairCommand(path, { out, chain: [], fund: [], initScript: [], header: [], storage: [], respond: [], ...more });
  return { code, file: TestsFile.parse(JSON.parse(await readFile(path, "utf8"))) };
};

beforeEach(() => {
  asked.testIds = undefined;
  asked.edit = undefined;
  vi.stubEnv("DAPPDRILL_KEY", "");
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("repairCommand", () => {
  it("writes the repaired setup and tests into the file, and leaves the rest as it was", async () => {
    const path = await saved([test("test_1", "Deposit", "code"), test("test_2", "Withdraw")]);
    const { code, file } = await repair(path);
    expect(code).toBe(0);
    expect(asked.testIds).toBeUndefined();
    expect(file.setup?.steps[0]).toMatchObject({ by: "code", run: [click("Connect")] });
    expect(file.tests.map((t) => t.steps[0]?.by)).toEqual(["code", "code"]);
    expect(file.tests[1]?.steps[0]).toMatchObject({ do: "Click Withdraw", run: [click("Click Withdraw")] });
    expect(file.tests[0]).toMatchObject(test("test_1", "Deposit", "code"));
  });

  it("repairs only the tests --only names", async () => {
    const path = await saved([test("test_1", "Deposit"), test("test_2", "Withdraw")]);
    const { file } = await repair(path, { only: "with" });
    expect(asked.testIds).toEqual(["test_2"]);
    expect(file.tests.map((t) => t.steps[0]?.by)).toEqual(["llm", "code"]);
    await expect(repair(path, { only: "swap" })).rejects.toThrow(UsageError);
  });

  it("exits 2 when a test couldn't be repaired, keeping the ones that were", async () => {
    const path = await saved([test("test_1", "Borrow"), test("test_2", "Withdraw")]);
    const { code, file } = await repair(path);
    expect(code).toBe(2);
    expect(file.tests.map((t) => t.steps[0]?.by)).toEqual(["llm", "code"]);
  });

  it("keeps an edit made to the file while its test was being repaired", async () => {
    const path = await saved([test("test_1", "Deposit"), test("test_2", "Withdraw")]);
    asked.edit = async () => {
      const now = JSON.parse(await readFile(path, "utf8"));
      now.tests[0].steps[0].do = "Click Deposit twice";
      await writeFile(path, JSON.stringify(now));
    };
    const { code, file } = await repair(path);
    expect(code).toBe(2);
    expect(file.tests[0]?.steps[0]).toMatchObject({ by: "llm", do: "Click Deposit twice" });
    expect(file.tests[1]?.steps[0]?.by).toBe("code");
  });
});

describe("repairCommand with another wallet", () => {
  const rabbySetup = { startPath: "/", steps: [{ type: "action", by: "llm", do: "Connect the wallet (it is listed as Rabby)" }] };

  it("keeps what was recorded for a wallet under it, and leaves the default's setup alone", async () => {
    const path = await saved([{ ...test("test_1", "Deposit", "code"), wallet: "rabby" }], { wallets: { rabby: { setup: rabbySetup } } });
    const { code, file } = await repair(path);
    expect(code).toBe(0);
    expect(file.setup?.steps[0]).toMatchObject({ by: "llm", do: "Connect the wallet" });
    expect(file.wallets?.rabby?.setup?.steps[0]).toMatchObject({ by: "code", do: "Connect the wallet (it is listed as Rabby)", run: [click("Connect")] });
    expect(file.tests[0]?.wallet).toBe("rabby");
  });

  it("repairs every test as it runs with --wallet, and each test keeps its own wallet", async () => {
    const path = await saved([test("test_1", "Deposit"), { ...test("test_2", "Withdraw"), wallet: "trust" }]);
    const { file } = await repair(path, { wallet: "coinbase" });
    expect(asked.wallets).toEqual(["coinbase", "coinbase"]);
    expect(file.setup?.steps[0]?.by).toBe("llm");
    expect(file.wallets?.coinbase?.setup?.steps[0]?.by).toBe("code");
    expect(file.tests.map((t) => [t.wallet, t.steps[0]?.by])).toEqual([[undefined, "code"], ["trust", "code"]]);
  });
});
