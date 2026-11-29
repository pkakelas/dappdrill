/**
 * Runs an app's tests in this process, the way the worker does: the run, the repair it asks for, and the run
 * after the repair, with everything written to the database. Nothing is sent to the queue, so no other
 * worker on the same database takes part. For trying the worker's own code without starting one.
 *
 *   corepack pnpm --filter @dappdrill/worker here <app id> [--wallet <id>]... [--only <text>] [--test <id>]...
 *
 * With no flag every test of the app runs. --wallet keeps the tests that run with that wallet (builtin is the
 * DappDrill wallet), --only those whose name contains the text, --test those with that id.
 */
import { parseArgs } from "node:util";
import { WALLET_NAME, WalletId } from "@dappdrill/core";
import { appTests, createDb, latestRuns, queueRuns, rowWallet } from "@dappdrill/db";
import { loadEngine } from "@dappdrill/engine/fake";
import type { PgBoss } from "pg-boss";
import { runRepair } from "../src/jobs/repair.js";
import { runTestBatch } from "../src/jobs/tests.js";
import { QUEUES, type RepairJob, type TestsJob } from "../src/queues.js";

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: { wallet: { type: "string", multiple: true }, only: { type: "string" }, test: { type: "string", multiple: true } },
});
const appId = positionals[0];
if (!appId) {
  console.error("Which app? here <app id> [--wallet <id>]... [--only <text>] [--test <id>]...");
  process.exit(2);
}
const wallets = (flags.wallet ?? []).map((w) => WalletId.parse(w));
const only = flags.only?.toLowerCase();

const db = createDb();
const picked = (await appTests(db, appId)).filter(
  (t) => (wallets.length === 0 || wallets.includes(rowWallet(t))) && (!only || t.name.toLowerCase().includes(only)) && (!flags.test?.length || flags.test.includes(t.id)),
);
const batchId = await queueRuns(db, appId, picked.map((t) => t.id), "manual");
if (!batchId) {
  console.error("No test of this app fits.");
  await db.$client.end();
  process.exit(2);
}

const stop = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => stop.abort(new Error("stopped")));

/** What a job sends to the queue is kept here and done next, in the order it was sent and no sooner than it asked. */
const sent: { queue: string; data: unknown; at: number }[] = [{ queue: QUEUES.tests, data: { batchId } satisfies TestsJob, at: 0 }];
const boss = {
  send: async (queue: string, data: unknown, options?: { startAfter?: number }) => void sent.push({ queue, data, at: Date.now() + (options?.startAfter ?? 0) * 1000 }),
} as unknown as PgBoss;

const engine = await loadEngine();
for (let job = sent.shift(); job && !stop.signal.aborted; job = sent.shift()) {
  const wait = job.at - Date.now();
  if (wait > 0) await new Promise((done) => setTimeout(done, wait));
  if (job.queue === QUEUES.tests) await runTestBatch(db, engine, boss, (job.data as TestsJob).batchId, stop.signal);
  else if (job.queue === QUEUES.repair) await runRepair(db, engine, boss, (job.data as RepairJob).repairId, stop.signal);
}

const runs = await latestRuns(db, picked.map((t) => t.id));
console.log("");
for (const t of picked) {
  const run = runs.get(t.id);
  console.log(`${(run?.status ?? "not run").padEnd(10)} ${WALLET_NAME[rowWallet(t)].padEnd(16)} ${t.name}${run?.result?.reason ? `\n${" ".repeat(28)}${run.result.reason}` : ""}`);
}
await db.$client.end();
process.exit(0);
