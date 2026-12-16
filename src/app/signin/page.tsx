import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { BrandArc } from "@/components/brand-arc";
import { BrandLogo } from "@/components/brand-mark";
import { AuthSkeleton } from "@/components/skeletons";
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
  const m = getMessages();
  return (
    <div className="grid min-h-dvh lg:grid-cols-[0.95fr_1.05fr]">
      <a href="#main" className="skip-link">{m.nav.skip}</a>
      <aside className="band-forest relative overflow-hidden px-6 py-8 sm:px-12 lg:py-12">
        <BrandArc className="pointer-events-none absolute -right-32 -bottom-40 size-[30rem] text-forest-2" />
        <div className="relative flex h-full flex-col gap-10 lg:gap-16">
          <Link href="/" aria-label={m.brand} className="w-fit rounded-control"><BrandLogo width={110} /></Link>
          <div className="enter">
            <h1 className="h-hero max-w-[12ch] !text-[clamp(2.25rem,1.4rem+3vw,3.5rem)]" style={{ "--i": 0 } as React.CSSProperties}>{m.signIn.title}</h1>
            <p className="mt-5 max-w-[40ch] text-lg text-on-forest-muted" style={{ "--i": 1 } as React.CSSProperties}>{m.signIn.intro}</p>
            <ul className="mt-8 hidden gap-3 text-sm font-medium sm:grid" style={{ "--i": 2 } as React.CSSProperties}>
              {m.home.assure.map((a) => <li key={a} className="flex items-center gap-3"><span aria-hidden className="size-2 rounded-full bg-bright" />{a}</li>)}
            </ul>
          </div>
          <p className="mt-auto hidden font-display text-lg font-semibold lg:block">{m.tagline}</p>
        </div>
      </aside>
      <main id="main" className="grid content-center justify-items-center px-6 py-12 sm:px-12">
        <Suspense fallback={<AuthSkeleton />}>
          <SignInContent searchParams={searchParams} />
        </Suspense>
        <p className="mt-8 flex gap-5 text-xs text-muted"><Link href="/terms" className="link">Terms</Link><Link href="/privacy" className="link">Privacy</Link></p>
      </main>
    </div>
  );
}
