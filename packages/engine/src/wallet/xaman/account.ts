/**
 * A test account on the XRP Ledger, from the test wallet's EVM key. `00` and a secp256k1 key is an XRPL private
 * key, so the one key is both accounts and there is no second secret to keep (docs/plans/phone-wallets.md).
 */
import { ripemd160, sha256, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const ALPHABET = "rpshnaf39wBUDNEGHJKLM4PQRST7VWXYZ2bcdeCg65jkm8oFqi1tuvAxyz";

function base58(bytes: Uint8Array): string {
  let n = BigInt(`0x${Buffer.from(bytes).toString("hex")}`);
  let out = "";
  while (n > 0n) {
    out = ALPHABET[Number(n % 58n)]! + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = ALPHABET[0]! + out;
  }
  return out;
}

/** The r-address of this key, and the secret Xaman imports it from (66 hex characters). */
export function xrplAccount(key: Hex): { address: string; secret: string } {
  const pub = Buffer.from(privateKeyToAccount(key).publicKey.slice(2), "hex");
  // Compressed: 02 or 03 for an even or odd y, then x.
  const compressed = Buffer.concat([Buffer.from([pub[64]! % 2 === 0 ? 2 : 3]), pub.subarray(1, 33)]);
  const id = Buffer.from(ripemd160(sha256(compressed, "bytes"), "bytes"));
  const payload = Buffer.concat([Buffer.from([0]), id]);
  const check = Buffer.from(sha256(sha256(payload, "bytes"), "bytes")).subarray(0, 4);
  return { address: base58(Buffer.concat([payload, check])), secret: `00${key.slice(2).toUpperCase()}` };
}
