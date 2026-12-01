/**
 * A fake engine with the same functions as src/api.ts. It drives no browser and no chain, but paces
 * itself and writes frames and screenshots like the real one, so the worker and the web app can be
 * built and tried without either.
 *
 * The fake app is a small USDC vault. The look comes back with five goals and one thing that looked
 * wrong. Withdrawing fails every time on a fault of the app and is kept for it, and so is claiming
 * rewards, which asks the wallet for something dangerous. Saying no in the wallet never goes the
 * same way twice and isn't kept, and what looked wrong turns out to be nothing. The test of a deposit
 * too big is kept with a check that isn't code yet: a run stops there and asks for a repair, and a
 * repair writes it.
 *
 * Tests of another wallet than the default run after the default's, from their own setup: one that isn't
 * code yet (a wallet the app lists under its own name) ends them Couldn't verify until a repair records it.
 *
 * Selected with DAPPDRILL_FAKE_ENGINE=1. DAPPDRILL_FAKE_DELAY_MS sets the pace (default 100).
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  brandOf,
  DEFAULT_WALLET,
  isCode,
  isPhone,
  LineResult,
  newId,
  nowIso,
  sentence,
  startOf,
  suiteFor,
  Test,
  WALLET_NAME,
  walletOf,
  walletsOf,
  type Action,
  type ChainConfig,
  type Check,
  type DrillEventSink,
  type DrillTarget,
  type Part,
  type SigningReview,
  type Start,
  type Suite,
  type TestResult,
  type WalletId,
} from "@dappdrill/core";
import type * as api from "../api.js";
import { makeEach, TOGETHER } from "../make/each.js";
import { stripedPng } from "./png.js";

export interface Engine {
  makeTests: typeof api.makeTests;
  makeTest: typeof api.makeTest;
  runSuite: typeof api.runSuite;
  repairSuite: typeof api.repairSuite;
}

/** The real engine, or the fake one when DAPPDRILL_FAKE_ENGINE=1. Loaded lazily so the fake path never loads Playwright. */
export async function loadEngine(): Promise<Engine> {
  if (process.env.DAPPDRILL_FAKE_ENGINE === "1") return fakeEngine;
  const real = await import("../api.js");
  return { makeTests: real.makeTests, makeTest: real.makeTest, runSuite: real.runSuite, repairSuite: real.repairSuite };
}

const VAULT = "0x9f3a6c1e0b7d4e2a8c5f1b3d7e9a2c4f6b8dc2e1";
const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const COLOURS: [number, number, number][] = [
  [240, 240, 236],
  [220, 226, 240],
  [236, 222, 214],
  [214, 236, 222],
];

/** What the fake app has to test, and how each test of it goes. */
interface Canned {
  goal: string;
  why: string;
  name: string;
  do: string;
  /** What the page says afterwards. */
  says: string;
  claim: string;
  ends: "passes" | "fails" | "dangerous" | "unsteady";
  /** The last check was left as a sentence: a run can't decide it until a repair writes it as code. */
  unwritten?: boolean;
}

