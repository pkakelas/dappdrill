import { describe, expect, it } from "vitest";
import { couldntOpen, whyStopped } from "../src/format.js";

describe("whyStopped", () => {
  it("says what kept the app from opening, without the browser's words", () => {
    expect(whyStopped("page.goto: net::ERR_TUNNEL_CONNECTION_FAILED at https://app.example.com/swap\nCall log:\n  - navigating")).toBe("We couldn't open app.example.com: nothing answered there.");
    expect(whyStopped("page.goto: net::ERR_EMPTY_RESPONSE at http://localhost:5173/")).toBe("We couldn't open localhost:5173: nothing answered there.");
    expect(whyStopped("page.goto: Timeout 30000ms exceeded.")).toBe("We couldn't open the app: it took too long to answer.");
  });

  it("passes on why we wouldn't open it, and owns up to the rest", () => {
    const refused = "10.0.0.5 is an address inside a private network. DappDrill only opens addresses that anyone on the internet can reach.";
    expect(whyStopped(refused)).toBe(refused);
    expect(whyStopped("page.goto: Target page has been closed\nCall log:")).toBe("It broke on our side: page.goto: Target page has been closed");
    expect(couldntOpen("boom")).toBeUndefined();
  });
});
