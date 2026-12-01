/**
 * Against a real Postgres with the migrations applied, inside a transaction that is rolled back: nothing is
 * left in the database. Runs only when DAPPDRILL_TEST_DATABASE_URL names one, so `pnpm test` never touches
 * the database of .env by itself.
 */
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { newId, type Action, type SuiteSettings } from "@dappdrill/core";
import { createDb } from "../src/client.js";
import { apps, organization, tests } from "../src/schema/index.js";
import { addCopies, addTest, appTests, nameTests, setTestWith, takeOriginalSteps, withCopies, type Conn } from "../src/tests.js";

const url = process.env.DAPPDRILL_TEST_DATABASE_URL;
const db = url ? createDb(url) : undefined;
afterAll(() => db?.$client.end());

class RolledBack extends Error {}

const connect: Action = { type: "action", by: "code", do: "Connect the wallet (it is listed as MetaMask)", run: [{ kind: "click", target: { role: "button", name: "MetaMask" } }] };
const line = (text: string): Action => ({ type: "action", by: "code", do: text, run: [{ kind: "click", target: { role: "button", name: text } }] });

/** An app of its own, with two tests, in a transaction that is rolled back once `fn` is done. */
async function withApp(fn: (tx: Conn, app: { id: string; deposit: string; withdraw: string }) => Promise<void>, suite: Partial<SuiteSettings> = {}) {
  const run = db!.transaction(async (tx) => {
    const [org] = await tx.select({ id: organization.id }).from(organization).limit(1);
    if (!org) throw new Error("The test database has no organization to put an app in.");
    const id = newId("app");
    await tx
      .insert(apps)
      .values({
        id,
        organizationId: org.id,
        name: "Copies",
        url: "https://copies.example",
        host: "copies.example",
        settings: { wallets: ["metamask"], chains: [] },
        suite: { notes: [], signing: "allowed", setup: { startPath: "/", steps: [connect] }, ...suite },
      });
    const deposit = await addTest(tx, id, { id: "", name: "Deposit", goal: "A user deposits.", group: "Vault", startPath: "/vault", values: {}, steps: [line("Deposit")], cleanup: [] });
    const withdraw = await addTest(tx, id, { id: "", name: "Withdraw", goal: "A user withdraws.", startPath: "/vault", values: {}, steps: [line("Withdraw")], cleanup: [] });
    await fn(tx, { id, deposit, withdraw });
    throw new RolledBack();
  });
  await expect(run).rejects.toBeInstanceOf(RolledBack);
}

const suiteOfApp = async (tx: Conn, appId: string) => (await tx.select({ suite: apps.suite }).from(apps).where(eq(apps.id, appId)))[0]!.suite;

describe.skipIf(!db)("addCopies", () => {
  it("copies each test for the wallet beside it, and gives the app a setup for the wallet to record", async () => {
    await withApp(async (tx, app) => {
      const made = await addCopies(tx, app.id, [app.deposit, app.withdraw], "rabby");
      expect(made).toHaveLength(2);
      const rows = await appTests(tx, app.id);
      expect(rows.map((t) => [t.name, t.wallet, t.variantOf])).toEqual([
        ["Deposit", null, null],
        ["Deposit", "rabby", app.deposit],
        ["Withdraw", null, null],
        ["Withdraw", "rabby", app.withdraw],
      ]);
      const copy = rows[1]!;
      expect(copy).toMatchObject({ group: "Vault", startPath: "/vault", steps: [line("Deposit")], goal: "A user deposits." });
      const suite = await suiteOfApp(tx, app.id);
      expect(suite.setup?.steps).toEqual([connect]);
      expect(suite.wallets?.rabby?.setup).toEqual({ startPath: "/", steps: [{ type: "action", by: "llm", do: "Connect the wallet (it is listed as Rabby)" }] });
    });
  });

  it("leaves a line that names the default wallet's brand for a repair to write for the copy's wallet", async () => {
    await withApp(async (tx, app) => {
      await tx
        .update(tests)
        .set({ steps: [line("Disconnect MetaMask"), line("Deposit")] })
        .where(eq(tests.id, app.deposit));
      const [rabby] = await addCopies(tx, app.id, [app.deposit], "rabby");
      expect(rabby!.steps).toEqual([{ type: "action", by: "llm", do: "Disconnect Rabby" }, line("Deposit")]);
      // The real MetaMask is listed under the name the default wallet has here.
      const [metamask] = await addCopies(tx, app.id, [app.deposit], "metamask");
      expect(metamask!.steps).toEqual([line("Disconnect MetaMask"), line("Deposit")]);
      await tx
        .update(tests)
        .set({ steps: [line("Pick MetaMask")] })
        .where(eq(tests.id, app.deposit));
      expect(await takeOriginalSteps(tx, rabby!.id)).toBe(true);
      expect((await tx.select().from(tests).where(eq(tests.id, rabby!.id)))[0]!.steps).toEqual([{ type: "action", by: "llm", do: "Pick Rabby" }]);
    });
  });

  it("makes each copy once, and a copy asked of a copy is one more of the original's", async () => {
    await withApp(async (tx, app) => {
      const [copy] = await addCopies(tx, app.id, [app.deposit], "rabby");
      expect(await addCopies(tx, app.id, [app.deposit, copy!.id], "rabby")).toEqual([]);
      const more = await addCopies(tx, app.id, [copy!.id, app.deposit], "coinbase");
      expect(more.map((t) => [t.wallet, t.variantOf])).toEqual([["coinbase", app.deposit]]);
      // The suite's own setup for a wallet is kept, never written again.
      expect((await suiteOfApp(tx, app.id)).wallets?.rabby?.setup?.steps[0]?.do).toContain("Rabby");
    });
  });

  it("leaves the setup alone for the wallet the app lists the default as, and for one that has its own", async () => {
    const own = { setup: { startPath: "/", steps: [line("Pick Rabby")] } };
    await withApp(
      async (tx, app) => {
        expect(await addCopies(tx, app.id, [app.deposit], "metamask")).toHaveLength(1);
        expect(await addCopies(tx, app.id, [app.deposit], "rabby")).toHaveLength(1);
        expect((await suiteOfApp(tx, app.id)).wallets).toEqual({ rabby: own });
      },
      { wallets: { rabby: own } },
    );
  });

  it("refuses a wallet there is none of", async () => {
    await withApp(async (tx, app) => {
      await expect(addCopies(tx, app.id, [app.deposit], "phantom" as never)).rejects.toThrow();
    });
  });
});

