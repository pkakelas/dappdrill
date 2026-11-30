import { createDb } from "@dappdrill/db";
import { loadEngine } from "@dappdrill/engine/fake";
import type { Job } from "pg-boss";
import { config } from "./config.js";
import { runMake } from "./jobs/make.js";
import { runRepair } from "./jobs/repair.js";
import { scheduleTick } from "./jobs/schedule.js";
import { runTestBatch } from "./jobs/tests.js";
import { errorMessage, logger } from "./log.js";
import { createBoss, QUEUES, type MakeJob, type RepairJob, type ScheduleTickJob, type TestsJob } from "./queues.js";
import { serveArtifacts } from "./serve.js";

const log = logger("worker");
const SHUTDOWN_GRACE_MS = 30_000;

async function main() {
  const db = createDb();
  const engine = await loadEngine();
  const boss = await createBoss();
  // Aborted on shutdown so in-flight jobs stop and record why.
  const shutdown = new AbortController();

  /** Runs each job with a signal that fires on shutdown or when pg-boss gives up on it. */
  const each =
    <T>(handle: (data: T, signal: AbortSignal) => Promise<unknown>) =>
    async (jobs: Job<T>[]) => {
      for (const job of jobs) await handle(job.data, AbortSignal.any([shutdown.signal, job.signal]));
    };

  await boss.work<TestsJob>(QUEUES.tests, { localConcurrency: config.testsConcurrency }, each((d, s) => runTestBatch(db, engine, boss, d.batchId, s)));
  await boss.work<MakeJob>(QUEUES.make, { localConcurrency: config.makeConcurrency }, each((d, s) => runMake(db, engine, boss, d.makeId, s)));
  // A repair holds the app like a make does: as many apps are repaired at once as have tests made.
  await boss.work<RepairJob>(QUEUES.repair, { localConcurrency: config.makeConcurrency }, each((d, s) => runRepair(db, engine, boss, d.repairId, s)));
  await boss.work<ScheduleTickJob>(QUEUES.scheduleTick, each((d) => scheduleTick(db, boss, d?.at)));
  await boss.schedule(QUEUES.scheduleTick, "* * * * *");
  if (config.artifactsPort) serveArtifacts(config.artifactsRoot, config.artifactsPort);

  log.info(
    `ready: ${process.env.DAPPDRILL_FAKE_ENGINE === "1" ? "fake" : "real"} engine, ` +
      `concurrency makes ${config.makeConcurrency} / test batches ${config.testsConcurrency}, ` +
      `artifacts in ${config.artifactsRoot}` +
      (config.artifactsPort ? `, served on port ${config.artifactsPort}` : ""),
  );

  let stopping = false;
  const stop = async (signal: string) => {
    if (stopping) {
      log.warn("second signal; exiting now");
      process.exit(1);
    }
    stopping = true;
    log.info(`${signal}: stopping; in-flight jobs are told to wrap up`);
    shutdown.abort(new Error("worker shutting down"));
    try {
      await boss.stop({ graceful: true, timeout: SHUTDOWN_GRACE_MS });
    } catch (e) {
      log.error(`pg-boss did not stop cleanly: ${errorMessage(e)}`);
    }
    log.info("stopped");
    process.exit(0);
  };
  process.on("SIGINT", () => void stop("SIGINT"));
  process.on("SIGTERM", () => void stop("SIGTERM"));
}

main().catch((e) => {
  log.error("could not start", e);
  process.exit(1);
});