const CANNED: Canned[] = [
  {
    goal: "A user with USDC in the wallet deposits 100 of it into the vault.",
    why: "It is what the app is for",
    name: "Deposit 100 USDC",
    do: "Type 100 into the amount field and click Deposit, then approve the request in the wallet.",
    says: "Deposited 100 USDC",
    claim: "The vault balance is 100 USDC higher than before the deposit.",
    ends: "passes",
  },
  {
    goal: "A user with 100 USDC in the vault takes 40 of it back.",
    why: "Funds would be stuck",
    name: "Withdraw 40 USDC",
    do: "Open the Withdraw tab, type 40 and click Withdraw, then approve the request in the wallet.",
    says: "Withdrawn 40 USDC",
    claim: "The vault balance is 40 USDC lower than before the withdrawal.",
    ends: "fails",
  },
  {
    goal: "A user claims the rewards the vault shows for them.",
    why: "Rewards are why users stay",
    name: "Claim rewards",
    do: "Click Claim rewards and approve the request in the wallet.",
    says: "Rewards claimed",
    claim: "The rewards figure is back to zero.",
    ends: "dangerous",
  },
  {
    goal: "A user who asks to deposit more than the wallet holds is told so, and the wallet is asked nothing.",
    why: "A failed transaction costs gas",
    name: "Deposit more than the balance",
    do: "Type 5000000 into the amount field.",
    says: "Insufficient balance",
    claim: "The Deposit button can't be clicked.",
    ends: "passes",
    unwritten: true,
  },
  {
    goal: "A user who says no in the wallet while depositing is told the deposit was cancelled.",
    why: "A stuck spinner looks like lost funds",
    name: "Reject a deposit",
    do: "Type 100 into the amount field and click Deposit, then reject the request in the wallet.",
    says: "Deposit cancelled",
    claim: "The form can be used again.",
    ends: "unsteady",
  },
];
const TOTAL = {
  what: "The vault's total differs from the sum of its rows",
  expected: "The page lists two positions under “Your total”, so the total is their sum.",
  saw: "Your total reads 104.20 USDC; the rows read 100.00 and 3.10.",
  goal: "A user with a deposit sees a total that equals the sum of the rows under it.",
};
const FAULTS: Partial<Record<Canned["ends"], { what: string; expected: string; saw: string }>> = {
  fails: { what: "A withdrawal leaves the vault balance as it was", expected: "The page says “Withdrawn 40 USDC”, so the vault balance falls by 40.", saw: "The vault balance still reads 100.00 USDC after the withdrawal was mined." },
  dangerous: { what: "Claim rewards asks for an unlimited USDC approval", expected: "The button says “Claim rewards”, so the wallet is asked to claim.", saw: "The wallet was asked to approve unlimited USDC for a contract with no verified source." },
};

/** What the fake app has to test with a wallet on a phone: signing in by its code, and what the phone can do to that. */
const ON_PHONE = (name: string): Canned[] => [
  {
    goal: `A user signs in by scanning the code with ${name}, and the page shows their account.`,
    why: "It is how a phone user gets in",
    name: `Connect ${name} by scanning the code`,
    do: `Click “Connect wallet”, pick ${name}, and scan the code with the phone.`,
    says: "rPdSh",
    claim: "The page no longer offers to connect a wallet.",
    ends: "passes",
  },
  {
    goal: `A user declines the sign-in in ${name}; the app stays signed out and offers the wallets again.`,
    why: "A refusal must not leave a spinner",
    name: `Refuse the sign-in in ${name}`,
    do: `Click “Connect wallet”, pick ${name}, scan the code, and decline the sign-in in ${name}.`,
    says: name,
    claim: "No account is signed in.",
    ends: "passes",
  },
];

const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40) || "test";
const endsOf = (test: Pick<Test, "name" | "goal">): Canned["ends"] => (/withdraw|takes .* back/i.test(`${test.name} ${test.goal}`) ? "fails" : /claim/i.test(test.name) ? "dangerous" : "passes");

/** The line as a repair leaves it: an action recorded, a check as a fact about the page. */
function written(line: Action | Check): Action | Check {
  if (isCode(line)) return line;
  if (line.type === "action") return { type: "action", by: "code", do: line.do, run: [{ kind: "click", target: { role: "button", name: line.do.split(" ").slice(0, 3).join(" ") } }] };
  return { type: "check", by: "code", claim: line.claim, expect: { kind: "shows", text: line.claim.replace(/[.]$/, "") } };
}

function testFor(c: Canned): Test {
  const test = Test.parse({
    id: slug(c.name),
    name: c.name,
    goal: c.goal,
    startPath: "/vault",
    steps: [
      { type: "action", by: "llm", do: "Open the Vault page." },
      { type: "action", by: "llm", do: c.do },
      { type: "check", by: "code", claim: `The page says “${c.says}”.`, expect: { kind: "said", text: c.says } },
      { type: "check", by: "llm", claim: c.claim },
    ],
  });
  return { ...test, steps: test.steps.map((line, i) => (c.unwritten && i === test.steps.length - 1 ? line : written(line))) };
}

