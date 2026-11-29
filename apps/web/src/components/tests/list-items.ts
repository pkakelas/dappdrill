import { WalletId } from "@dappdrill/core";
import type { TestItem } from "./test-item";

/**
 * Where a test stands, each test one way: it found a bug, it failed, a run can't do it as it is (its last one
 * stopped on a step that no longer fits the page, or a step was added or reworded since), or its last result.
 */
export type Stands = "bug" | "failed" | "repair" | "unverified" | "never" | "passed";

/** The order of the list: what needs a look first, what passed last. */
export const STANDS_ORDER: Stands[] = ["bug", "failed", "repair", "unverified", "never", "passed"];

/** One of the wallets a test runs with: the test or its copy for that wallet. */
export type Kin = TestItem;

/**
 * A line of the app's list: a test with every wallet it runs with. It reads as the copy that most needs a look
 * (the original when they stand alike), or as the copy for the wallet the list is narrowed to.
 */
export type ListItem = TestItem & {
  /** Every wallet the test runs with, in the order wallets are listed, so the opened test can show each. */
  kin: Kin[];
  /** The wallets the line's status is about, when the others went another way: none when they all went alike. */
  odd: WalletId[];
  /** The tests the line stands for: every copy, or only the one for the wallet picked. */
  ids: string[];
  /** Those of them a run can't do as they are. */
  broken: string[];
};

/**
 * The app's tests as the list's lines: each test once with its copies for other wallets, or, with `wallet`
 * picked, only the tests that run with it. `items` come in the list's order, which the lines keep.
 */
export function listItems(items: TestItem[], wallet?: WalletId): ListItem[] {
  const families = new Map<string, TestItem[]>();
  for (const t of items) families.set(t.family, [...(families.get(t.family) ?? []), t]);
  const order = (w: WalletId) => WalletId.options.indexOf(w);
  const lines: ListItem[] = [];
  for (const members of families.values()) {
    const kin = [...members].sort((a, b) => order(a.wallet) - order(b.wallet));
    if (wallet) {
      const own = members.find((t) => t.wallet === wallet);
      if (own) lines.push({ ...own, kin, odd: [], ids: [own.id], broken: own.stands === "repair" ? [own.id] : [] });
      continue;
    }
    // The list comes worst first, so the family's first member is the one to read it as, unless the original stands as badly.
    const rank = (t: TestItem) => STANDS_ORDER.indexOf(t.stands);
    const worst = Math.min(...members.map(rank));
    const lead = members.find((t) => rank(t) === worst && t.id === t.family) ?? members[0]!;
    // Which wallets the status is about, only when the others went another way.
    const alike = kin.filter((t) => rank(t) === worst);
    const running = members.find((t) => t.now);
    lines.push({
      ...lead,
      now: lead.now ?? running?.now,
      kin,
      odd: lead.label && alike.length < members.length ? alike.map((t) => t.wallet) : [],
      ids: members.map((t) => t.id),
      broken: members.filter((t) => t.stands === "repair").map((t) => t.id),
    });
  }
  return lines;
}
