import { z } from "zod";

/**
 * How a step finds its element. Resolved in order: testId, the control inside the box `near`
 * names, role+name, label, placeholder, text, css. Recorded from the accessibility tree so
 * replays survive cosmetic changes. With `row`, all of that is looked for only inside the row
 * that holds the row's text.
 */
export const Locator = z.object({
  testId: z.string().optional(),
  role: z.string().optional(),
  name: z.string().optional(),
  label: z.string().optional(),
  placeholder: z.string().optional(),
  text: z.string().optional(),
  /**
   * The short text of the box the element sits in ("Price", "Amount USDC"): how a field with no
   * label of its own is told apart from the one beside it. Tried before anything positional.
   */
  near: z.string().optional(),
  css: z.string().optional(),
  /**
   * A text of the row the element is in ("{{price}}", "Apple"), when the page has one such element per
   * row of a table or a list: "Cancel" on the order priced {{price}}, wherever that row stands today.
   */
  row: z.string().optional(),
  /** Pick the nth match (0-based) when several elements match. */
  nth: z.number().int().nonnegative().optional(),
  /** Restrict the search to a dialog (wallet pickers usually live in one). */
  withinDialog: z.boolean().optional(),
});
export type Locator = z.infer<typeof Locator>;

/** What a wallet request inside a test must look like. Checked on every replay. */
export const WalletExpectation = z.object({
  kind: z.enum(["transaction", "message", "typedData"]).optional(),
  /** Contract the transaction must go to. */
  to: z.string().optional(),
  /** Function name, or its 4-byte selector ("0xa1903eab") when the recorder couldn't decode the call. */
  functionName: z.string().optional(),
  spenderMustBe: z.string().optional(),
  /** Human units, may reference a param: "{{amount}}". */
  amountMustEqual: z.string().optional(),
  failIfUnlimited: z.boolean().optional(),
  alsoAcceptPermit2: z.boolean().optional(),
});
export type WalletExpectation = z.infer<typeof WalletExpectation>;

const base = {
  id: z.string().optional(),
  /** Plain-English description shown in the UI ("Click Deposit"). */
  note: z.string().optional(),
  /**
   * Done only when the page asks for it: "confirm if the page asks", "approve the wallet request if one
   * comes". A replay looks for a few seconds and goes on without it when it isn't there. A wallet request
   * that does come is still held to what the step expects.
   */
  optional: z.boolean().optional(),
};

export const Step = z.discriminatedUnion("kind", [
  z.object({ ...base, kind: z.literal("goto"), url: z.string() }),
  /** The page it is on, loaded again: a page whose address was made in this run (an order's, a swap's) has no address to write down. */
  z.object({ ...base, kind: z.literal("reload") }),
  z.object({ ...base, kind: z.literal("click"), target: Locator }),
  /** `value` may contain {{param}} placeholders. */
  z.object({ ...base, kind: z.literal("fill"), target: Locator, value: z.string() }),
  z.object({ ...base, kind: z.literal("select"), target: Locator, value: z.string() }),
  z.object({ ...base, kind: z.literal("press"), key: z.string(), target: Locator.optional() }),
  z.object({
    ...base,
    kind: z.literal("wait"),
    until: z.enum(["text", "ms", "idle"]),
    text: z.string().optional(),
    ms: z.number().int().optional(),
  }),
  /**
   * Handle the next signing request (transaction / message / typed data).
   * Connection and network-switch requests are approved automatically.
   */
  z.object({
    ...base,
    kind: z.literal("wallet"),
    respond: z.enum(["approve", "reject"]).default("approve"),
    expect: WalletExpectation.optional(),
  }),
  /**
   * The user will say no in the wallet to the next request to connect, or to switch network. It comes before
   * the step that makes the app ask, since the wallet answers those the moment they come. A recording that
   * ends with the app never having asked has nothing to refuse, and doesn't pass.
   */
  z.object({ ...base, kind: z.literal("refuse"), what: z.enum(["connect", "switch"]) }),
  z.object({
    ...base,
    kind: z.literal("expect"),
    assert: z.discriminatedUnion("type", [z.object({ type: z.literal("visible"), text: z.string() }), z.object({ type: z.literal("not-visible"), text: z.string() }), z.object({ type: z.literal("url"), contains: z.string() })]),
  }),
  /** Read the latest email in the test inbox and type the code it contains. */
  z.object({ ...base, kind: z.literal("email-code"), target: Locator }),
  /**
   * The user holds their phone up to a QR code on the page (in `target`, or anywhere on it), and the wallet on the
   * phone opens what it says. Only a wallet on a phone can: with any other the line can't be verified.
   */
  z.object({ ...base, kind: z.literal("scan"), target: Locator.optional() }),
]);
export type Step = z.infer<typeof Step>;

