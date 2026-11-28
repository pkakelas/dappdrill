/**
 * Lays the wallet traces of two suite runs next to each other, test by test: what the app asked the wallet,
 * what it was answered, and the events it got. Made for checking our injected wallet against the real
 * MetaMask extension on the same tests.
 *
 *   DAPPDRILL_WALLET_TRACE=1 pnpm suite <url> <suite.json> …                                       (ours)
 *   DAPPDRILL_WALLET_TRACE=1 DAPPDRILL_WALLET=metamask-extension pnpm suite <url> <suite.json> …   (MetaMask)
 *   pnpm wallet-trace <the first run's folder> <the second's>
 *
 * What differs from run to run on its own is written the same in both: the account, hashes, signatures,
 * a deadline. A request asked again with the same answer (an app polls eth_accounts) counts once.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { SuiteResult } from "@dappdrill/core";
import type { WalletTrace } from "../src/wallet/trace.js";
import { fromCwd } from "./target.js";

const [a, b] = process.argv.slice(2);
if (!a || !b) {
  console.error("usage: pnpm wallet-trace <suite run folder> <suite run folder>");
  process.exit(2);
}

/** The session a line or a test ran in is in the name of what it left: screenshots/<session>-….png, videos/<session>.webm. */
const sessionOf = (file?: string) => file && /(run_[a-z0-9]+)/.exec(path.basename(file))?.[1];

async function load(dir: string): Promise<Map<string, WalletTrace>> {
  const root = fromCwd(dir);
  const result = JSON.parse(await readFile(path.join(root, "result-1.json"), "utf8")) as SuiteResult;
  const traces = new Map<string, WalletTrace>();
  const add = async (name: string, session?: string) => {
    if (!session) return;
    const trace = await readFile(path.join(root, "run-1", "wallet-trace", `${session}.json`), "utf8").then((s) => JSON.parse(s) as WalletTrace, () => undefined);
    if (trace) traces.set(name, trace);
  };
  await add("setup", sessionOf(result.setup?.find((s) => s.screenshot)?.screenshot));
  for (const test of result.tests) await add(test.testId, sessionOf(test.video));
  return traces;
}

/** Lines are compared whole and printed short. */
const cut = (s: string, max = 260) => (s.length > max ? `${s.slice(0, max)}…` : s);

/** A trace as lines that read the same in two runs unless the wallet answered differently. */
function lines(trace: WalletTrace): string[] {
  const account = trace.requests.flatMap((r) => (/^eth_(requestAccounts|accounts)$/.test(r.method) && Array.isArray(r.result) && typeof r.result[0] === "string" ? [r.result[0] as string] : []))[0];
  const plain = (v: unknown) =>
    ((s: string) => (account ? s.replaceAll(new RegExp(account.slice(2), "gi"), "<account>") : s))(JSON.stringify(v) ?? "")
      .replace(/0x[0-9a-f]{130}\b/gi, "<signature>")
      .replace(/"0x[0-9a-f]{64}"/gi, '"<hash>"')
      // Typed data comes as a string inside the params, so its quotes are escaped.
      .replace(/\\?"(deadline|expiry|nonce|issuedAt|expirationTime)\\?":\s*(\\?")?\w+(\\?")?/g, '"$1":<n>')
      .replace(/Issued At: \S+/g, "Issued At: <time>")
      .replace(/Nonce: \w+/g, "Nonce: <n>");
  const at = [
    ...trace.requests.map((r) => ({ at: r.at, line: `${r.method} ${plain(r.params)} → ${r.outcome === "approved" ? plain(r.result) : r.outcome === "pending" ? "no answer" : r.error}` })),
    ...trace.events.map((e) => ({ at: e.at, line: `  event ${e.event} ${plain(e.data)}` })),
  ].sort((x, y) => x.at.localeCompare(y.at));
  // Asked again, answered the same: once.
  return [...new Set(at.map((x) => x.line))];
}

const [first, second] = await Promise.all([load(a), load(b)]);
let differing = 0;
for (const [name, one] of first) {
  const other = second.get(name);
  if (!other) continue;
  const [mine, theirs] = [lines(one), lines(other)];
  const onlyMine = mine.filter((l) => !theirs.includes(l));
  const onlyTheirs = theirs.filter((l) => !mine.includes(l));
  const sameOrder = mine.filter((l) => theirs.includes(l)).join("\n") === theirs.filter((l) => mine.includes(l)).join("\n");
  console.log(`\n${name}: ${mine.length - onlyMine.length} the same${onlyMine.length + onlyTheirs.length ? "" : ", nothing differs"}${sameOrder ? "" : ", in another order"}`);
  if (process.env.ALL) for (const l of mine.filter((l) => theirs.includes(l))) console.log(`      ${cut(l)}`);
  for (const l of onlyMine) console.log(`  ${one.wallet} only:  ${cut(l)}`);
  for (const l of onlyTheirs) console.log(`  ${other.wallet} only:  ${cut(l)}`);
  if (!sameOrder) {
    console.log(`  ${one.wallet}:`);
    for (const l of mine.filter((l) => theirs.includes(l))) console.log(`      ${cut(l)}`);
    console.log(`  ${other.wallet}:`);
    for (const l of theirs.filter((l) => mine.includes(l))) console.log(`      ${cut(l)}`);
  }
  if (onlyMine.length + onlyTheirs.length || !sameOrder) differing++;
}
console.log(`\n${first.size} traces, ${differing} with a difference.`);