/** A goal someone typed, as a test that passes. */
function typed(goal: string): Canned {
  const words = goal.replace(/^a user( who| with)?\s+/i, "").replace(/[.]$/, "");
  return { goal, why: "", name: words.charAt(0).toUpperCase() + words.slice(1, 48), do: `Do it: ${words}.`, says: "Done", claim: "The page shows it was done.", ends: "passes" };
}

async function beat(signal?: AbortSignal, n = 1) {
  signal?.throwIfAborted();
  await sleep(n * Number(process.env.DAPPDRILL_FAKE_DELAY_MS ?? 100), undefined, { signal });
}

let pictures = 0;

async function png(dir: string, rel: string): Promise<string> {
  const abs = path.join(dir, rel);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, stripedPng(320, 200, COLOURS[pictures++ % COLOURS.length]!));
  return rel;
}

/** A live frame, sent the way a real session sends it: with the whole path of the file. */
async function frame(dir: string, sink: DrillEventSink, url: string) {
  const rel = await png(dir, `frames/${String(pictures).padStart(5, "0")}.png`);
  await sink({ type: "frame", path: path.join(dir, rel), url, at: nowIso() });
}

function chainsOf(target: DrillTarget): ChainConfig[] {
  return target.chains.length > 0 ? target.chains : [{ id: 8453, name: "Base", rpcUrl: "https://base-rpc.publicnode.com" }];
}

function review(test: Test, dangerous: boolean): SigningReview {
  const spender = "0x9f3a2c7bd5e1f4a6c8b0d2e4f6a8c0b2d4e6f8a1";
  const base = { id: newId("sig"), requestId: newId("req"), testId: test.id, stepIndex: 1, chainId: 8453, method: "eth_sendTransaction", fingerprint: `fake-${test.id}`, simulation: { status: "ok" as const, balanceChanges: [] }, createdAt: nowIso() };
  if (!dangerous)
    return {
      ...base,
      verdict: "consistent",
      title: `${test.name.split(" ")[0]} on Harbor Vault`,
      summary: "Calls the verified vault contract with the amount shown on the page.",
      ui: { buttonLabel: test.name.split(" ")[0], pageUrl: "/vault" },
      decoded: { kind: "transaction", to: VAULT, contractName: "HarborVault", functionName: "deposit", signature: "deposit(uint256)", args: [{ name: "assets", type: "uint256", value: "100000000", display: "100 USDC" }], abiSource: "sourcify" },
      approvals: [],
      checks: [{ id: "verified-source", label: "Verified source", status: "pass", detail: "Verified on Sourcify." }],
      explanation: "Target, function and amount match what the page showed.",
    };
  return {
    ...base,
    verdict: "dangerous",
    title: "Unlimited USDC approval to an unverified contract",
    summary: "The Claim button asks for an unlimited USDC approval to a contract with no verified source, not a claim.",
    ui: { buttonLabel: "Claim rewards", pageUrl: "/vault" },
    decoded: {
      kind: "transaction",
      to: USDC,
      contractName: "USDC",
      functionName: "approve",
      signature: "approve(address,uint256)",
      args: [
        { name: "spender", type: "address", value: spender, display: spender },
        { name: "amount", type: "uint256", value: "115792089237316195423570985008687907853269984665640564039457584007913129639935", display: "unlimited" },
      ],
      abiSource: "sourcify",
    },
    approvals: [{ standard: "erc20", token: USDC, symbol: "USDC", spender, amount: "", display: "unlimited USDC", unlimited: true }],
    checks: [
      { id: "ui-match", label: "Matches the button", status: "fail", detail: "The button says Claim rewards; the request is an approval." },
      { id: "verified-source", label: "Verified source", status: "fail", detail: "The spender has no verified source." },
    ],
    explanation: "The page offered a claim and the wallet was asked for an unlimited approval to a contract nobody can read.",
    advice: "Ask only for the claim. If an approval is needed, name the spender and the amount on the page.",
  };
}

interface Going {
  dir: string;
  sink: DrillEventSink;
  url: string;
  signal?: AbortSignal;
  target: DrillTarget;
  suite: Suite;
}

