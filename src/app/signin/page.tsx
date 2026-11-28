import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageShell } from "@/components/page-shell";
import { safeNextPath } from "@/lib/auth/paths";
import { getSessionUser } from "@/lib/auth/session";
import { getPublicEnv } from "@/lib/env/public";
import { getMessages } from "@/lib/i18n";
import { SignInForm } from "./sign-in-form";

export const metadata: Metadata = { title: "Sign in" };

type SearchParams = Promise<{ next?: string; error?: string }>;

async function SignInContent({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const next = safeNextPath(params.next);

  const { user } = await getSessionUser();
  if (user) redirect(next);

  return (
    <SignInForm
      next={next}
      error={params.error ?? null}
      emailLinkEnabled={getPublicEnv().NEXT_PUBLIC_ENABLE_EMAIL_LINK === "true"}
    />
  );
}

export default function SignInPage({ searchParams }: { searchParams: SearchParams }) {
  const m = getMessages().signIn;
  return (
    <PageShell>
      <h1 className="text-3xl font-semibold tracking-tight">{m.title}</h1>
      <p className="mt-3 mb-8 max-w-[52ch] text-muted">{m.intro}</p>
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <SignInContent searchParams={searchParams} />
      </Suspense>
    </PageShell>
  );
}
