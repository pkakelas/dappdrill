import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth/auth-form";
import { AuthHowItWorks } from "@/components/how-it-works";
import { env } from "@/lib/env";
import { getSession } from "@/lib/session";
import { safeNext } from "@/lib/safe-next";

export const metadata: Metadata = { title: "Sign up" };

export default async function SignupPage({ searchParams }: { searchParams: Promise<{ next?: string; sig?: string }> }) {
  const { next, sig } = await searchParams;
  if (!sig && (await getSession())) redirect(safeNext(next));
  return (
    <>
      <AuthForm mode="signup" google={env.googleEnabled} next={safeNext(next)} notice={sig ? "Create an account to connect your coding agent to DappDrill." : undefined} />
      <AuthHowItWorks />
    </>
  );
}