describe.skipIf(!db)("a test and its copies", () => {
  it("share a name and a group, whichever of them is renamed or moved", async () => {
    await withApp(async (tx, app) => {
      const [copy] = await addCopies(tx, app.id, [app.deposit], "trust");
      expect((await withCopies(tx, app.id, [copy!.id])).sort()).toEqual([app.deposit, copy!.id].sort());
      await nameTests(tx, app.id, [copy!.id], { name: "Deposit USDC" });
      await nameTests(tx, app.id, [app.deposit], { group: "Money" });
      const rows = await appTests(tx, app.id);
      expect(rows.filter((t) => t.name === "Deposit USDC").map((t) => t.group)).toEqual(["Money", "Money"]);
      expect(rows.find((t) => t.id === app.withdraw)).toMatchObject({ name: "Withdraw", group: null });
    });
  });

  it("takes the original's lines again until the original is deleted; the copy outlives it", async () => {
    await withApp(async (tx, app) => {
      const [copy] = await addCopies(tx, app.id, [app.deposit], "rabby");
      await tx
        .update(tests)
        .set({ steps: [line("Deposit 100")], values: { n: { from: 1, to: 9, decimals: 0 } } })
        .where(eq(tests.id, app.deposit));
      expect(await takeOriginalSteps(tx, copy!.id)).toBe(true);
      expect((await tx.select().from(tests).where(eq(tests.id, copy!.id)))[0]).toMatchObject({ steps: [line("Deposit 100")], values: { n: { from: 1, to: 9, decimals: 0 } } });
      await tx.delete(tests).where(eq(tests.id, app.deposit));
      const [left] = await tx.select().from(tests).where(eq(tests.id, copy!.id));
      expect(left).toMatchObject({ wallet: "rabby", variantOf: null });
      expect(await takeOriginalSteps(tx, copy!.id)).toBe(false);
    });
  });
});

describe.skipIf(!db)("setTestWith", () => {
  const settingsOf = async (tx: Conn, appId: string) => (await tx.select({ settings: apps.settings }).from(apps).where(eq(apps.id, appId)))[0]!.settings;
  const connectTest = (tx: Conn, appId: string) => addTest(tx, appId, { id: "", name: "Connect the wallet", goal: "A user connects.", startPath: "/", values: {}, steps: [connect], cleanup: [] });

  it("copies for a wallet ticked the tests that have to do with the wallet, once", async () => {
    await withApp(async (tx, app) => {
      const connected = await connectTest(tx, app.id);
      const { made, deleted } = await setTestWith(tx, app.id, ["rabby"]);
      expect(made.map((t) => [t.variantOf, t.wallet])).toEqual([[connected, "rabby"]]);
      expect(deleted).toBe(0);
      expect((await settingsOf(tx, app.id)).testWith).toEqual(["rabby"]);
      expect(await setTestWith(tx, app.id, ["rabby"])).toEqual({ made: [], deleted: 0, looks: [] });
    });
  });

  it("deletes every test of a wallet unticked, one whose original is gone too, and leaves wallets copied one by one", async () => {
    await withApp(async (tx, app) => {
      await connectTest(tx, app.id);
      await setTestWith(tx, app.id, ["rabby"]);
      await addCopies(tx, app.id, [app.withdraw], "rabby");
      await tx.delete(tests).where(eq(tests.id, app.withdraw));
      await addCopies(tx, app.id, [app.deposit], "trust");
      expect(await setTestWith(tx, app.id, [])).toMatchObject({ made: [], deleted: 2 });
      expect((await appTests(tx, app.id)).map((t) => t.wallet ?? "builtin").sort()).toEqual(["builtin", "builtin", "trust"]);
      expect((await settingsOf(tx, app.id)).testWith).toBeUndefined();
    });
  });

  it("is what a make's copy goes by when it asks for the wallets ticked now", async () => {
    await withApp(async (tx, app) => {
      expect(await addCopies(tx, app.id, [app.deposit], "rabby", { ifTestedWith: true })).toEqual([]);
      await setTestWith(tx, app.id, ["rabby"]);
      expect(await addCopies(tx, app.id, [app.deposit], "rabby", { ifTestedWith: true })).toHaveLength(1);
    });
  });
});
