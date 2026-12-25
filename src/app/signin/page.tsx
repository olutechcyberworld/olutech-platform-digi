import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { BrandArc } from "@/components/brand-arc";
import { Icon } from "@/components/icons";
import { AuthSkeleton } from "@/components/skeletons";
import { ThemeToggle } from "@/components/theme-toggle";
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

  return <SignInForm next={next} error={params.error ?? null} emailLinkEnabled={getPublicEnv().NEXT_PUBLIC_ENABLE_EMAIL_LINK === "true"} />;
}

export default function SignInPage({ searchParams }: { searchParams: SearchParams }) {
  const m = getMessages();
  const s = m.signIn;
  const home = m.cafeSite;
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.05fr_0.95fr]">
      <a href="#main" className="skip-link">{m.nav.skip}</a>
      <aside className="band-forest relative hidden flex-col gap-6 overflow-hidden lg:flex lg:justify-between lg:gap-10 lg:px-[clamp(3rem,5vw,6rem)] lg:py-12">
        <div aria-hidden className="pointer-events-none absolute -left-24 top-1/4 size-96 rounded-full bg-bright/15 blur-3xl" />
        <BrandArc className="pointer-events-none absolute -bottom-40 -right-32 size-[30rem] text-forest-2" />
        <div className="relative flex items-center justify-between gap-4">
          <Link href="/" aria-label={m.brand} className="flex items-center gap-3 rounded-control">
            <Image src="/brand/olutech-symbol.png" alt="" width={34} height={40} unoptimized priority />
            <span className="leading-tight"><span className="block font-display text-lg font-extrabold">{m.brandParts.company}</span><span className="block text-sm text-on-forest-muted">{m.brandParts.product}</span></span>
          </Link>
        </div>
        <div className="relative mx-auto w-full max-w-[36rem]">
          <p className="font-display text-balance text-xl font-extrabold text-bright lg:text-3xl">{home.welcome}</p>
          <p className="mt-2 font-display text-3xl font-extrabold leading-tight tracking-tight lg:mt-4 lg:text-[clamp(3rem,4.4vw,4.75rem)]">{home.title} <span className="text-bright">{home.titleAccent}</span></p>
          <div className="hidden lg:block">
            <p className="mt-5 max-w-[40ch] text-xl font-bold"><span className="rounded-sm bg-sun px-1.5 text-on-sun">{home.introStat}</span> {home.intro}</p>
            <p className="mt-4 max-w-[52ch] text-on-forest-muted">{s.lead}</p>
          </div>
        </div>
        <p className="relative hidden font-display text-lg font-semibold lg:block">{m.tagline}</p>
      </aside>
      <main id="main" className="relative flex flex-col overflow-hidden px-6 pb-24 max-lg:bg-forest max-lg:text-on-forest pt-5 sm:px-12 lg:pb-8">
        <div aria-hidden className="pointer-events-none absolute -right-20 top-10 size-80 rounded-full bg-leaf/15 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute -left-20 bottom-10 size-72 rounded-full bg-sun/10 blur-3xl" />
        <div className="relative flex items-center justify-between">
          <Link href="/" className="link flex items-center gap-2 font-semibold max-lg:text-on-forest"><Icon name="back" />{s.back}</Link>
          <ThemeToggle className="hover:bg-wash" />
        </div>
        <div className="relative grid flex-1 content-center justify-items-center py-8">
          <Suspense fallback={<AuthSkeleton />}>
            <SignInContent searchParams={searchParams} />
          </Suspense>
          <p className="mt-6 text-sm text-muted max-lg:text-on-forest-muted">{s.noPasswords}</p>
          <p className="mt-2 flex gap-5 text-sm text-muted max-lg:text-on-forest-muted"><Link href="/terms" className="link max-lg:text-on-forest">Terms</Link><Link href="/privacy" className="link max-lg:text-on-forest">Privacy</Link></p>
        </div>
      </main>
    </div>
  );
}