/** Recorded steps to replay in order: the recording of one line of a test. Replays make no model calls. */
export const ReplayScript = z.object({
  id: z.string(),
  name: z.string(),
  /** Absolute URL, or a path relative to the app URL. */
  startUrl: z.string(),
  steps: z.array(Step),
});
export type ReplayScript = z.infer<typeof ReplayScript>;

/** A wallet brand: what the DappDrill wallet is listed as in an app, and the id of that brand's real extension. */
export const WalletProfileId = z.enum(["metamask", "rabby", "coinbase", "trust"]);
export type WalletProfileId = z.infer<typeof WalletProfileId>;

/** A wallet on a phone, reached through an Android emulator. Never what the DappDrill wallet is listed as. docs/plans/phone-wallets.md. */
export const PhoneWalletId = z.enum(["xaman", "metamask-mobile"]);
export type PhoneWalletId = z.infer<typeof PhoneWalletId>;

/** The wallet a test runs with: our own, a brand's real extension, or a wallet on a phone. docs/plans/wallets.md. */
export const WalletId = z.enum(["builtin", ...WalletProfileId.options, ...PhoneWalletId.options]);
export type WalletId = z.infer<typeof WalletId>;

/** A real wallet an app is tested with besides the DappDrill wallet: a brand's extension, or a wallet on a phone. */
export const TestWithId = z.enum([...WalletProfileId.options, ...PhoneWalletId.options]);
export type TestWithId = z.infer<typeof TestWithId>;

export const isPhone = (wallet: WalletId): wallet is PhoneWalletId => (PhoneWalletId.options as string[]).includes(wallet);

/** The name the DappDrill wallet goes by in an app whose users connect with these wallets: the first browser wallet among them. */
export const brandOf = (wallets: readonly WalletId[]): WalletProfileId => wallets.find((w): w is WalletProfileId => WalletProfileId.safeParse(w).success) ?? "metamask";

/** The kind of chain a wallet speaks. */
export type Family = "evm" | "xrpl";
export const familyOf = (wallet: WalletId): Family => (wallet === "xaman" ? "xrpl" : "evm");

/** What tests are made with, and what a test runs with when it names no wallet. */
export const DEFAULT_WALLET: WalletId = "builtin";

export const WALLET_NAME: Record<WalletId, string> = {
  builtin: "DappDrill wallet",
  metamask: "MetaMask",
  rabby: "Rabby",
  coinbase: "Coinbase Wallet",
  trust: "Trust Wallet",
  xaman: "Xaman",
  "metamask-mobile": "MetaMask Mobile",
};

/**
 * Whether a call is the function an expectation names. Recorded expectations
 * hold a bare selector when the recorder had no ABI for the call, while replays
 * decode the name from a richer ABI, so a selector matches the calldata instead.
 */
export function matchesFunction(expected: string, call: { functionName?: string; calldata?: string }): boolean {
  if (/^0x[0-9a-f]{8}$/i.test(expected)) return call.calldata?.slice(0, 10).toLowerCase() === expected.toLowerCase();
  return call.functionName?.toLowerCase() === expected.toLowerCase();
}

/** Replace {{param}} placeholders with values. Unknown params are left as-is. */
export function applyParams(text: string, values: Record<string, string>): string {
  return text.replace(/\{\{\s*([\w-]+)\s*\}\}/g, (m, name: string) => values[name] ?? m);
}

/** Short human description of a step, used in logs, reports and the test editor. */
export function describeStep(step: Step): string {
  if (step.note) return step.note;
  const t = (l?: Locator) => (l ? (l.name ?? l.text ?? l.label ?? l.placeholder ?? l.near ?? l.testId ?? l.css ?? "element") : "page");
  switch (step.kind) {
    case "goto":
      return `Open ${step.url}`;
    case "reload":
      return "Reload the page";
    case "click":
      return `Click "${t(step.target)}"${step.target.row ? ` in the row with "${step.target.row}"` : ""}`;
    case "fill":
      return `Type "${step.value}" into "${t(step.target)}"`;
    case "select":
      return `Choose "${step.value}" in "${t(step.target)}"`;
    case "press":
      return `Press ${step.key}`;
    case "wait":
      return step.until === "text" ? `Wait for "${step.text}"` : step.until === "ms" ? `Wait ${step.ms}ms` : "Wait for the page to settle";
    case "wallet":
      return step.respond === "reject" ? "Reject in wallet" : "Approve in wallet";
    case "refuse":
      return step.what === "connect" ? "Refuse the next connection in the wallet" : "Refuse the next network switch in the wallet";
    case "expect":
      return step.assert.type === "url" ? `URL contains "${step.assert.contains}"` : step.assert.type === "visible" ? `See "${step.assert.text}"` : `Don't see "${step.assert.text}"`;
    case "email-code":
      return `Enter the code from the test inbox into "${t(step.target)}"`;
    case "scan":
      return step.target ? `Scan the code in "${t(step.target)}" with the phone` : "Scan the code on the page with the phone";
  }
}
