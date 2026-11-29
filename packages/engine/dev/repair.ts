/**
 * Writes a suite file's tests as code again: the setup and the reset first, then every test with a line
 * that isn't code yet, or the tests --only names (for one whose recording stopped fitting the page).
 *
 *   pnpm repair <url> <suite.json> [--only text] [--account new|kept] [--key hex] [--fund chainId[:token]:amount]… [--chain id[=rpc]]… [--target file] [--keep-wallet] [--headed] [--dry]
 *
 * A repaired test is one that went the same way twice with no model. It is written back into the suite
 * file, unless --dry. The account flags and --target are told in dev/target.ts.
 *
 * Tests of several wallets are repaired a wallet at a time, each with its own setup and reset, and what was
 * recorded with a wallet is written under it (the suite's `wallets`). With --only, only the setups of the
 * wallets its tests run with are done.
 *
 * Everything else goes under .drill/repaired/<host>/<time>/: repaired.json and the runs' artifacts.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { WALLET_NAME, withStart, type Part, type WalletId } from "@dappdrill/core";
import { repairSuite } from "../src/api.js";
import { fromCwd, loadTarget, outDir, printWritten, readSuite, secs, TARGET_FLAGS, TARGET_USAGE, withWallet } from "./target.js";

const { positionals, values: flags } = parseArgs({
  allowPositionals: true,
  options: { ...TARGET_FLAGS, only: { type: "string" }, headed: { type: "boolean" }, dry: { type: "boolean" } },
});
const [url, suiteFile] = positionals;
if (!url || !suiteFile) {
  console.error(`usage: pnpm repair <url> <suite.json> [--only text] ${TARGET_USAGE} [--headed] [--dry]`);
  process.exit(2);
}

const suitePath = fromCwd(suiteFile);
const suite = withWallet(await readSuite(suitePath), flags);
const only = flags.only?.toLowerCase();
const picked = only ? suite.tests.filter((t) => t.name.toLowerCase().includes(only)) : undefined;
if (picked && !picked.length) throw new Error(`No test named like “${flags.only}”.`);
const target = await loadTarget(url, flags);
const out = outDir("repaired", url);
await mkdir(out, { recursive: true });

const name = (id: string) => suite.tests.find((t) => t.id === id)?.name ?? id;

const t0 = Date.now();
const done = await repairSuite({ target, suite: picked ? { ...suite, tests: picked } : suite, artifactsDir: out, headless: !flags.headed, testIds: picked?.map((t) => t.id) }, undefined, {
  say: (text) => console.log(`[${secs(Date.now() - t0).trim()}] ${text}`),
});
await writeFile(path.join(out, "repaired.json"), JSON.stringify(done, null, 2));

const parts: [string, Part | undefined][] = [
  ["Setup", done.setup],
  ["Reset", done.reset],
  ...Object.entries(done.wallets ?? {}).flatMap(([wallet, start]): [string, Part | undefined][] => [
    [`Setup with ${WALLET_NAME[wallet as WalletId]}`, start.setup],
    [`Reset with ${WALLET_NAME[wallet as WalletId]}`, start.reset],
  ]),
];
for (const [what, part] of parts) {
  if (!part) continue;
  console.log(`\n${what}, written as code`);
  part.steps.forEach((line, i) => printWritten(i + 1, line));
}
for (const { testId, test, why } of done.tests) {
  console.log(`\n${name(testId)}: ${test ? "repaired" : `not repaired. ${why}`}`);
  test?.steps.forEach((line, i) => printWritten(i + 1, line));
  test?.cleanup.forEach((line, i) => printWritten(`c${i + 1}`, line));
}

const repaired = done.tests.filter((t) => t.test);
const starts = parts.filter(([, part]) => part).map(([what]) => what.toLowerCase());
console.log(`\n${repaired.length} of ${done.tests.length} repaired${starts.map((what) => `, and the ${what}`).join("")}.  ${secs(done.durationMs).trim()}, $${done.costUsd.toFixed(2)}`);

if (!flags.dry && (repaired.length || starts.length)) {
  // Onto the file as it is now: a look or a make beside this one may have written to it meanwhile.
  const now = await readSuite(suitePath);
  const withWallets = Object.entries(done.wallets ?? {}).reduce((s, [wallet, start]) => withStart(s, wallet as WalletId, start), now);
  const next = {
    ...withWallets,
    setup: done.setup ?? now.setup,
    reset: done.reset ?? now.reset,
    // A test keeps its own wallet: --wallet was for this repair only.
    tests: now.tests.map((t) => {
      const test = repaired.find((r) => r.testId === t.id)?.test;
      return test ? { ...test, wallet: t.wallet } : t;
    }),
  };
  await writeFile(suitePath, `${JSON.stringify(next, null, 2)}\n`);
  console.log(`Written to ${suiteFile}.`);
}
console.log(out);
process.exit(0);
