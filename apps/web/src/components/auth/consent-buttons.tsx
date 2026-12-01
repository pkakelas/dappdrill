"use client";

import { useState } from "react";
import { authClient } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";

/** Answers the sign-in request in this page's query (the auth client sends it along) and goes where the answer says. */
export function ConsentButtons() {
  const [pending, setPending] = useState<"allow" | "deny" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function answer(accept: boolean) {
    setPending(accept ? "allow" : "deny");
    setError(null);
    const res = await authClient.oauth2.consent({ accept });
    if (res.error || !res.data?.url) {
      setPending(null);
      setError(res.error?.message ?? "That didn't work. Start again from the program you were connecting.");
      return;
    }
    window.location.assign(res.data.url);
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-2">
        <Button type="button" className="flex-1" disabled={pending !== null} onClick={() => answer(true)}>
          {pending === "allow" ? "One moment…" : "Allow"}
        </Button>
        <Button type="button" variant="outline" className="flex-1" disabled={pending !== null} onClick={() => answer(false)}>
          Don&apos;t allow
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      )}
    </div>
  );
}