const goingOn = (input: api.RunSuiteInput, sink: DrillEventSink): Going => ({ dir: input.artifactsDir, sink, url: input.target.url, signal: input.signal, target: input.target, suite: input.suite });

const NOT_CODE = "This line isn't written as code yet.";

/** The name the app lists a wallet under: the default one passes for the wallet the app is told it is. */
const listedName = (target: DrillTarget, wallet: WalletId) => WALLET_NAME[wallet === DEFAULT_WALLET ? brandOf(target.wallets) : wallet];

/** What doing a setup line looks like in the browser. */
const connected = (target: DrillTarget, wallet: WalletId) => ["Clicked Connect wallet", `Chose ${listedName(target, wallet)}`];

/** The reset's lines before a test, on a kept account whose suite has one. */
const resetOf = (input: Pick<api.RunSuiteInput, "target" | "suite">): LineResult[] =>
  input.target.account === "kept" ? (input.suite.reset?.steps ?? []).map((line) => LineResult.parse({ status: "pass", by: "code", did: [`Did: ${sentence(line)}`], durationMs: 300 })) : [];

/**
 * One run of a test: a line at a time, each with its picture, and no model. It stops at the first line
 * that isn't code, and says the test can be repaired.
 */
async function run(test: Test, ends: Canned["ends"], going: Going, onLine?: (index: number, result: LineResult) => void): Promise<TestResult> {
  const t0 = Date.now();
  const steps: LineResult[] = [];
  const failsAt = ends === "fails" ? test.steps.length - 1 : -1;
  const stopsAt = test.steps.findIndex((line) => !isCode(line));
  for (const [i, line] of test.steps.entries()) {
    if (stopsAt >= 0 && i > stopsAt) {
      steps.push(LineResult.parse({ status: "skipped", by: "code" }));
      continue;
    }
    await beat(going.signal, 3);
    await frame(going.dir, going.sink, `${going.url}${test.startPath}`);
    const failed = i === failsAt;
    const stopped = i === stopsAt;
    steps.push(
      LineResult.parse({
        status: stopped ? "unsure" : failed ? "fail" : "pass",
        by: "code",
        note: stopped ? NOT_CODE : failed ? FAULTS.fails!.saw : "",
        did: line.type === "action" && !stopped ? [`Did: ${sentence(line)}`] : [],
        screenshot: await png(going.dir, `screenshots/${test.id}-${i + 1}-${pictures}.png`),
        page: failed ? "Vault\nYour balance 100.00 USDC\nWithdrawn 40 USDC" : undefined,
        durationMs: 300,
      }),
    );
    onLine?.(i, steps[i]!);
  }
  const signs = /deposit|withdraw|claim/i.test(test.name) && !/more than|reject/i.test(test.name);
  const signingReviews = signs ? [review(test, ends === "dangerous")] : [];
  // A test that signs asks for that; one about the wallet itself asks to connect or switch; the rest ask nothing.
  const walletAsked = signs ? (["sign"] as const) : /connect|switch|network|wallet/i.test(test.name) ? (["connect", "switch"] as const) : [];
  const phone = isPhone(walletOf(test)) ? await phoneLog(going.dir, test) : undefined;
  const base = {
    testId: test.id,
    wallet: { id: walletOf(test) },
    ...(phone ? { phone } : {}),
    steps,
    values: {},
    cleanup: [],
    reset: resetOf(going),
    signingReviews,
    walletAsked: [...walletAsked],
    rerun: false,
    durationMs: Date.now() - t0,
    costUsd: 0,
  };
  if (stopsAt >= 0) return { ...base, outcome: "unverified", reason: `“${sentence(test.steps[stopsAt]!)}”: ${NOT_CODE}`, repairable: true };
  const reason = ends === "fails" ? `“${sentence(test.steps[failsAt]!)}”: ${FAULTS.fails!.saw}` : ends === "dangerous" ? `The wallet was asked for something dangerous: ${signingReviews[0]!.title}. ${signingReviews[0]!.explanation}` : undefined;
  return { ...base, outcome: reason ? "failed" : "passed", reason, repairable: false };
}

