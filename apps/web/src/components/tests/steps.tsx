import { CircleCheck, CornerDownRight } from "lucide-react";
import type { ReactNode } from "react";
import { cx } from "@/components/ui";
import { STATE_LABEL, type TestState } from "./status";

/** What a line needs to be drawn as a step or a check. */
interface Line {
  kind: "action" | "check";
  state: TestState;
  label?: string;
  tone?: "bad" | "warn" | "quiet";
}

/** A line of steps and checks: the mark's column, then the words. */
export const STEP_ROW = "grid w-full grid-cols-[1.75rem_minmax(0,1fr)] gap-x-3.5";

/** Steps are what the user does, counted; a check shares the number of the step it follows (0 before the first). */
export function stepNumbers(lines: Pick<Line, "kind">[]): number[] {
  let n = 0;
  return lines.map((l) => (l.kind === "action" ? ++n : n));
}

/** A mark in the colour of how its line went, where that is worth a colour. */
const ink = (line: Line) => (line.tone === "bad" ? "text-bad" : line.tone === "warn" ? "text-warn" : line.state === "running" ? "text-live" : "text-muted-foreground/70");

/** How a line's own words read: a failed one red, a check (or a line the run never got to) quieter than a step. */
export const stepText = (line: Line, unreached?: boolean) => cx("text-pretty [overflow-wrap:anywhere]", line.tone === "bad" ? "font-medium text-bad-ink" : (line.kind === "check" || unreached) && "text-muted-foreground");

/**
 * One line of a test as the two cells of a `STEP_ROW`: a step with its number, a check forked off the step before it,
 * or a check before any step with a check mark of its own. `children` are its words.
 */
export function StepLine({ line, step, children }: { line: Line; step: number; children: ReactNode }) {
  const check = line.kind === "check";
  const words = (
    <span className="flex min-w-0 flex-col gap-0.5">
      <span className="sr-only">{`${check ? "Check" : `Step ${step}`}, ${(line.label ?? STATE_LABEL[line.state]).toLowerCase()}: `}</span>
      {children}
    </span>
  );
  if (check && step > 0)
    return (
      <>
        <span />
        <span className="grid min-w-0 grid-cols-[1rem_minmax(0,1fr)] gap-x-2">
          <CornerDownRight aria-hidden="true" className={cx("mt-0.5 size-3.5", ink(line))} />
          {words}
        </span>
      </>
    );
  return (
    <>
      {check ? (
        <CircleCheck aria-hidden="true" className={cx("mx-auto mt-0.5 size-3.5", ink(line))} />
      ) : (
        <span aria-hidden="true" className={cx("pt-px text-center font-mono text-xs tabular-nums", ink(line))}>
          {step}
        </span>
      )}
      {words}
    </>
  );
}
