import { fingerprint, type SigningReview } from "@dappdrill/core";
import { CHANGE_LABEL, countChanges, headline, type Change } from "@dappdrill/db";

/** Where something happened. */
export interface Place {
  testName: string;
}

export interface Regression extends Place {
  /** What went wrong, one plain sentence. */
  failure?: string;
}

export interface DangerousSignature extends Place {
  key: string;
  /** "Unlimited USDC approval to an unverified contract". */
  title: string;
  /** How many other tests in the batch asked for it too. */
  others: number;
}

export interface Alert {
  title: string;
  /** Short plain lines, one per test (capped). */
  lines: string[];
  link: string;
}

const MAX_LINES = 6;
/** A report is read once a day, so it may say more than an alert. */
const MAX_REPORT_LINES = 15;

/**
 * What makes two signatures the same one, across runs and tests. The review's `fingerprint`
 * can't: it differs between a model's actions and recorded ones, and it ignores the spender.
 * Amounts stay out because quotes move between runs.
 */
export function signatureKey(r: SigningReview): string {
  const { decoded: d } = r;
  const addresses = [...r.approvals.map((a) => a.spender), ...d.args.filter((a) => a.type.startsWith("address")).map((a) => a.value)];
  return fingerprint(
    r.chainId,
    r.method,
    d.to?.toLowerCase(),
    d.signature ?? d.functionName ?? d.primaryType,
    String(d.domain?.verifyingContract ?? "").toLowerCase(),
    [...new Set(addresses.map((a) => a.toLowerCase()))].sort().join(","),
    r.approvals.some((a) => a.unlimited) ? "unlimited" : "",
  );
}

/**
 * The Dangerous signatures in a batch the organization hasn't been told about, one per signature
 * however many tests asked for it.
 */
export function newDangerous(results: (Place & { reviews: SigningReview[] })[], told: Set<string>): DangerousSignature[] {
  const found = new Map<string, DangerousSignature>();
  for (const { reviews, ...place } of results) {
    const keys = new Set<string>();
    for (const r of reviews) {
      const key = signatureKey(r);
      if (r.verdict !== "dangerous" || told.has(key) || keys.has(key)) continue;
      keys.add(key);
      const seen = found.get(key);
      if (seen) seen.others++;
      else found.set(key, { ...place, key, title: r.title, others: 0 });
    }
  }
  return [...found.values()];
}

function dangerousLine(d: DangerousSignature): string {
  const others = d.others ? ` (and ${d.others} other ${d.others === 1 ? "test" : "tests"})` : "";
  return `Dangerous signature in ${d.testName}${others}: ${d.title}`;
}

/**
 * Null when there's nothing to tell. Dangerous signatures go first, so the line cap never hides one
 * behind a regression. `against` is the host of another deploy the batch ran on (a preview, staging):
 * then `regressions` holds every test that failed there, and the title says where.
 */
export function composeAlert(input: { appName: string; regressions: Regression[]; dangerous?: DangerousSignature[]; link: string; against?: string }): Alert | null {
  const { regressions, dangerous = [], against } = input;
  if (regressions.length === 0 && dangerous.length === 0) return null;
  const tests = regressions.length === 1 ? "a test" : `${regressions.length} tests`;
  const parts = [dangerous.length && (dangerous.length === 1 ? "a new dangerous signature" : `${dangerous.length} new dangerous signatures`), regressions.length && (against ? `${tests} failed on ${against}` : `${tests} stopped passing`)];
  const title = `${input.appName}: ${parts.filter(Boolean).join(", ")}`;
  const lines = [...dangerous.map(dangerousLine), ...regressions.map((r) => `${r.testName}${r.failure ? `: ${r.failure}` : ""}`)];
  return { title, lines: capped(lines, MAX_LINES), link: input.link };
}

function capped(lines: string[], max: number): string[] {
  return lines.length > max ? [...lines.slice(0, max), `and ${lines.length - max} more`] : lines;
}

/** What the daily email names, in this order. What passed, as it did before, is only counted. */
const REPORTED: Change[] = ["broke", "failed", "unverified", "fixed", "failing", "bug", "stopped"];

export interface Reported extends Place {
  change: Change;
  /** Why it didn't pass, one plain sentence. */
  reason?: string;
}

/** The email after a daily run, sent however it went. A test that failed before too is named without its reason: that was told already. */
export function composeReport(input: { appName: string; results: Reported[]; dangerous?: DangerousSignature[]; link: string }): Alert {
  const { results, dangerous = [] } = input;
  const counts = countChanges(results.map((r) => r.change));
  const said = headline(counts);
  const signatures = dangerous.length && (dangerous.length === 1 ? "a new dangerous signature" : `${dangerous.length} new dangerous signatures`);
  const title = `${input.appName} daily run: ${[signatures, said[0]!.toLowerCase() + said.slice(1)].filter(Boolean).join(", ")}`;
  const lines = REPORTED.flatMap((change) => results.filter((r) => r.change === change).map((r) => `${CHANGE_LABEL[change]}: ${r.testName}${r.reason && (change === "broke" || change === "failed" || change === "unverified") ? `. ${r.reason}` : ""}`));
  return { title, lines: [...capped([...dangerous.map(dangerousLine), ...lines], MAX_REPORT_LINES), `${counts.passed + counts.fixed} of ${results.length} passed`], link: input.link };
}

export function alertText(alert: Alert): string {
  return [alert.title, "", ...alert.lines.map((l) => `- ${l}`), "", alert.link].join("\n");
}

export function slackPayload(alert: Alert): unknown {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return {
    text: alert.title,
    blocks: [
      { type: "section", text: { type: "mrkdwn", text: `*${esc(alert.title)}*` } },
      { type: "section", text: { type: "mrkdwn", text: alert.lines.map((l) => `• ${esc(l)}`).join("\n") } },
      { type: "section", text: { type: "mrkdwn", text: `<${alert.link}|Open the run>` } },
    ],
  };
}
