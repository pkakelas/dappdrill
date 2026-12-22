/**
 * The MCP server (app/api/mcp): what a coding agent can do with DappDrill as the user who connected it. It reads
 * apps, tests and results, runs and stops tests, and has tests made and repaired. It never sees a key, changes a
 * setting or deletes anything. Every tool finds its app through the user's memberships, so an id of somebody else's
 * app reads the same as one that doesn't exist.
 */
import "server-only";
import { DEFAULT_WALLET, fundsFor, fundText, WalletProfileId } from "@dappdrill/core";
import { accountOf, db, makes, testRuns, tests } from "@dappdrill/db";
import { createMcpHandler, McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { hostOf, isHostVerified } from "../domains";
import { env } from "../env";
import { NO_PAYER } from "../funds";
import { Group, readGoal, startMake, startsWith } from "../make";
import { allTestIds, deployOf, startRepair, startRun, stopRuns } from "../runs";
import { appFor } from "../session";
import { appsView, jobGoing, jobView, resultView, runGoing, runView, testsView, testView } from "./views";

const INSTRUCTIONS = `DappDrill tests web3 dApp frontends: each test is a flat list of actions and checks done in a real browser with a test wallet, on the app's real chains. A test ends Passed, Failed or Couldn't verify.

After changing an app's frontend: list_apps to find the app, run_tests (with the URL of your deploy when it isn't the app's own), then get_run with waitSeconds until done is true. For a test that didn't pass, get_result says which line it stopped on, what was found there and what the page read.

- Failed: the app did something the test doesn't expect. Look at your change first, above all where change is "Stopped passing" or "Fails here, passes on your app".
- Couldn't verify with needsRepair: the page changed so that the recorded steps no longer fit (a renamed button, a moved field). If the change was meant, repair_tests writes the test again; if not, it is a regression.
- bugFound on a test: it was kept because it fails on a fault of the app, and passes once that is fixed.

make_test and repair_tests work with models and take minutes: start one, then ask get_job. A run uses no model.

How an app's tests start is under testedAs in list_apps and list_tests: whether each test gets a new account (and what it is paid, on which chains) or all share one kept account, and which wallets the tests run with. A test is made with the DappDrill wallet (builtin); make_test can say which real wallet extensions (metamask, rabby, coinbase, trust) get a copy of it, and what its own new account starts with. Those are choices for one test: nothing here changes an app's settings.`;

const say = (view: unknown): CallToolResult => ({ content: [{ type: "text", text: JSON.stringify(view, null, 2) }] });
const no = (why: string): CallToolResult => ({ content: [{ type: "text", text: why }], isError: true });

const NO_APP = "No app with that id among the apps you can see. list_apps has them.";
const NO_TEST = "No test with that id among the tests you can see. list_tests has an app's tests.";
const NO_RUN = "No run with that id among the runs you can see. run_tests starts one, and list_tests names each test's last.";
const NO_JOB = "No job with that id among those you can see. make_test and repair_tests start one.";

/** The longest one call waits. A client that wants longer asks again. */
const WAIT_MAX = 45;
const Wait = z.number().min(0).optional().describe(`Wait up to this many seconds for it to end before answering. One call waits ${WAIT_MAX} at most: ask again while done is false.`);

async function wait(seconds: number | undefined, going: () => Promise<boolean>): Promise<void> {
  const until = Date.now() + Math.min(seconds ?? 0, WAIT_MAX) * 1000;
  while (Date.now() < until && (await going())) await new Promise((r) => setTimeout(r, 2000));
}

const READS = { readOnlyHint: true, openWorldHint: false };
const WRITES = { readOnlyHint: false, destructiveHint: false, openWorldHint: true };

/** A server for one request, acting as `userId`. */
function serverFor(userId: string): McpServer {
  const server = new McpServer({ name: "dappdrill", title: "DappDrill", version: "1.0.0", websiteUrl: env.appUrl }, { instructions: INSTRUCTIONS });

  const myApp = async (appId: string) => (await appFor(userId, appId))?.app;
  const myTest = async (testId: string) => {
    const [test] = await db().select().from(tests).where(eq(tests.id, testId));
    const app = test && (await myApp(test.appId));
    return app && test ? { app, test } : undefined;
  };
  /** The app a run (a batch) is of, when it is one of the user's. */
  const runApp = async (runId: string) => {
    const [row] = await db().select({ appId: testRuns.appId }).from(testRuns).where(eq(testRuns.batchId, runId)).limit(1);
    return row && (await myApp(row.appId));
  };
  const myJob = async (jobId: string) => {
    const [job] = await db().select().from(makes).where(eq(makes.id, jobId));
    return job && (await myApp(job.appId)) ? job : undefined;
  };

  // ---------------------------------------------------------------- reading

  server.registerTool("list_apps", { title: "List apps", description: "The apps you can test, in every organization you belong to, each with how its tests stand.", inputSchema: z.object({}), annotations: READS }, async () =>
    say(await appsView(userId)),
  );

  server.registerTool(
    "list_tests",
    {
      title: "List an app's tests",
      description: "An app's tests with how each stands (Passed, Failed, Couldn't verify, Not run yet), why it isn't passing, whether it needs a repair, and its last run.",
      inputSchema: z.object({ appId: z.string() }),
      annotations: READS,
    },
    async ({ appId }) => {
      const app = await myApp(appId);
      return app ? say(await testsView(app)) : no(NO_APP);
    },
  );

  server.registerTool(
    "get_test",
    {
      title: "Read a test",
      description: "One test: what the user is after and its lines in plain words (each an action or a check), with how it stands.",
      inputSchema: z.object({ testId: z.string() }),
      annotations: READS,
    },
    async ({ testId }) => {
      const mine = await myTest(testId);
      return mine ? say(await testView(mine.test)) : no(NO_TEST);
    },
  );

  server.registerTool(
    "get_run",
    {
      title: "Read a run",
      description:
        "How a run stands: whether it is done, what it comes to in a line (summary), and each test's outcome with the reason where it didn't pass and what changed since its last result on the app's own URL (Stopped passing, Still failing, Known bugs, Passing again; on another deploy, Fails here, passes on your app). get_result has one test's lines.",
      inputSchema: z.object({ runId: z.string(), waitSeconds: Wait }),
      annotations: READS,
    },
    async ({ runId, waitSeconds }) => {
      if (!(await runApp(runId))) return no(NO_RUN);
      await wait(waitSeconds, () => runGoing(runId));
      const view = await runView(runId);
      return view ? say(view) : no(NO_RUN);
    },
  );

  server.registerTool(
    "get_result",
    {
      title: "Read one test's result",
      description:
        "One test's result in a run, line by line: the line it stopped on, what was found there, what the page read at that moment, the signature requests worth a look, and links to the screenshot and the video (the links may need a DappDrill login).",
      inputSchema: z.object({ runId: z.string(), testId: z.string() }),
      annotations: READS,
    },
    async ({ runId, testId }) => {
      if (!(await runApp(runId))) return no(NO_RUN);
      const view = await resultView(runId, testId);
      return view ? say(view) : no("That test wasn't in that run. get_run lists the tests that were.");
    },
  );

  server.registerTool(
    "get_job",
    {
      title: "Read a make or a repair",
      description: "How a make_test or repair_tests job stands: whether it is done, the test it kept (or why none was), the tests it repaired, and the run that follows a repair.",
      inputSchema: z.object({ jobId: z.string(), waitSeconds: Wait }),
      annotations: READS,
    },
    async ({ jobId, waitSeconds }) => {
      if (!(await myJob(jobId))) return no(NO_JOB);
      await wait(waitSeconds, async () => {
        const job = await myJob(jobId);
        return Boolean(job && jobGoing(job));
      });
      const job = await myJob(jobId);
      return job ? say(jobView(job)) : no(NO_JOB);
    },
  );

  // ---------------------------------------------------------------- running

  server.registerTool(
    "run_tests",
    {
      title: "Run tests",
      description:
        "Runs an app's tests (all of them, or the ones named) in a real browser with the app's test wallet, and returns the run's id for get_run. Tests sign and send real transactions on the app's chains with the funds the app's owner gave. With `url` they run against another deploy of the app (a preview, staging): its host must be the app's own or one the organization has verified. A run takes from under a minute to several.",
      inputSchema: z.object({
        appId: z.string(),
        testIds: z.array(z.string()).max(200).optional().describe("Only these tests. Leave out for all of the app's tests."),
        url: z.string().optional().describe("Another deploy of the app to run against, starting with http:// or https://. Leave out for the app's own URL."),
      }),
      annotations: WRITES,
    },
    async ({ appId, testIds, url }) => {
      const app = await myApp(appId);
      if (!app) return no(NO_APP);
      let elsewhere: string | undefined;
      if (url) {
        const deploy = await deployOf(app, url);
        if ("error" in deploy) return no(deploy.error);
        elsewhere = deploy.url;
        // The address comes from an agent, which may have read it anywhere, and the tests sign with funded keys:
        // they go only where the organization has shown the host is its own.
        const host = elsewhere && hostOf(elsewhere);
        if (host && host !== hostOf(app.url) && !(await isHostVerified(app.organizationId, host))) {
          return no(
            `${host} isn't the app's own host or one its organization has verified, so tests aren't run there from here. An admin can verify it under Organization → Domains (${env.appUrl}/organization#domains), or the run can be started from the app's page.`,
          );
        }
      }
      const all = await allTestIds(appId);
      if (all.length === 0) return no("This app has no tests yet. make_test makes one from a goal.");
      const ids = testIds ? all.filter((id) => testIds.includes(id)) : all;
      if (ids.length === 0) return no("None of those tests are this app's. list_tests has them.");
      const runId = await startRun(appId, ids, "manual", elsewhere);
      if (!runId) return no("Those tests are queued or running already. list_tests names the run each is in (nowInRun).");
      const started = await db()
        .select({ id: testRuns.id })
        .from(testRuns)
        .where(and(eq(testRuns.batchId, runId), inArray(testRuns.testId, ids)));
      return say({
        runId,
        tests: started.length,
        // A test already queued or running isn't queued twice.
        leftOut: ids.length - started.length || undefined,
        against: elsewhere ?? app.url,
        next: "get_run with this runId and waitSeconds, until done is true.",
        page: `${env.appUrl}/apps/${appId}/runs/${runId}`,
      });
    },
  );

  server.registerTool(
    "stop_run",
    {
      title: "Stop a run",
      description: "Stops a run: its queued tests end Stopped at once, the one running as soon as the browser lets go.",
      inputSchema: z.object({ runId: z.string() }),
      annotations: { ...WRITES, idempotentHint: true },
    },
    async ({ runId }) => {
      const app = await runApp(runId);
      if (!app) return no(NO_RUN);
      return say({ runId, stopping: await stopRuns(app.id, { batchId: runId }) });
    },
  );

  // ---------------------------------------------------------------- making and repairing

  server.registerTool(
    "make_test",
    {
      title: "Make a test from a goal",
      description:
        'Has a test written for one thing a user does in the app. It is done once in a real browser, written as code, and kept once it goes the same way twice in a row. This works with models and takes several minutes; makes on an app go one at a time, so it may wait its turn. Returns a job id for get_job. Say the goal as a user would: what they do and what they should see ("Deposit 0.01 ETH into the vault and see the balance go up by it"). Put no key or password in it. `wallets` chooses the real wallets it runs with too, and `startsWith` what its account holds when it starts; with neither, the app\'s own choices are used.',
      inputSchema: z.object({
        appId: z.string(),
        goal: z.string().describe("What a user does and what they should see, in a sentence or two."),
        group: z.string().optional().describe('The heading the test is listed under with the tests like it ("Bridging ETH"). list_tests shows the groups in use.'),
        wallets: z
          .array(WalletProfileId)
          .max(WalletProfileId.options.length)
          .optional()
          .describe(
            "The real wallet extensions the test runs with too, a copy of it for each once it is kept. The test is always made with the DappDrill wallet (builtin) and runs with it. Leave out for the wallets the app is tested with (testedAs.wallets.alsoTestedWith in list_tests), which get a copy only if the test has to do with the wallet. An empty list: the DappDrill wallet alone.",
          ),
        startsWith: z
          .array(
            z.object({
              chainId: z.number().int().describe("The chain the amount is on (testedAs.chains in list_tests)."),
              token: z.string().optional().describe("An ERC-20 by its contract address. Leave out for the chain's own coin."),
              amount: z.union([z.string(), z.number()]).describe('How much, in whole units ("0.05", "100"). "0" leaves out something the app sends every new account.'),
            }),
          )
          .max(8)
          .optional()
          .describe(
            "What this test's new account holds when it starts, paid from the app's funding key: added to what the app sends every new account (testedAs.newAccountGets in list_tests), and for a token both name, this amount instead. An empty list: an account that holds nothing. Leave out for what the app sends. Only for an app whose tests each get a new account.",
          ),
      }),
      annotations: WRITES,
    },
    async ({ appId, goal, group, wallets, startsWith: starts }) => {
      const app = await myApp(appId);
      if (!app) return no(NO_APP);
      const parsed = readGoal(goal);
      if ("error" in parsed) return no(parsed.error);
      const under = Group.safeParse(group ?? "");
      if (!under.success) return no(under.error.issues[0]?.message ?? "The group's name couldn't be read.");
      // A form leaves the rows out on a kept account. An agent that names them is told why they say nothing there.
      if (starts && accountOf(app) !== "new") return no("This app's tests all run as one kept account, which holds what it holds: leave startsWith out.");
      const own = startsWith(app, starts && starts.map((s) => ({ chainId: s.chainId, token: s.token ?? "", amount: String(s.amount) })));
      if ("error" in own)
        return no(own.error === NO_PAYER ? "This app has no key that pays its new accounts, so a test's account can only start with nothing: leave startsWith out, or give an empty list. The key is added in the app's settings." : own.error);
      const also = wallets && [...new Set(wallets)];
      const jobId = await startMake(appId, userId, parsed.goal, own.fund, under.data || undefined, undefined, also);
      return say({
        jobId,
        madeWith: DEFAULT_WALLET,
        // Named here, each gets a copy. Left to the app, only a test that has to do with the wallet is copied.
        copiesFor: also ?? app.settings.testWith ?? [],
        copies: also ? undefined : app.settings.testWith?.length ? "Made only if the test has to do with the wallet." : undefined,
        accountStartsWith:
          accountOf(app) === "new"
            ? fundsFor(app.settings.fund ?? [], own.fund)
                .map(fundText)
                .join(" and ") || "Nothing."
            : "The kept account, as it is.",
        next: "get_job with this jobId and waitSeconds, until done is true. It takes several minutes.",
        page: `${env.appUrl}/apps/${appId}`,
      });
    },
  );

  server.registerTool(
    "repair_tests",
    {
      title: "Repair tests",
      description:
        "Writes tests as code again where the page no longer fits what they recorded (a test that ends Couldn't verify with needsRepair), then runs them once. With no tests named, every test of the app that needs it. This works with models and takes minutes; one repair goes per app at a time. Returns a job id for get_job. Repair only when the change to the page was meant: a repaired test follows the page as it is now.",
      inputSchema: z.object({ appId: z.string(), testIds: z.array(z.string()).max(200).optional().describe("Only these tests. Leave out for every test that needs a repair.") }),
      annotations: WRITES,
    },
    async ({ appId, testIds }) => {
      const app = await myApp(appId);
      if (!app) return no(NO_APP);
      const started = await startRepair(app, userId, testIds);
      if ("error" in started) return no(started.error);
      return say({ jobId: started.repairId, next: "get_job with this jobId and waitSeconds, until done is true. Its thenRunId is the run of the tests that follows.", page: `${env.appUrl}/apps/${appId}` });
    },
  );

  server.registerTool(
    "stop_job",
    {
      title: "Stop a make or a repair",
      description: "Stops a make_test or repair_tests job. What it kept or repaired so far stays.",
      inputSchema: z.object({ jobId: z.string() }),
      annotations: { ...WRITES, idempotentHint: true },
    },
    async ({ jobId }) => {
      const job = await myJob(jobId);
      if (!job) return no(NO_JOB);
      if (!jobGoing(job)) return say({ jobId, stopping: false, status: job.status });
      await db().update(makes).set({ stopRequested: true }).where(eq(makes.id, jobId));
      return say({ jobId, stopping: true });
    },
  );

  return server;
}

/** Answers MCP requests. The route has checked the token and names its user in `authInfo.extra.userId`. */
export const mcp = createMcpHandler(
  ({ authInfo }) => {
    const userId = authInfo?.extra?.userId;
    if (typeof userId !== "string" || !userId) throw new Error("An MCP request reached the server with no user.");
    return serverFor(userId);
  },
  { responseMode: "json", onerror: (error) => console.error("[mcp]", error) },
);
