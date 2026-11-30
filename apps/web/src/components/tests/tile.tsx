import type { LucideIcon } from "lucide-react";
import { cx } from "@/components/ui";

/** A quiet icon square beside a title: a hairline frame and a slate icon, no tint. */
export function Tile({ icon: Icon, className }: { icon: LucideIcon; className?: string }) {
  return (
    <span className={cx("flex size-9 shrink-0 items-center justify-center rounded-lg border bg-card text-muted-foreground", className)}>
      <Icon className="size-[18px]" strokeWidth={1.75} aria-hidden="true" />
    </span>
  );
}
