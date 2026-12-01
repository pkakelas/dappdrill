import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ConsentButtons } from "@/components/auth/consent-buttons";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { auth } from "@/lib/auth";
import { getSession } from "@/lib/session";

export const metadata: Metadata = { title: "Connect to DappDrill" };

type Query = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** Where the program takes the answer: a page of its own, or this computer for one that runs here (Claude Code, Cursor). */
function returnsTo(uri: string | undefined): string | undefined {
  try {
    const host = new URL(uri ?? "").hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]" ? "this computer" : host;
  } catch {
    return undefined;
  }
}

/**
 * Where an MCP client's sign-in (lib/auth.ts) sends somebody to say whether the program may act as them. The request
 * is in the query, signed, and the buttons answer it.
 */
export default async function ConsentPage({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams;
  const clientId = one(query.client_id);
  const session = await getSession();
  if (!session) {
    const kept = new URLSearchParams(Object.entries(query).flatMap(([k, v]) => (Array.isArray(v) ? v : v === undefined ? [] : [v]).map((x) => [k, x])));
    redirect(`/login?${kept}`);
  }
  const client = clientId && one(query.sig) ? await auth.api.getOAuthClientPublic({ query: { client_id: clientId }, headers: await headers() }).catch(() => undefined) : undefined;
  if (!client) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-xl">Nothing to connect</CardTitle>
          <CardDescription>This page is opened by a program that wants to connect to DappDrill. Start again from there.</CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild variant="outline">
            <Link href="/">Go to DappDrill</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }
  const name = client.client_name?.trim() || "A program";
  const to = returnsTo(one(query.redirect_uri));
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">Connect {name} to DappDrill?</CardTitle>
        <CardDescription>
          It will act as you, {session.user.email}, in every organization you belong to.{to ? ` It answers to ${to}.` : ""}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <ul className="flex list-disc flex-col gap-1.5 pl-5">
          <li>Read your apps, their tests and the results of runs</li>
          <li>Run tests and stop runs</li>
          <li>Make a test from a goal and repair tests, which use models</li>
        </ul>
        <p className="text-muted-foreground">It can&apos;t change an app&apos;s settings or keys, delete anything, or manage members.</p>
        <ConsentButtons />
      </CardContent>
    </Card>
  );
}
