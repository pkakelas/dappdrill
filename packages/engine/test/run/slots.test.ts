import { describe, expect, it } from "vitest";
import { Slots } from "../../src/run/slots.js";

/** A wait that ends when it is told to. */
function gate() {
  let open!: () => void;
  const wait = new Promise<void>((done) => (open = done));
  return { open, wait: () => wait };
}
const soon = () => new Promise((done) => setTimeout(done, 5));

describe("places for tests that go at the same time", () => {
  it("lets so many in, and the next one when one is done", async () => {
    const slots = new Slots(2, 4);
    await slots.take();
    await slots.take();
    let third = false;
    void slots.take().then(() => (third = true));
    await soon();
    expect(third).toBe(false);
    slots.leave();
    await soon();
    expect(third).toBe(true);
  });

  it("lets another in while one waits, up to so many open", async () => {
    const slots = new Slots(1, 2);
    const bridge = gate();
    await slots.take();
    const resting = slots.rest(bridge.wait);
    await slots.take();
    const other = gate();
    const alsoResting = slots.rest(other.wait);
    // Nobody is at work, but two browsers are open.
    let third = false;
    void slots.take().then(() => (third = true));
    await soon();
    expect(third).toBe(false);
    // The one that waited goes on at once and is done.
    bridge.open();
    await resting;
    slots.leave();
    await soon();
    expect(third).toBe(true);
    other.open();
    await alsoResting;
  });

  it("counts a wait that broke as over", async () => {
    const slots = new Slots(1, 2);
    await slots.take();
    await expect(slots.rest(() => Promise.reject(new Error("closed")))).rejects.toThrow("closed");
    let next = false;
    void slots.take().then(() => (next = true));
    await soon();
    expect(next).toBe(false);
    slots.leave();
    await soon();
    expect(next).toBe(true);
  });
});
