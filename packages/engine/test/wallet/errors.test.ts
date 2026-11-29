import { describe, expect, it } from "vitest";
import { WalletRequest } from "@dappdrill/core";
import { underpriced } from "../../src/wallet/errors.js";

const sent = (error: string | undefined, tx: Record<string, string> = {}, method = "eth_sendTransaction") =>
  WalletRequest.parse({ id: "r1", method, params: [{ to: "0x57f30245", value: "0x71afd498d0000", ...tx }], chainId: 421614, kind: "sign", at: new Date().toISOString(), outcome: "errored", error });

// As Coinbase Wallet passed it on from Arbitrum Sepolia.
const TOO_LOW = "-32603 Internal JSON-RPC error: max fee per gas less than block base fee: address 0xBD70BA2c0C5F8Afe170B01f123E5577350A40b20, maxFeePerGas: 20048000 baseFee: 20056000";

describe("a fee the chain refused", () => {
  it("is told as the wallet's own, with the chain and what it said", () => {
    const why = underpriced(sent(TOO_LOW));
    expect(why).toContain("Arbitrum Sepolia refused the transaction");
    expect(why).toContain("maxFeePerGas: 20048000 baseFee: 20056000");
  });

  it("is known in the other wordings nodes have for it", () => {
    expect(underpriced(sent("-32000 fee cap less than block base fee"))).toBeDefined();
    expect(underpriced(sent("-32000 replacement transaction underpriced"))).toBeDefined();
  });

  it("is not the wallet's when the app named the fee", () => {
    expect(underpriced(sent(TOO_LOW, { maxFeePerGas: "0x1312d00" }))).toBeUndefined();
    expect(underpriced(sent(TOO_LOW, { gasPrice: "0x1312d00" }))).toBeUndefined();
  });

  it("leaves every other failure as it was", () => {
    expect(underpriced(sent("-32603 Internal JSON-RPC error: execution reverted: Vault: paused"))).toBeUndefined();
    expect(underpriced(sent("4001 User rejected the request."))).toBeUndefined();
    expect(underpriced(sent(undefined))).toBeUndefined();
    expect(underpriced(sent(TOO_LOW, {}, "personal_sign"))).toBeUndefined();
  });
});
