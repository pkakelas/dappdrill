/**
 * Runs a suite file against an app and prints what every line did and how long it took.
 *
 *   pnpm suite <url> <suite.json> [--runs n] [--only text] [--at-once n] [--account new|kept] [--key hex] [--fund chainId[:token]:amount]… [--chain id[=rpc]]… [--target file] [--keep-wallet] [--headed]
 *
 * The account flags and --target are told in dev/target.ts. Tests of several wallets run a wallet at a time,
 * each after its own setup; --wallet runs them all with one.
 *
 * Results and artifacts go under .drill/suites/<host>/<time>/, one result-<n>.json per run.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { DEFAULT_WALLET, OUTCOME_LABEL, sentence, startOf, Suite, WALLET_NAME, walletOf, type Action, type Check, type DrillEvent, type LineResult, type SuiteResult } from "@dappdrill/core";
import { runSuite } from "../src/api.js";
import { fromCwd, loadTarget, outDir, secs, TARGET_FLAGS, TARGET_USAGE, withWallet } from "./target.js";

const { positionals, values: flags } = parseArgs({
  allowPositionals: true,
  options: { ...TARGET_FLAGS, runs: { type: "string" }, only: { type: "string" }, "at-once": { type: "string" }, headed: { type: "boolean" } },
});
const [url, suiteFile] = positionals;
if (!url || !suiteFile) {
  console.error(`usage: pnpm suite <url> <suite.json> [--runs n] [--only text] [--at-once n] ${TARGET_USAGE} [--headed]`);
  process.exit(2);
}

const whole = withWallet(Suite.parse(JSON.parse(await readFile(fromCwd(suiteFile), "utf8"))), flags);
const only = flags.only?.toLowerCase();
const suite: Suite = { ...whole, tests: whole.tests.filter((t) => !only || t.name.toLowerCase().includes(only)) };
if (!suite.tests.length) throw new Error(only ? `No test named like “${flags.only}”.` : "The suite has no tests yet.");

const target = await loadTarget(url, flags);
const out = outDir("suites", url);
await mkdir(out, { recursive: true });

/** A line's sentence, with the run's own values written in. */
const text = (line: Action | Check, values: Record<string, string> = {}) =>
  sentence(line).replace(/\{\{(\w+)\}\}/g, (whole, name: string) => values[name] ?? whole);

function printLine(n: number | string, line: Action | Check, r: LineResult, values?: Record<string, string>): void {
  console.log(`  ${String(n).padStart(2)}  ${line.type.padEnd(6)} ${r.by.padEnd(4)} ${r.status.padEnd(7)} ${secs(r.durationMs)}  ${text(line, values)}`);
  if (r.note) console.log(`        ${r.note}`);
}

const runs: SuiteResult[] = [];
for (let n = 1; n <= Number(flags.runs ?? 1); n++) {
  console.log(`\nRun ${n}`);
  // The setup lines told are those of the wallet whose tests come next.
  let setup = suite.setup;
  // What went back to the funding key, and what couldn't. What a server had us wait for.
  const sink = (e: DrillEvent) => {
    if (e.type === "log" && (e.level !== "info" || e.message.startsWith("Sent back") || e.message.includes("asked too often"))) console.log(`  ${e.message}`);
  };
  const result = await runSuite({ target, suite, artifactsDir: path.join(out, `run-${n}`), headless: !flags.headed, atOnce: flags["at-once"] ? Number(flags["at-once"]) : undefined }, sink, {
    onWallet: (wallet) => {
      setup = startOf(suite, wallet).setup;
      if (setup) console.log(wallet === DEFAULT_WALLET ? "Setup" : `\nSetup with ${WALLET_NAME[wallet]}`);
    },
    onLine: (testId, i, r) => {
      // A test's lines print with its outcome, so a rerun doesn't print twice.
      if (!testId && setup) printLine(i + 1, setup.steps[i]!, r);
    },
    onTest: (r) => {
      const test = suite.tests.find((t) => t.id === r.testId)!;
      const inLines = r.steps.reduce((sum, s) => sum + s.durationMs, 0);
      const wallet = r.wallet && r.wallet.id !== DEFAULT_WALLET ? `  (${WALLET_NAME[r.wallet.id]}${r.wallet.version ? ` ${r.wallet.version}` : ""})` : "";
      console.log(`\n${test.name}: ${OUTCOME_LABEL[r.outcome]}  ${secs(r.durationMs).trim()}, of which ${secs(inLines).trim()} in its lines${r.rerun ? "  (run twice)" : ""}${wallet}`);
      if (r.reason) console.log(`  ${r.reason}`);
      if (r.firstReason) console.log(`  The first time: ${r.firstReason}`);
      const reset = startOf(suite, walletOf(test)).reset;
      if (reset) r.reset.forEach((s, i) => printLine(`r${i + 1}`, reset.steps[i]!, s));
      r.steps.forEach((s, i) => printLine(i + 1, test.steps[i]!, s, r.values));
      r.cleanup.forEach((s, i) => printLine(`c${i + 1}`, test.cleanup[i]!, s, r.values));
      for (const review of r.signingReviews) console.log(`  signing review, ${review.verdict}: ${review.title}`);
    },
  });
  runs.push(result);
  await writeFile(path.join(out, `result-${n}.json`), JSON.stringify(result, null, 2));
  console.log(`\nRun ${n}: ${secs(result.durationMs).trim()}, ${result.tests.map((t) => OUTCOME_LABEL[t.outcome]).join(", ")}`);
}

if (runs.length > 1) {
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
  console.log(`\nOver ${runs.length} runs: median time of each line, and how often it passed`);
  for (const [t, test] of suite.tests.entries()) {
    const results = runs.map((r) => r.tests[t]!);
    console.log(`\n${test.name}: ${results.filter((r) => r.outcome === "passed").length}/${runs.length} passed, median ${secs(median(results.map((r) => r.durationMs))).trim()}`);
    for (const [i, line] of test.steps.entries()) {
      const each = results.flatMap((r) => (r.steps[i] && r.steps[i]!.status !== "skipped" ? [r.steps[i]!] : []));
      if (!each.length) continue;
      const times = each.map((r) => r.durationMs);
      console.log(`  ${String(i + 1).padStart(2)}  ${line.type.padEnd(6)} ${line.by.padEnd(4)} ${secs(median(times))} (${secs(Math.min(...times)).trim()}–${secs(Math.max(...times)).trim()})  ${each.filter((r) => r.status === "pass").length}/${each.length}  ${text(line)}`);
    }
  }
}
console.log(`\n${out}`);
process.exit(0);
