"use client";

import type { GoalDetail } from "@dappdrill/core";
import { ListPlus, Plus, Wallet, X } from "lucide-react";
import { useState, useTransition } from "react";
import { makeTestAction } from "@/actions/tests";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import { looksLikeKey } from "@/lib/secrets";
import { StartsWith, type StartChoices, type Starts } from "./starts-with";
import { Tile } from "./tile";

/** What the owner may say about a test besides what a user does. Each is a line the maker reads with the goal. */
const TOPICS = [
  { topic: "What success looks like", hint: "e.g. Deposited falls by 2.50 USDC and the withdrawal is listed under History" },
  { topic: "Tokens and amounts", hint: "e.g. USDC on Arbitrum Sepolia, between 1 and 5" },
  { topic: "Where to find it", hint: "e.g. Portfolio, then Vault. It isn't in the top menu" },
  { topic: "Steps easy to miss", hint: "e.g. Pick “Fast” in the route settings before confirming" },
  { topic: "What to avoid", hint: "e.g. Don't press Max: it leaves nothing for gas" },
  { topic: "What keeps breaking", hint: "e.g. The balance can take a minute to update after a withdrawal" },
  { topic: "What just changed", hint: "e.g. Confirm moved into a drawer last week" },
];

/**
 * Add a test: say what a user does and what they should see, in a dialog. The worker does it once in the app,
 * writes it as lines, and runs it until it goes the same way twice. `box` is the first line of the app's list
 * of tests; without it, it is a plain line to press.
 * `starts` is there on an app whose tests each get a new account: what this test's starts with can then be said.
 * `groups` are the headings the app's tests are listed under, when there are any: the new test can go under one.
 */
export function AddTest({ appId, label = "Add a test", starts, groups = [], box }: { appId: string; label?: string; starts?: StartChoices; groups?: string[]; box?: boolean }) {
  const [open, setOpen] = useState(false);
  const [does, setDoes] = useState("");
  // The topics opened, in the order they were, with what was typed for each.
  const [details, setDetails] = useState<GoalDetail[]>([]);
  const [fund, setFund] = useState<Starts>(null);
  const [group, setGroup] = useState("");
  // What the account starts with is one line until it is changed: most tests take what the app sends.
  const [changing, setChanging] = useState(false);
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const ready = does.trim().length >= 8;
  const hasKey = looksLikeKey(does) || details.some((d) => looksLikeKey(d.answer));

  const submit = () => {
    if (!ready || hasKey || pending) return;
    start(async () => {
      const said = details.filter((d) => d.answer.trim()).map((d) => ({ topic: d.topic, answer: d.answer.trim() }));
      const r = await makeTestAction(appId, does.trim(), undefined, starts ? fund : null, groups.includes(group) ? group : undefined, said);
      if (r.error) return setError(r.error);
      setDoes("");
      setDetails([]);
      setFund(null);
      setGroup("");
      setChanging(false);
      setError(undefined);
      setOpen(false);
    });
  };

  return (
    <>
      {box ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="group flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-left text-sm transition-colors outline-none hover:bg-foreground/[0.035] focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-dashed border-foreground/20 text-muted-foreground transition-colors group-hover:border-foreground/40 group-hover:text-foreground">
            <Plus className="size-4" aria-hidden="true" />
          </span>
          <span className="shrink-0 font-medium whitespace-nowrap">{label}</span>
          <span className="hidden min-w-0 truncate text-muted-foreground sm:block">What should a user be able to do?</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-left text-sm text-muted-foreground transition-colors outline-none hover:bg-foreground/[0.04] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-dashed">
            <Plus className="size-4" aria-hidden="true" />
          </span>
          {label}
        </button>
      )}

      {/* What was typed stays when the dialog is closed, and goes once the test is on its way. */}
      <Dialog open={open} onOpenChange={(to) => !pending && setOpen(to)}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] gap-0 overflow-y-auto p-0 sm:max-w-xl">
          <form
            className="flex flex-col"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) submit();
            }}
          >
            <DialogHeader className="px-6 pt-6 pr-12 text-left">
              <DialogTitle>Add a test</DialogTitle>
              <DialogDescription>Say it as you would to a colleague. We do it once in your app and write it down as steps.</DialogDescription>
            </DialogHeader>

            <div className="flex flex-col gap-5 px-6 py-5">
              <div className="flex flex-col gap-2">
                <Label htmlFor="add-does">What should a user be able to do?</Label>
                <Textarea id="add-does" rows={3} maxLength={300} disabled={pending} value={does} onChange={(e) => setDoes(e.target.value)} placeholder="e.g. Withdraw 2.5 USDC from the vault" className="min-h-20 resize-none" />
              </div>
              <Details details={details} onChange={setDetails} disabled={pending} />
              {groups.length > 0 && (
                <div className="flex flex-col gap-2">
                  <Label htmlFor="add-group">
                    Group <span className="font-normal text-muted-foreground">Optional</span>
                  </Label>
                  <div className="[&>div]:w-full">
                    <NativeSelect id="add-group" value={group} disabled={pending} onChange={(e) => setGroup(e.target.value)} className="bg-background">
                      <NativeSelectOption value="">No group</NativeSelectOption>
                      {groups.map((g) => (
                        <NativeSelectOption key={g} value={g}>
                          {g}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  </div>
                </div>
              )}
              {starts &&
                (changing ? (
                  <StartsWith id="add-starts-with" value={fund} onChange={setFund} choices={starts} disabled={pending} />
                ) : (
                  <div className="flex items-center gap-3 rounded-lg bg-muted/60 py-2 pr-2 pl-2.5 text-sm">
                    <Tile icon={Wallet} tint="live" className="size-8" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="font-medium">Runs on a new account</span>
                      <span className="truncate text-[13px] text-muted-foreground" title={starts.sends}>
                        It starts with {starts.sends}
                      </span>
                    </span>
                    <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => setChanging(true)}>
                      Change
                    </Button>
                  </div>
                ))}
              {(hasKey || error) && (
                <p role="alert" className="text-sm text-bad">
                  {hasKey ? "That looks like a private key. This text isn't encrypted, so take it out." : error}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t bg-muted/40 px-6 py-4">
              <span className="mr-auto hidden text-xs text-muted-foreground sm:block">Takes a few minutes.</span>
              <DialogClose asChild>
                <Button type="button" variant="ghost" disabled={pending}>
                  Cancel
                </Button>
              </DialogClose>
              <Button type="submit" disabled={!ready || hasKey || pending}>
                {pending ? "Starting…" : "Generate the test"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * More about the test, if the owner wants to say it: a topic is opened by its chip and answered in a line of its own.
 * Each answer is read by the maker with the goal, and kept with the test.
 */
function Details({ details, onChange, disabled }: { details: GoalDetail[]; onChange: (to: GoalDetail[]) => void; disabled?: boolean }) {
  const answered = details.filter((d) => d.answer.trim()).length;
  const closed = TOPICS.filter((t) => !details.some((d) => d.topic === t.topic));
  const set = (topic: string, answer: string) => onChange(details.map((d) => (d.topic === topic ? { ...d, answer } : d)));
  return (
    <div className="flex flex-col gap-4 rounded-lg bg-muted/40 p-4">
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
        <div className="flex flex-wrap gap-2">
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