/** What the phone showed while a test ran with a wallet on one, written where a real run writes it. */
async function phoneLog(dir: string, test: Test): Promise<string> {
  const rel = `phone/${test.id}-${pictures++}.json`;
  const said = ["on the phone at adb://127.0.0.1:5037", "ready in 6120ms", "scanned https://xumm.app/sign/0b6e…", "phone: Sign In · rPdSh…45nAv · Slide to accept", `asks: Sign In · ${test.name}`, "phone: Signed · Close"].map((message, i) => ({
    at: new Date(Date.now() - (6 - i) * 2000).toISOString(),
    message,
  }));
  await mkdir(path.join(dir, "phone"), { recursive: true });
  await writeFile(path.join(dir, rel), JSON.stringify({ wallet: walletOf(test), phone: "adb://127.0.0.1:5037", said }, null, 2));
  return rel;
}

/** What a model did in the browser, sent the way the browser tools send it. */
const did = (dir: string, sink: DrillEventSink, text: string) => sink({ type: "did", text, dir, at: nowIso() });

const makeTest: Engine["makeTest"] = async (input, sink = () => {}, say = () => {}) => {
  const t0 = Date.now();
  const going = goingOn(input, sink);
  const wallet = input.wallet ?? DEFAULT_WALLET;
  const known = [...CANNED, ...(isPhone(wallet) ? ON_PHONE(WALLET_NAME[wallet]) : [])].find((c) => c.goal === input.goal);
  const canned = known ?? { ...typed(input.goal), ...(input.suspicion ? { name: "Total equals the rows" } : {}) };
  const ends = known?.ends ?? endsOf(canned);
  const done = (more: Partial<api.Made>): api.Made => ({ proven: false, notes: [], findings: [], repairs: [], dismissed: [], runs: [], draftUsd: 0.21, costUsd: 0.38, durationMs: Date.now() - t0, ...more });

  say(`Drafting: ${input.goal}`);
  for (const done of [`Opened ${input.startPath ?? "/"}`, "Typed “100” into “Amount”", "Clicked “Deposit”", "Signed in the wallet: approve"]) {
    await beat(input.signal, 4);
    await frame(going.dir, sink, `${going.url}${input.startPath ?? "/"}`);
    await did(going.dir, sink, done);
  }
  const test = { ...testFor(canned), ...(wallet !== DEFAULT_WALLET ? { wallet } : {}) };
  say(`Drafted “${test.name}”: ${test.steps.length} lines, $0.21`);

  const runs: TestResult[] = [];
  for (let n = 1; n <= (ends === "unsteady" ? 3 : 2); n++) {
    // The runs that prove a test are of its lines as code: what a kept test leaves unwritten shows in a later run.
    const went = await run({ ...test, steps: test.steps.map(written) }, ends === "unsteady" && n % 2 ? "fails" : ends === "unsteady" ? "passes" : ends, going);
    runs.push(went);
    say(`Run ${n}: ${went.outcome === "passed" ? "Passed" : "Failed"}, 1 s.${went.reason ? ` ${went.reason}` : ""}`);
  }
  if (ends === "unsteady")
    return done({ test, runs, worded: runs.length, why: "“Deposit cancelled” showed in one run and was gone before the check looked in the next.", ask: "After a rejected deposit, how long should “Deposit cancelled” stay on screen?" });
  if (input.suspicion) return done({ test, runs, proven: true, stands: "passed", dismissed: ["The total includes rewards not yet claimed, which the page says under the figure."] });
  const fault = FAULTS[ends];
  if (!fault) return done({ test, runs, proven: true, stands: "passed", notes: ends === "passes" && /deposit 100/i.test(test.name) ? ["The first deposit asks for an approval before the deposit itself."] : [] });
  say(`A second look agrees the app is at fault: ${fault.what}`);
  return done({ test, runs, proven: true, stands: "failed", findings: [{ ...fault, proven: true }] });
};

