import { cx } from "@/components/ui";
import { plural } from "@/lib/format";
import { LiveDot } from "./status";
import type { Stands } from "./list-items";
import type { TestItem } from "./test-item";

export type Kind = Stands | "running";

/** The ways a test stands, what needs a look first: its dot, its colour, how a count of them reads, and its name as a heading. */
export const KINDS: { kind: Kind; dot?: string; tone?: string; words: (n: number) => string; head: string }[] = [
  { kind: "bug", dot: "bg-bad-mid", tone: "text-bad", words: (n) => `${plural(n, "bug")} found`, head: "Bug found" },
  { kind: "failed", dot: "bg-bad-mid", tone: "text-bad", words: (n) => `${n} failed`, head: "Failed" },
  { kind: "repair", dot: "bg-warn-bar", tone: "text-warn", words: (n) => `${n} ${n === 1 ? "needs" : "need"} repair`, head: "Needs repair" },
  { kind: "unverified", dot: "bg-warn-bar", tone: "text-warn", words: (n) => `${n} couldn't verify`, head: "Couldn't verify" },
  { kind: "passed", dot: "bg-good-bar", words: (n) => `${n} passed`, head: "Passed" },
  { kind: "never", dot: "bg-foreground/20", tone: "text-muted-foreground", words: (n) => `${n} not run yet`, head: "Not run yet" },
  { kind: "running", dot: "bg-live", tone: "text-live", words: (n) => `${n} running`, head: "Running" },
];

export const KIND = Object.fromEntries(KINDS.map((k) => [k.kind, k])) as Record<Kind, (typeof KINDS)[number]>;

export const is = (item: Pick<TestItem, "stands" | "now">, kind: Kind) => (kind === "running" ? Boolean(item.now) : item.stands === kind);

/** The ways a test stands that someone should look at. */
export const LOOK: Kind[] = ["bug", "failed", "repair", "unverified"];

export function Dot({ kind }: { kind: { kind: Kind; dot?: string } }) {
  return kind.kind === "running" ? <LiveDot /> : <span aria-hidden="true" className={cx("size-2 shrink-0 rounded-full", kind.dot)} />;
}
