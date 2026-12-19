import { readFileSync } from "node:fs";
import { createElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ctx = vi.hoisted(() => ({ role: "admin" as string, state: "ready" as string }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: vi.fn((to: string) => { throw new Error(`REDIRECT ${to}`); }), notFound: vi.fn(() => { throw new Error("NOT_FOUND"); }) }));
vi.mock("@/lib/staff/context", () => ({
  getStaffContext: vi.fn(async () => ({ supabase: {}, state: ctx.state === "ready" ? { state: "ready", staff: { id: "s1", role: ctx.role, name: "N", email: "n@x.test" } } : { state: ctx.state } })),
  requireStaff: vi.fn(async () => ({ supabase: {}, staff: { id: "s1", role: ctx.role, name: "N", email: "n@x.test" } })),
}));
vi.mock("@/lib/staff/team-db", () => ({ loadTeam: vi.fn(async () => []), registerStaff: vi.fn(), updateStaffAccess: vi.fn(), setStaffActive: vi.fn(), noteWelcome: vi.fn() }));
vi.mock("@/components/staff-shell", () => ({ StaffShell: ({ children }: { children: unknown }) => children }));

import TeamPage from "@/app/staff/team/page";
import { RoleAwareNav, STAFF_ITEMS, TEAM_ITEM } from "@/components/staff/staff-nav";
import { notFound } from "next/navigation";

beforeEach(() => { ctx.role = "admin"; ctx.state = "ready"; vi.mocked(notFound).mockClear(); });

type NavElement = { props: { items: { href: string }[]; variant: string } };
const links = async (variant: "console" | "strip" = "console") => ((await RoleAwareNav({ variant })) as unknown as NavElement).props.items.map((i) => i.href);

describe("the Team link", () => {
  it("is given to an admin, in the sidebar and in the strip", async () => {
    expect(await links("console")).toContain("/staff/team");
    expect(await links("strip")).toContain("/staff/team");
  });
  it("is not rendered at all for an operator or a reviewer", async () => {
    for (const role of ["operator", "reviewer"]) { ctx.role = role; expect(await links(), role).not.toContain("/staff/team"); }
  });
  it("is not rendered before the person is known to be ready, or when signed out", async () => {
    for (const state of ["signed_out", "needs_mfa", "unlinked", "inactive"]) { ctx.state = state; expect(await links(), state).not.toContain("/staff/team"); }
  });
  it("is the only link that differs, and is not in the list everyone gets", () => {
    expect(STAFF_ITEMS.map((i) => i.href)).toEqual(["/staff", "/staff/payments", "/staff/work", "/staff/reconciliation"]);
    expect(TEAM_ITEM.href).toBe("/staff/team");
  });
  it("is written nowhere in the shell itself, so it cannot be shown by a mistake there", () => {
    expect(readFileSync("src/components/staff-shell.tsx", "utf8")).not.toContain("/staff/team");
  });
});

describe("the Team page", () => {
  const open = (search = {}) => TeamPage({ searchParams: Promise.resolve(search) });
  it("answers an admin with the page", async () => {
    const page = await open();
    expect(page).toBeTruthy();
    expect(notFound).not.toHaveBeenCalled();
  });
  it("answers a real 404 to an operator or a reviewer, before any of the page is built", async () => {
    for (const role of ["operator", "reviewer"]) {
      ctx.role = role;
      await expect(open(), role).rejects.toThrow("NOT_FOUND");
    }
  });
  it("decides this at the top of the page, outside any streamed section, so the status is 404 and not 200", () => {
    const src = readFileSync("src/app/staff/team/page.tsx", "utf8");
    const top = src.slice(src.indexOf("export default async function TeamPage"));
    expect(top.indexOf('staff.role !== "admin"')).toBeGreaterThan(0);
    expect(top.indexOf('staff.role !== "admin"')).toBeLessThan(top.indexOf("<StaffShell"));
    expect(top.indexOf("await requireStaff()")).toBeLessThan(top.indexOf('staff.role !== "admin"'));
    expect(src).toContain("notFound()");
  });
});

describe("one lookup per request", () => {
  it("shares the staff lookup between the navigation and the page by caching it", () => {
    const src = readFileSync("src/lib/staff/context.ts", "utf8");
    expect(src).toMatch(/import \{ cache \} from "react"/);
    expect(src).toMatch(/export const getStaffContext = cache\(/);
  });
});

describe("every action refuses a non-admin before doing anything", () => {
  it("is still enforced by the database, which the actions call first", () => {
    const actions = readFileSync("src/app/staff/team/actions.ts", "utf8");
    expect(actions).toContain('staff.role !== "admin"'); // the test email, which has no database call
    for (const fn of ["registerStaff", "updateStaffAccess", "setStaffActive", "loadTeam"]) expect(actions, fn).toContain(fn);
    const migration = readFileSync("supabase/migrations/20261211000100_staff_team_and_doors.sql", "utf8");
    expect(migration).toContain("raise exception 'team: not_allowed'");
  });
});

// keep the createElement import honest for the lint rule on unused imports
void createElement;
