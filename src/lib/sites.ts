import type { DoorSlug } from "./brand";
import { DOORS } from "./brand";

/**
 * Where each door lives (guide 0015). With a shared root domain set, the doors are its sub-domains: cafe.olutechworld.com,
 * research.olutechworld.com, and lab.olutechworld.com reserved for the third. Without one (your own computer, the temporary
 * hosting address) the doors are routes of the same site.
 *
 * The root domain itself is the master landing page, a separate project. This platform never serves it.
 */
export type SiteEnv = { NEXT_PUBLIC_ROOT_DOMAIN?: string };

/** The third platform, not built here. Its address is reserved so that nothing else is put on it by mistake. */
export const RESERVED_SUBDOMAIN = "lab";

export function rootUrl(env: SiteEnv): string | null {
  return env.NEXT_PUBLIC_ROOT_DOMAIN ? `https://${env.NEXT_PUBLIC_ROOT_DOMAIN}` : null;
}

/** The address of a door: its sub-domain when there is a root domain, otherwise its route. */
export function doorUrl(slug: DoorSlug, env: SiteEnv): string {
  return env.NEXT_PUBLIC_ROOT_DOMAIN ? `https://${slug}.${env.NEXT_PUBLIC_ROOT_DOMAIN}` : `/${slug}`;
}

/** Which door a request's host name belongs to, if any. "lab" means the reserved third platform. Ports are ignored. */
export function doorForHost(host: string | null | undefined, env: SiteEnv): DoorSlug | typeof RESERVED_SUBDOMAIN | null {
  const root = env.NEXT_PUBLIC_ROOT_DOMAIN;
  if (!root || !host) return null;
  const name = host.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
  for (const door of DOORS) if (name === `${door.slug}.${root}`) return door.slug;
  return name === `${RESERVED_SUBDOMAIN}.${root}` ? RESERVED_SUBDOMAIN : null;
}

/**
 * The setting, read straight from the environment so that a page or the proxy never fails because some unrelated setting is
 * missing. (Next.js writes the value into the build where `process.env.NEXT_PUBLIC_...` is written out in full, as here.)
 */
export function siteEnv(): SiteEnv {
  return { NEXT_PUBLIC_ROOT_DOMAIN: process.env.NEXT_PUBLIC_ROOT_DOMAIN?.trim().toLowerCase() || undefined };
}

export type HostDecision = { action: "pass" } | { action: "rewrite"; path: string } | { action: "redirect"; url: string };

/**
 * What to do with a request given the host name it came to. A door's sub-domain serves only that door's own landing page. Every
 * other address on it (sign-in, account, services, staff) belongs to the main site, which is the one place a person signs in, so
 * it is sent there. The reserved third platform's address goes to the master landing page until that platform exists. Any other
 * host (your own computer, the main site, the temporary hosting address) is left alone.
 */
export function decideHostRoute(input: { host: string | null | undefined; pathname: string; search: string }, env: SiteEnv, mainSiteUrl: string | undefined): HostDecision {
  const door = doorForHost(input.host, env);
  if (!door) return { action: "pass" };
  if (door === RESERVED_SUBDOMAIN) {
    const root = rootUrl(env);
    return root ? { action: "redirect", url: root } : { action: "pass" };
  }
  if (input.pathname === "/" || input.pathname === `/${door}`) return { action: "rewrite", path: `/${door}` };
  let origin: string;
  try {
    origin = new URL(mainSiteUrl ?? "").origin;
  } catch {
    return { action: "pass" }; // no main site address set: better to serve than to loop
  }
  return { action: "redirect", url: `${origin}${input.pathname}${input.search}` };
}
