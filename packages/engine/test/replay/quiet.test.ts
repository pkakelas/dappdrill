import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { busyButton, waitQuiet } from "../../src/replay/quiet.js";
import { createStubSession, type StubSession } from "../agent/fixture/session.js";

vi.setConfig({ testTimeout: 30_000 });

let s: StubSession;

beforeAll(async () => {
  s = await createStubSession();
}, 60_000);

afterAll(async () => {
  await s?.close();
});

const button = (label: string, attrs = "disabled") => `<button ${attrs}>${label}</button>`;

describe("busyButton", () => {
  it.each(["Confirm", "Confirm address", "Confirm swap", "Bridge"])("a greyed-out “%s” is waiting for the user, not working", async (label) => {
    await s.page.setContent(button(label));
    expect(await busyButton(s.page)).toBeUndefined();
  });

  it.each(["Confirming", "Confirm in your wallet", "Confirm transaction in MetaMask", "Waiting for confirmation", "Placing…", "Pending"])("a greyed-out “%s” is still working", async (label) => {
    await s.page.setContent(button(label));
    expect(await busyButton(s.page)).toBe(label);
  });

  it("a button that can be pressed is never busy", async () => {
    await s.page.setContent(button("Confirming", ""));
    expect(await busyButton(s.page)).toBeUndefined();
  });
});

describe("waitQuiet", () => {
  it("goes straight on past a greyed-out “Confirm”", async () => {
    await s.page.setContent(button("Confirm"));
    const t0 = Date.now();
    expect(await waitQuiet(s.page, 5_000)).toBeUndefined();
    expect(Date.now() - t0).toBeLessThan(1_000);
  });

  it("waits until “Confirming…” is over", async () => {
    await s.page.setContent(button("Confirming…"));
    await s.page.evaluate(() => void setTimeout(() => (document.querySelector("button")!.textContent = "Confirm"), 600));
    const t0 = Date.now();
    expect(await waitQuiet(s.page, 5_000)).toBe("Confirming…");
    expect(Date.now() - t0).toBeGreaterThanOrEqual(500);
    expect(Date.now() - t0).toBeLessThan(3_000);
  });
});
