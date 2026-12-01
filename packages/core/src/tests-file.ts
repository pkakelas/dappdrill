import { z } from "zod";
import { ChainConfig } from "./chains.js";
import { DrillTarget } from "./run.js";
import { Suite } from "./suite.js";

/**
 * The tests file the CLI's `make` writes, `run` reads and `repair` writes again: commit it, run it in CI. It is
 * the app's suite (the setup, the notes, what may be signed, the tests) with where the app is and what
 * a run starts from. A test runs with the DappDrill wallet unless it says another ("wallet": "rabby"), and
 * `wallets` holds the setup and the reset of a wallet that gets into the app its own way. A Playwright export
 * keeps the same file with no tests beside its specs.
 */
export const TestsFile = Suite.extend({
  url: z.string().url(),
  /** The chains the app used when its tests were made. `run` uses these unless --chain says otherwise. */
  chains: z.array(ChainConfig).default([]),
  /** The account the tests were made on, and what each new account is sent. `run` and `repair` use these unless --account or --fund says otherwise. */
  account: DrillTarget.shape.account,
  fund: DrillTarget.shape.fund,
});
export type TestsFile = z.infer<typeof TestsFile>;
