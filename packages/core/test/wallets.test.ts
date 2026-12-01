import { describe, expect, it } from "vitest";
import { brandOf } from "../src/index.js";

describe("brandOf", () => {
  it("is the first browser wallet the app's users connect with", () => {
    expect(brandOf(["xaman", "rabby", "metamask"])).toBe("rabby");
  });
  it("is MetaMask when they connect with phone wallets alone", () => {
    expect(brandOf(["xaman"])).toBe("metamask");
    expect(brandOf([])).toBe("metamask");
  });
});
