"use client";

import { Play } from "lucide-react";
import { useState, useTransition } from "react";
import { rerunAction } from "@/actions/tests";
import { Button } from "@/components/ui/button";

/** On a run's page: runs again its tests that didn't pass, and opens the run that makes. What stops it from starting is said beside it. */
export function RerunButton({ appId, batchId, label }: { appId: string; batchId: string; label: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string>();
  return (
    <span className="flex shrink-0 flex-wrap items-center gap-3">
      {error && (
        <span role="alert" className="text-sm text-bad">
          {error}
        </span>
      )}
      <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => start(async () => setError((await rerunAction(appId, batchId))?.error))}>
        <Play className="size-3.5 fill-current" aria-hidden="true" />
        {pending ? "Starting…" : label}
      </Button>
    </span>
  );
}
