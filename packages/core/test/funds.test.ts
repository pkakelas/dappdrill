import { describe, expect, it } from "vitest";
import { fundsFor } from "../src/run.js";

const eth = { chainId: 84532, amount: "0.012" };
const usdc = { chainId: 84532, token: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", amount: "100" };

describe("fundsFor", () => {
  it("is what the app sends when the test says nothing", () => {
    expect(fundsFor([eth], undefined)).toEqual([eth]);
  });

  it("is nothing for a test that lists nothing", () => {
    expect(fundsFor([eth], [])).toEqual([]);
  });

  it("adds the test's own on top", () => {
    const arb = { chainId: 421614, amount: "0.004" };
    expect(fundsFor([eth], [usdc, arb])).toEqual([eth, usdc, arb]);
  });

  it("sends the test's amount for a token both name, whatever the case of its address", () => {
    expect(
      fundsFor(
        [eth, usdc],
        [
          { ...usdc, token: usdc.token.toLowerCase(), amount: "5" },
          { chainId: 84532, amount: "0.02" },
        ],
      ),
    ).toEqual([
      { ...usdc, token: usdc.token.toLowerCase(), amount: "5" },
      { chainId: 84532, amount: "0.02" },
    ]);
  });

  it("leaves out what the test sets to 0", () => {
    expect(fundsFor([eth, usdc], [{ chainId: 84532, amount: "0" }])).toEqual([usdc]);
  });
});