async function look(input: api.RunSuiteInput & { wallet?: WalletId }, sink: DrillEventSink, say: (text: string) => void = () => {}): Promise<api.Looked> {
  const wallet = input.wallet ?? DEFAULT_WALLET;
  const t0 = Date.now();
  const dir = path.join(input.artifactsDir, "look");
  await sink({ type: "chains", chains: chainsOf(input.target) });
  say("Looking around");
  for (const page of ["/", "/vault", "/rewards", "/vault"]) {
    await beat(input.signal, 5);
    await frame(dir, sink, `${input.target.url}${page}`);
    await did(dir, sink, `Opened ${page}`);
  }
  await beat(input.signal, 5);
  const have = new Set(suiteFor(input.suite, wallet).tests.map((t) => t.goal));
  const canned = isPhone(wallet) ? ON_PHONE(WALLET_NAME[wallet]) : CANNED;
  return {
    summary: "Harbor Vault takes USDC deposits and pays rewards on them. Everything happens on the Vault page.",
    goals: canned.filter((c) => !have.has(c.goal)).map((c) => ({ goal: c.goal, startPath: "/vault", why: c.why })),
    notes: input.suite.notes.some((n) => n.from === "look") ? [] : ["The Withdraw tab only appears once the wallet has a deposit."],
    problems: have.size ? [] : [TOTAL],
    chains: chainsOf(input.target),
    // The look does the setup with a model where it has no recording, and hands back what it did.
    setup: input.suite.setup?.steps.map((line) => LineResult.parse({ status: "pass", by: line.by, did: connected(input.target, DEFAULT_WALLET), recorded: isCode(line) ? undefined : (written(line) as Extract<Action, { by: "code" }>).run })),
    costUsd: 0.9,
    durationMs: Date.now() - t0,
  };
}

const makeTests: Engine["makeTests"] = async (input, sink = () => {}, progress = {}) => {
  const t0 = Date.now();
  const looked = await look(input, sink, progress.say);
  progress.onLooked?.(looked);
  // A kept account is one account, and a phone one phone: their tests are made one at a time.
  const together = input.target.account === "kept" || (input.wallet && isPhone(input.wallet)) ? 1 : (input.together ?? TOGETHER);
  const made = await makeEach(looked, { ...input, together }, (asked, n) => makeTest({ ...input, ...asked, artifactsDir: path.join(input.artifactsDir, `make-${n}`) }, sink, (text) => progress.say?.(text, n)), progress);
  return { ...made, looked, costUsd: looked.costUsd + made.attempts.reduce((sum, a) => sum + (a.made?.costUsd ?? 0), 0), durationMs: Date.now() - t0 };
};

const runSuite: Engine["runSuite"] = async (input, sink = () => {}, progress = {}) => {
  const t0 = Date.now();
  await sink({ type: "chains", chains: chainsOf(input.target) });
  const tests: TestResult[] = [];
  let first: LineResult[] | undefined;
  // The tests of each wallet from that wallet's setup, the default's first.
  for (const wallet of walletsOf(input.suite)) {
    const suite = suiteFor(input.suite, wallet);
    const going = goingOn({ ...input, suite }, sink);
    const setup = setupOf(suite, input.target, wallet);
    first ??= setup;
    for (const [i, line] of (setup ?? []).entries()) {
      await beat(input.signal, 3);
      progress.onLine?.(undefined, i, line);
    }
    // A setup that stops on a line that isn't code leaves every test of the wallet where a repair can pick it up.
    const stuck = setup?.some((line) => line.status !== "pass");
    for (const test of suite.tests) {
      if (stuck) {
        tests.push({
          testId: test.id,
          wallet: { id: wallet },
          outcome: "unverified",
          reason: `The setup didn't finish. ${NOT_CODE}`,
          steps: test.steps.map(() => LineResult.parse({ status: "skipped", by: "code" })),
          values: {},
          cleanup: [],
          reset: [],
          repairable: true,
          signingReviews: [],
          rerun: false,
          durationMs: 0,
          costUsd: 0,
        });
        progress.onTest?.(tests.at(-1)!);
        continue;
      }
      const once = () => {
        progress.onStart?.(test.id);
        return run(test, endsOf(test), going, (i, r) => progress.onLine?.(test.id, i, r));
      };
      let result = await once();
      if (result.outcome === "failed") {
        const again = await once();
        result = { ...again, rerun: true, firstReason: result.reason, durationMs: result.durationMs + again.durationMs, costUsd: result.costUsd + again.costUsd };
      }
      tests.push(result);
      progress.onTest?.(result);
    }
  }
  return { setup: first, tests, durationMs: Date.now() - t0, costUsd: 0 };
};

