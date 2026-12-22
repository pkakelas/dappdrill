import { expect, it } from "vitest";
import { chainsOf } from "../src/index.js";

const base = { id: 84532, rpcUrl: "https://found.example/base", fromApp: true };
const read = { id: 421614, rpcUrl: "https://found.example/arbitrum" };

it("runs on the chains an app was seen to use when the owner gave none", () => {
  expect(chainsOf({ settings: { chains: [] }, chains: [base, read] })).toEqual([base, read]);
});

it("reaches a chain through the owner's RPC and keeps the others that were found", () => {
  const own = { id: 84532, rpcUrl: "https://own.example/base" };
  expect(chainsOf({ settings: { chains: [own] }, chains: [read, base] })).toEqual([own, read]);
});
