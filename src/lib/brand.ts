/**
 * The doors of the platform (specification Section 2). One site and one sign-in open every door. Door 3, system design
 * and prototyping, is reserved and has no entry here until it is built.
 *
 * `number` is the value of `services.door` in the database. A door is not switched on or off by a setting: it is open when it
 * has at least one live service, and until then its page shows the brand's own "opening soon" message.
 */
export type DoorSlug = "cafe" | "research";

export type Door = { readonly number: 1 | 2; readonly slug: DoorSlug; readonly href: `/${DoorSlug}` };

export const DOORS: readonly Door[] = [
  { number: 1, slug: "cafe", href: "/cafe" },
  { number: 2, slug: "research", href: "/research" },
] as const;

export function doorBySlug(slug: string): Door | null {
  return DOORS.find((d) => d.slug === slug) ?? null;
}

export function doorByNumber(number: number): Door | null {
  return DOORS.find((d) => d.number === number) ?? null;
}

export const DOOR_NUMBERS: readonly number[] = DOORS.map((d) => d.number);
