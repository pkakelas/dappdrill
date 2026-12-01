/**
 * The lines of an exported test, written the way they read: `act("Deposit 100", click(...), approve())`,
 * `check("The vault shows 100", { kind: "shows", text: "100" })`. Each builder makes the same data the tests
 * file holds (core's Step, Action, Check), so an exported line runs exactly as it does in a DappDrill run.
 */
import type { Action, Check, CodeAssert, Locator, Step, WalletExpectation } from "@dappdrill/core";

/** A line that does something: the recorded steps a run replays. With none, it isn't written as code yet and a run can't do it. */
export const act = (sentence: string, ...run: Step[]): Action => (run.length ? { type: "action", by: "code", do: sentence, run } : { type: "action", by: "llm", do: sentence });

/** A line that checks something. With no assertion, it isn't written as code yet and a run can't decide it. */
export const check = (claim: string, expect?: CodeAssert): Check => (expect ? { type: "check", by: "code", claim, expect } : { type: "check", by: "llm", claim });

/** Done only when the page asks for it: a prompt that may not show, a wallet request that may not come. */
export const optional = <S extends Step>(step: S): S => ({ ...step, optional: true });

export const goto = (url: string): Step => ({ kind: "goto", url });
export const reload = (): Step => ({ kind: "reload" });
export const click = (target: Locator): Step => ({ kind: "click", target });
/** `value` may hold a value of the run: "{{amount}}". */
export const fill = (target: Locator, value: string): Step => ({ kind: "fill", target, value });
export const select = (target: Locator, value: string): Step => ({ kind: "select", target, value });
export const press = (key: string, target?: Locator): Step => ({ kind: "press", key, ...(target ? { target } : {}) });
export const waitFor = (text: string): Step => ({ kind: "wait", until: "text", text });
export const waitMs = (ms: number): Step => ({ kind: "wait", until: "ms", ms });
export const waitIdle = (): Step => ({ kind: "wait", until: "idle" });
/** Approve the next request to sign, held to what it must look like. Requests to connect or switch network are approved as they come. */
export const approve = (expect?: WalletExpectation): Step => ({ kind: "wallet", respond: "approve", ...(expect ? { expect } : {}) });
export const reject = (expect?: WalletExpectation): Step => ({ kind: "wallet", respond: "reject", ...(expect ? { expect } : {}) });
/** Say no to the next request to connect or to switch network. Comes before the step that makes the app ask. */
export const refuse = (what: "connect" | "switch"): Step => ({ kind: "refuse", what });
export const sees = (text: string): Step => ({ kind: "expect", assert: { type: "visible", text } });
export const doesNotSee = (text: string): Step => ({ kind: "expect", assert: { type: "not-visible", text } });
export const urlHas = (contains: string): Step => ({ kind: "expect", assert: { type: "url", contains } });
/** Type the code of the latest email in the test inbox. */
export const emailCode = (target: Locator): Step => ({ kind: "email-code", target });