/** The setup's lines as a run does them: it stops at the first that isn't code. */
function setupOf(suite: Suite, target: DrillTarget, wallet: WalletId): LineResult[] | undefined {
  const lines = suite.setup?.steps;
  if (!lines) return undefined;
  const stopsAt = lines.findIndex((line) => !isCode(line));
  return lines.map((_, i) =>
    stopsAt < 0 || i < stopsAt ? LineResult.parse({ status: "pass", by: "code", did: connected(target, wallet) }) : LineResult.parse(i === stopsAt ? { status: "unsure", by: "code", note: NOT_CODE } : { status: "skipped", by: "code" }),
  );
}

/**
 * A repair: the setup and the reset of each wallet the suite's tests run with recorded where they weren't, then
 * each test's lines written as code. What was recorded for another wallet than the default is kept under it, so
 * the default's setup is only ever written by a repair of the default's tests (or of none). A test about saying
 * no in the wallet can't be repaired, like the one that was never kept.
 */
const repairSuite: Engine["repairSuite"] = async (input, sink = () => {}, progress = {}) => {
  const t0 = Date.now();
  const { suite } = input;
  const going = goingOn(input, sink);
  const again = (part: Part | undefined): Part | undefined => (part && !part.steps.every(isCode) ? { ...part, steps: part.steps.map(written) as Action[] } : undefined);
  const out: Pick<api.Repaired, "setup" | "reset" | "wallets"> = {};
  let parts = 0;
  const used = walletsOf(suite);
  for (const wallet of used.length > 0 ? used : [DEFAULT_WALLET]) {
    const was = startOf(suite, wallet);
    const now: Start = { setup: again(was.setup), reset: again(was.reset) };
    for (const [part, name] of [
      [now.setup, "setup"],
      [now.reset, "reset"],
    ] as const) {
      if (!part) continue;
      parts++;
      progress.say?.(`Recording the ${name}${wallet === DEFAULT_WALLET ? "" : ` with ${WALLET_NAME[wallet]}`} again`);
      await beat(input.signal, 4);
      await frame(going.dir, sink, `${going.url}${part.startPath}`);
    }
    if (!now.setup && !now.reset) continue;
    const kept = { ...(now.setup ? { setup: now.setup } : {}), ...(now.reset ? { reset: now.reset } : {}) };
    if (wallet === DEFAULT_WALLET) Object.assign(out, kept);
    else out.wallets = { ...out.wallets, [wallet]: kept };
  }
  const asked = suite.tests.filter((t) => (input.testIds ? input.testIds.includes(t.id) : !t.steps.every(isCode)));
  const tests: api.Repaired["tests"] = [];
  for (const test of asked) {
    progress.onStart?.(test.id);
    progress.say?.(`Repairing “${test.name}”`);
    for (let i = 0; i < 3; i++) {
      await beat(input.signal, 4);
      await frame(going.dir, sink, `${going.url}${test.startPath}`);
    }
    const done = /reject/i.test(test.name)
      ? { testId: test.id, why: "It went one way in the first run and another in the second: “Deposit cancelled” was gone before the check looked." }
      : { testId: test.id, test: { ...test, steps: test.steps.map(written), cleanup: test.cleanup.map(written) as Action[] } };
    tests.push(done);
    progress.say?.(done.test ? `“${test.name}” went the same way twice with every line as code` : `“${test.name}” wasn't repaired`);
    progress.onTest?.(done);
  }
  return { ...out, tests, costUsd: 0.14 * tests.length + 0.05 * parts, durationMs: Date.now() - t0 };
};

export const fakeEngine: Engine = { makeTests, makeTest, runSuite, repairSuite };
