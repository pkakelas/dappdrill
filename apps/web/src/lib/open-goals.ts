import type { makes } from "@dappdrill/db";
import type { GoalRef } from "@/actions/tests";

type MakeRow = typeof makes.$inferSelect;

/** Something we couldn't write a test for: what a user does, the page that answers it, and where it is among the makes. */
export interface OpenGoal {
  goal: string;
  ask?: string;
  why?: string;
  href: string;
  ref: GoalRef;
}

/** Goals that wait on the same question, or stopped for the same reason: one item on the app's list, so one look does for all. */
export interface GoalGroup {
  key: string;
  goals: OpenGoal[];
  ask?: string;
  why?: string;
}

/** The makes since the app was last explored, newest first: what they left without a test is still the owner's to see. */
export const sinceLook = (recent: MakeRow[]) => recent.slice(0, recent.findIndex((m) => !m.goal) + 1 || recent.length);

/**
 * What the makes left without a test, until each is tried again or dismissed, in the order the app's list shows it:
 * those with a question first, the rest after.
 */
export function goalGroups(appId: string, read: MakeRow[]): GoalGroup[] {
  const open = read.flatMap((m) =>
    m.state.goals.flatMap((g, index): OpenGoal[] => (g.status === "not-kept" && !g.dismissed ? [{ goal: g.goal, ask: g.tried?.ask, why: g.whyNot, ref: { makeId: m.id, index }, href: `/apps/${appId}/goals/${m.id}/${index + 1}` }] : [])),
  );
  const grouped = new Map<string, OpenGoal[]>();
  for (const g of open) {
    const key = g.ask ? `ask:${g.ask}` : g.why ? `why:${g.why}` : `${g.ref.makeId}:${g.ref.index}`;
    grouped.set(key, [...(grouped.get(key) ?? []), g]);
  }
  return [...grouped].map(([key, goals]) => ({ key, goals, ask: goals[0]!.ask, why: goals.every((g) => g.why === goals[0]!.why) ? goals[0]!.why : undefined })).sort((a, b) => Number(Boolean(b.ask)) - Number(Boolean(a.ask)));
}
