"use client";

import Link from "next/link";
import { useId, useState, useSyncExternalStore, useTransition, type ReactNode } from "react";
import { saveDailyRunAction } from "@/actions/apps";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";

const TIMES = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, "0")}:00`);
const FIRST_TIME = "08:00";

export interface DailyRun {
  appId: string;
  /** "HH:MM" in UTC, or null while it is off. */
  time: string | null;
  /** Who is emailed, once somebody chose. */
  email?: { to: string[]; when: "every" | "broke" };
  /** The address of whoever is looking, offered first. */
  me: string;
}

/** A UTC time as the reader's own clock shows it. Empty on the server, which doesn't know their clock, and where the two are the same. */
function useLocalTime(utc: string): string {
  return useSyncExternalStore(
    () => () => {},
    () => {
      const [h, m] = utc.split(":").map(Number);
      const at = new Date();
      at.setUTCHours(h!, m!, 0, 0);
      const local = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
      return local === utc ? "" : local;
    },
    () => "",
  );
}

/** When every test runs by itself, and who is emailed how it went. Saved on its own, apart from the app's other settings. */
export function DailyRunForm({ appId, time, email, me, readOnly, onSaved }: DailyRun & { readOnly?: boolean; onSaved?: () => void }) {
  const id = useId();
  const [at, setAt] = useState(time ?? FIRST_TIME);
  // Somebody turning it on wants to hear of it; a daily run set before there was an email keeps to what it did.
  const [mail, setMail] = useState(email ? email.to.length > 0 : !time);
  const [to, setTo] = useState(email?.to.join(", ") || me);
  const [when, setWhen] = useState(email?.when ?? "every");
  const [said, setSaid] = useState<{ error?: string; ok?: string }>({});
  const [pending, start] = useTransition();
  const local = useLocalTime(at);

  const save = (on: boolean) =>
    start(async () => {
      const r = await saveDailyRunAction(appId, { time: on ? at : null, to: mail ? to : "", when });
      setSaid(r);
      if (!r.error) onSaved?.();
    });

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        save(true);
      }}
    >
      <fieldset disabled={readOnly || pending} className="contents">
        <div className="flex flex-col gap-2">
          <label htmlFor={`${id}-time`} className="text-sm leading-none font-medium">
            Every day at
          </label>
          <div className="flex items-center gap-3">
            <NativeSelect id={`${id}-time`} value={at} onChange={(e) => setAt(e.target.value)}>
              {(TIMES.includes(at) ? TIMES : [at, ...TIMES]).map((t) => (
                <NativeSelectOption key={t} value={t}>
                  {t} UTC
                </NativeSelectOption>
              ))}
            </NativeSelect>
            {local && <span className="text-sm text-muted-foreground">{local} your time</span>}
          </div>
        </div>

        <div className="flex flex-col gap-3">
          <label className="flex w-fit cursor-pointer items-center gap-2 text-sm font-medium">
            <Checkbox checked={mail} onCheckedChange={(on) => setMail(on === true)} />
            Email how it went
          </label>
          {mail && (
            <div className="flex flex-col gap-2 pl-6">
              <Input aria-label="Email addresses" value={to} onChange={(e) => setTo(e.target.value)} placeholder="you@example.com, team@example.com" autoComplete="off" />
              <NativeSelect aria-label="When to email" value={when} onChange={(e) => setWhen(e.target.value as typeof when)}>
                <NativeSelectOption value="every">After every daily run</NativeSelectOption>
                <NativeSelectOption value="broke">Only when a test stops passing</NativeSelectOption>
              </NativeSelect>
            </div>
          )}
        </div>
      </fieldset>

      <p className="text-sm text-pretty text-muted-foreground">
        To hear in Slack or Telegram when a test stops passing, connect them in{" "}
        <Link href="/organization#integrations" className="underline underline-offset-4 hover:text-foreground">
          Organization settings
        </Link>
        .
      </p>

      {!readOnly && (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={pending || (mail && !to.trim())}>
            {pending ? "Saving…" : time ? "Save" : "Run every day"}
          </Button>
          {time && (
            <Button type="button" variant="ghost" disabled={pending} onClick={() => save(false)}>
              Turn off
            </Button>
          )}
          {said.error ? (
            <p role="alert" className="text-sm text-bad">
              {said.error}
            </p>
          ) : (
            said.ok && (
              <p role="status" className="text-sm text-muted-foreground">
                {said.ok}
              </p>
            )
          )}
        </div>
      )}
    </form>
  );
}

/** The daily run as a fact at the top of the app: when it is, or the way to turn it on. */
export function DailyRunFact({ canEdit, ...daily }: DailyRun & { canEdit: boolean }) {
  const [open, setOpen] = useState(false);
  const { time } = daily;
  const value: ReactNode = !time ? (
    "Off"
  ) : (
    <>
      {time} UTC
      {Boolean(daily.email?.to.length) && <span className="text-muted-foreground">· by email</span>}
    </>
  );
  if (!canEdit) return value;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger className="flex cursor-pointer items-center gap-1.5 rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
        {time ? (
          value
        ) : (
          <>
            <span className="text-muted-foreground">Off ·</span>
            <span className="underline underline-offset-4">Turn on</span>
          </>
        )}
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Daily run</DialogTitle>
          <DialogDescription>Runs every test once a day and tells you what changed since the day before.</DialogDescription>
        </DialogHeader>
        <DailyRunForm {...daily} onSaved={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}
