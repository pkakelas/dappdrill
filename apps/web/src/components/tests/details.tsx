"use client";

import type { GoalDetail } from "@dappdrill/core";
import { ListPlus, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import { cx } from "@/components/ui";

/** What the owner may say about a test besides what a user does. Each is a line the maker reads with the goal. */
export const TOPICS = [
  { topic: "What success looks like", hint: "e.g. Deposited falls by 2.50 USDC and the withdrawal is listed under History" },
  { topic: "Tokens and amounts", hint: "e.g. USDC on Arbitrum Sepolia, between 1 and 5" },
  { topic: "Where to find it", hint: "e.g. Portfolio, then Vault. It isn't in the top menu" },
  { topic: "Steps easy to miss", hint: "e.g. Pick “Fast” in the route settings before confirming" },
  { topic: "What to avoid", hint: "e.g. Don't press Max: it leaves nothing for gas" },
  { topic: "What keeps breaking", hint: "e.g. The balance can take a minute to update after a withdrawal" },
  { topic: "What just changed", hint: "e.g. Confirm moved into a drawer last week" },
];

/**
 * More about the test, if the owner wants to say it: a topic is opened by its chip and answered in a line of its own.
 * Each answer is read by the maker with the goal, and kept with the test. `compact` is under another question, where
 * it is only a row of chips with "Say more" before them, and no box of its own.
 */
export function Details({ details, onChange, disabled, compact }: { details: GoalDetail[]; onChange: (to: GoalDetail[]) => void; disabled?: boolean; compact?: boolean }) {
  const answered = details.filter((d) => d.answer.trim()).length;
  const closed = TOPICS.filter((t) => !details.some((d) => d.topic === t.topic));
  const set = (topic: string, answer: string) => onChange(details.map((d) => (d.topic === topic ? { ...d, answer } : d)));
  return (
    <div className={cx("flex flex-col", compact ? "gap-3" : "gap-4 rounded-lg bg-muted/40 p-4")}>
      {!compact && (
        <div className="flex items-center gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-background text-muted-foreground shadow-xs">
            <ListPlus className="size-[18px]" aria-hidden="true" />
          </span>
          <div className="flex min-w-0 flex-col gap-1.5">
            <span className="text-sm font-medium">The more you say now, the less we guess</span>
            <span className="flex items-center gap-2.5 text-xs text-muted-foreground">
              <Progress value={(answered / TOPICS.length) * 100} className="h-1 w-20 bg-foreground/10 [&>[data-slot=progress-indicator]]:bg-foreground/60" aria-label="Details answered" />
              {answered} of {TOPICS.length} answered
            </span>
          </div>
        </div>
      )}

      {details.map((d) => {
        const id = `add-detail-${TOPICS.findIndex((t) => t.topic === d.topic)}`;
        return (
          <div key={d.topic} className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor={id}>{d.topic}</Label>
              <Button type="button" variant="ghost" size="icon" className="size-6 text-muted-foreground" disabled={disabled} onClick={() => onChange(details.filter((o) => o.topic !== d.topic))} aria-label={`Remove ${d.topic}`}>
                <X className="size-3.5" aria-hidden="true" />
              </Button>
            </div>
            <Textarea
              id={id}
              autoFocus
              rows={2}
              maxLength={400}
              disabled={disabled}
              value={d.answer}
              onChange={(e) => set(d.topic, e.target.value)}
              placeholder={TOPICS.find((t) => t.topic === d.topic)?.hint}
              className="min-h-14 resize-none bg-background"
            />
          </div>
        );
      })}

      {closed.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {compact && <span className="mr-1 text-[13px] text-muted-foreground">Say more</span>}
          {closed.map((t) => (
            <button
              key={t.topic}
              type="button"
              disabled={disabled}
              onClick={() => onChange([...details, { topic: t.topic, answer: "" }])}
              className="flex h-8 cursor-pointer items-center gap-1.5 rounded-full border bg-background px-3 text-[13px] transition-colors outline-none hover:border-foreground/30 focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
            >
              <Plus className="size-3.5 text-muted-foreground" aria-hidden="true" />
              {t.topic}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
