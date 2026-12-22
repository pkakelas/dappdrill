"use client";

import { Smartphone } from "lucide-react";
import { useState } from "react";

interface Said {
  at: string;
  message: string;
}

/**
 * What the wallet on the phone showed and was told during a run (phone/<session>.json beside the run's video), read
 * once it is opened. The page never sees the phone, so this is the only record of what was on its screen.
 */
export function PhoneLog({ src, name }: { src: string; name: string }) {
  const [said, setSaid] = useState<Said[] | "failed">();
  const load = () => {
    if (said) return;
    fetch(src)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((log: { said?: Said[] }) => setSaid(log.said ?? []))
      .catch(() => setSaid("failed"));
  };
  const t0 = Array.isArray(said) && said[0] ? Date.parse(said[0].at) : 0;
  return (
    <details onToggle={(e) => e.currentTarget.open && load()} className="group px-1 text-sm">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-muted-foreground hover:text-foreground">
        <Smartphone className="size-4" aria-hidden="true" />
        What {name} showed on the phone
      </summary>
      <div className="mt-2 border-l pl-3">
        {said === undefined && <p className="text-muted-foreground">Loading…</p>}
        {said === "failed" && <p className="text-muted-foreground">The phone&apos;s log couldn&apos;t be read.</p>}
        {Array.isArray(said) &&
          (said.length === 0 ? (
            <p className="text-muted-foreground">Nothing was done on the phone.</p>
          ) : (
            <ol className="flex flex-col gap-1">
              {said.map((s, i) => (
                <li key={i} className="flex gap-3">
                  <span className="w-12 shrink-0 text-right text-muted-foreground tabular-nums">{((Date.parse(s.at) - t0) / 1000).toFixed(1)}s</span>
                  <span className="min-w-0 break-words">{s.message}</span>
                </li>
              ))}
            </ol>
          ))}
      </div>
    </details>
  );
}
