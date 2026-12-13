import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { DOORS, DOOR_NUMBERS, doorByNumber, doorBySlug } from "@/lib/brand";
import { createMemoryProvider } from "@/lib/email/memory";
import { staffErrorKey, staffErrorMessage } from "@/lib/staff/messages";
import { StaffDbError } from "@/lib/staff/payments-db";
import { ACCESS_CHOICES, accessKey, accessLabel, doorName, sortAccess } from "@/lib/staff/team";
import { loadMyAccess, loadTeam, noteWelcome, registerStaff, setStaffActive, updateStaffAccess } from "@/lib/staff/team-db";
import { parseStaffId, parseTeamForm } from "@/lib/staff/team-forms";
import { sendStaffEmail, sendTestEmail } from "@/lib/staff/team-mail";
import { composeStaffEmail, composeTestEmail } from "@/lib/staff/welcome-email";

const migration = readFileSync("supabase/migrations/20261211000100_staff_team_and_doors.sql", "utf8");
const ID = "11111111-1111-4111-8111-111111111111";

describe("the doors", () => {
  it("are the two the database allows, numbered as services.door is", () => {
    expect(DOORS.map((d) => [d.number, d.slug, d.href])).toEqual([[1, "cafe", "/cafe"], [2, "research", "/research"]]);
    expect(DOOR_NUMBERS).toEqual([1, 2]);
    // The migration allows exactly these door numbers for assignments, and the older catalogue column allows 1 to 3 (3 is reserved).
    expect(migration).toMatch(/door\s+smallint not null check \(door in \(1, 2\)\)/);
    expect(readFileSync("supabase/migrations/20261126000100_staff_and_catalogue.sql", "utf8")).toMatch(/door\s+smallint not null default 1 check \(door in \(1, 2, 3\)\)/);
  });
  it("are found by slug and by number, and nothing else is a door", () => {
    expect(doorBySlug("cafe")?.number).toBe(1);
    expect(doorByNumber(2)?.slug).toBe("research");
    expect(doorBySlug("design")).toBeNull();
    expect(doorByNumber(3)).toBeNull();
  });
});

describe("roles and doors vocabulary", () => {
  it("offers every role in every door, and labels them for people", () => {
    expect(ACCESS_CHOICES.map(accessKey)).toEqual(["operator:1", "reviewer:1", "operator:2", "reviewer:2"]);
    expect(accessLabel({ role: "operator", door: 1 })).toBe("Operator, Digital cyber cafe");
    expect(doorName(2)).toBe("Assisted research support");
    expect(doorName(9)).toBe("Door 9");
    expect(sortAccess([{ role: "reviewer", door: 2 }, { role: "operator", door: 2 }, { role: "operator", door: 1 }]).map(accessKey)).toEqual(["operator:1", "operator:2", "reviewer:2"]);
  });
});

describe("the team form", () => {
  const base = { fullName: "  Ngozi   Eze ", email: " New@Example.TEST ", kind: "staff", access: ["operator:2", "reviewer:1", "operator:2"], languages: ["yo", "en", "yo"] };
  it("tidies a good registration", () => {
    expect(parseTeamForm(base, { needEmail: true })).toEqual({
      ok: true, value: { fullName: "Ngozi Eze", email: "new@example.test", isAdmin: false, access: [{ role: "operator", door: 2 }, { role: "reviewer", door: 1 }], languages: ["yo", "en"] },
    });
  });
  it("refuses a bad name, address, kind or empty access, with a message", () => {
    for (const [patch, message] of [
      [{ fullName: "A" }, /full name/], [{ fullName: "x".repeat(101) }, /full name/], [{ email: "nobody" }, /email address/], [{ email: "" }, /email address/],
      [{ kind: "owner" }, /admin or staff/], [{ kind: null }, /admin or staff/], [{ access: [] }, /at least one role/], [{ access: ["admin:1", "operator:3", 5 as never] }, /at least one role/],
    ] as const) {
      const r = parseTeamForm({ ...base, ...patch } as Parameters<typeof parseTeamForm>[0], { needEmail: true });
      expect(r.ok).toBe(false);
      expect(!r.ok && r.message).toMatch(message);
    }
  });
  it("ignores roles for an admin and defaults the language to English", () => {
    const r = parseTeamForm({ ...base, kind: "admin", languages: ["fr"] }, { needEmail: true });
    expect(r).toMatchObject({ ok: true, value: { isAdmin: true, access: [], languages: ["en"] } });
  });
  it("does not ask for an address when editing, because an address is never changed", () => {
    expect(parseTeamForm({ ...base, email: undefined }, { needEmail: false })).toMatchObject({ ok: true, value: { email: "" } });
  });
  it("accepts only a real person id", () => {
    expect(parseStaffId(ID)).toEqual({ ok: true, value: ID });
    for (const v of [null, "", "abc", ID + "0", "../../x"]) expect(parseStaffId(v).ok).toBe(false);
  });
});

describe("the welcome email", () => {
  const siteUrl = "https://digitalhub.example.com/";
  const mail = (over: Partial<Parameters<typeof composeStaffEmail>[1]> = {}, kind: "registered" | "changed" = "registered") =>
    composeStaffEmail(kind, { fullName: "Ngozi Eze", email: "ngozi@example.test", isAdmin: false, access: [{ role: "operator", door: 1 }], siteUrl, ...over });

  it("greets by first name, says what the person holds and how to sign in, with the staff sign-in address", () => {
    const m = mail();
    expect(m.text).toContain("Hello Ngozi,");
    expect(m.text).toContain("- Operator, Digital cyber cafe.");
    expect(m.text).toContain("https://digitalhub.example.com/staff/signin");
    expect(m.text).toContain("ngozi@example.test");
    expect(m.text).toMatch(/authenticator/i);
    expect(m.text).toContain("Any other Google account is refused.");
    expect(m.subject).toMatch(/added to the Olutech Cyberworld DigitalHub staff/);
  });
  it("describes a cafe operator's work step by step, and says nothing about research", () => {
    const t = mail().text;
    for (const s of ["Payments.", "Work.", "Send to customer", "deletion task", "folder named only by the request reference"]) expect(t).toContain(s);
    expect(t).not.toMatch(/no research service is open/);
  });
  it("tells a research operator plainly that no research service is open yet", () => {
    const t = mail({ access: [{ role: "operator", door: 2 }] }).text;
    expect(t).toContain("no research service is open yet");
    expect(t).not.toContain("1. Payments.");
  });
  it("tells a reviewer plainly that there is nothing to review yet", () => {
    const t = mail({ access: [{ role: "reviewer", door: 1 }] }).text;
    expect(t).toContain("as reviewer");
    expect(t).toContain("nothing to review yet");
  });
  it("lists every role of a person who holds several", () => {
    const t = mail({ access: [{ role: "reviewer", door: 2 }, { role: "operator", door: 1 }, { role: "operator", door: 2 }] }).text;
    for (const s of ["- Operator, Digital cyber cafe.", "- Operator, Assisted research support.", "- Reviewer, Assisted research support."]) expect(t).toContain(s);
  });
  it("tells an admin about Team and refunds, and lists no doors", () => {
    const t = mail({ isAdmin: true, access: [] }).text;
    expect(t).toContain("Admin. You can do everything");
    expect(t).toContain("Team: register staff");
    expect(t).toContain("Refunds: only an admin");
  });
  it("says an access change is a change, and uses a different subject", () => {
    const m = mail({}, "changed");
    expect(m.subject).toMatch(/has changed/);
    expect(m.text).toContain("An admin has changed what you may do");
    expect(m.text).toContain("What you now hold");
  });
  it("carries no secret, no sign-in link and no em dash, and escapes the html", () => {
    const m = mail({ fullName: "<b>Eve</b> \"X\"", email: "e@example.test" });
    expect(m.html).not.toContain("<b>Eve</b>");
    expect(m.html).toContain("&lt;b&gt;Eve&lt;/b&gt;");
    for (const body of [m.text, m.html]) { expect(body).not.toMatch(/token|password|otp=|code=/i); expect(body).not.toContain("\u2014"); }
    expect(m.text.match(/https?:\/\/\S+/g)).toEqual(["https://digitalhub.example.com/staff/signin"]);
  });
  it("makes the test email short and harmless", () => {
    const m = composeTestEmail({ siteUrl });
    expect(m.subject).toMatch(/Test email/);
    expect(m.text).toContain("Nothing needs to be done");
  });
});

describe("sending staff emails", () => {
  const person = { fullName: "Ngozi Eze", email: "ngozi@example.test", isAdmin: false, access: [{ role: "operator" as const, door: 1 as const }], siteUrl: "https://d.example.com" };
  it("sends one message to the person only, with a fresh key each time", async () => {
    const p = createMemoryProvider();
    expect(await sendStaffEmail(() => p, "registered", person)).toEqual({ status: "sent" });
    await sendStaffEmail(() => p, "registered", person);
    expect(p.sent.map((m) => m.to)).toEqual(["ngozi@example.test", "ngozi@example.test"]);
    expect(p.sent[0].idempotencyKey).not.toBe(p.sent[1].idempotencyKey);
    expect(p.sent[0].attachments).toBeUndefined();
  });
  it("reports a provider failure by its code, a missing configuration, and a thrown error, never a message", async () => {
    const failing = { name: "x", send: async () => ({ ok: false as const, retryable: false, error: "resend:invalid_from" }) };
    expect(await sendStaffEmail(() => failing, "registered", person)).toEqual({ status: "failed", error: "resend:invalid_from" });
    expect(await sendStaffEmail(() => { throw new Error("secret detail"); }, "registered", person)).toEqual({ status: "failed", error: "email_not_configured" });
    const throwing = { name: "x", send: async () => { throw new Error("ngozi@example.test failed"); } };
    expect(await sendStaffEmail(() => throwing, "registered", person)).toEqual({ status: "failed", error: "send_exception" });
  });
  it("sends the test email to the one address given and names the provider", async () => {
    const p = createMemoryProvider();
    expect(await sendTestEmail(() => p, "me@example.test", "https://d.example.com")).toMatchObject({ status: "sent", provider: p.name });
    expect(p.sent.map((m) => m.to)).toEqual(["me@example.test"]);
    expect(await sendTestEmail(() => { throw new Error("x"); }, "me@example.test", "https://d.example.com")).toEqual({ status: "failed", error: "email_not_configured" });
  });
});

function fakeSupabase(handlers: Record<string, (args: Record<string, unknown>) => { data?: unknown; error?: { code?: string; message: string } }>) {
  const calls: { fn: string; args: Record<string, unknown> | undefined }[] = [];
  const client = { rpc: async (fn: string, args?: Record<string, unknown>) => { calls.push({ fn, args }); const r = handlers[fn](args ?? {}); return { data: r.data ?? null, error: r.error ?? null }; } };
  return { client: client as never, calls };
}

describe("the team database wrappers", () => {
  it("read the list into people, with their access", async () => {
    const { client } = fakeSupabase({ staff_team: () => ({ data: [{
      out_staff_id: ID, out_email: "a@b.test", out_full_name: "Ada", out_is_admin: false, out_active: true, out_has_signed_in: true, out_languages: ["en"],
      out_access: [{ role: "operator", door: 1 }], out_welcome_sent_at: null, out_welcome_error: "resend:x", out_created_at: "2026-12-11T00:00:00Z", out_is_self: false,
    }] }) });
    expect(await loadTeam(client)).toEqual([{ id: ID, email: "a@b.test", fullName: "Ada", isAdmin: false, active: true, hasSignedIn: true, languages: ["en"], access: [{ role: "operator", door: 1 }], welcomeSentAt: null, welcomeError: "resend:x", createdAt: "2026-12-11T00:00:00Z", isSelf: false }]);
  });
  it("refuse a registration answer that names a door that does not exist", async () => {
    const { client } = fakeSupabase({ staff_register: () => ({ data: [{ out_staff_id: ID, out_email: "a@b.test", out_full_name: "Ada", out_is_admin: false, out_access: [{ role: "operator", door: 3 }], out_languages: ["en"] }] }) });
    await expect(registerStaff(client, { fullName: "Ada", email: "a@b.test", isAdmin: false, access: [{ role: "operator", door: 1 }], languages: ["en"] })).rejects.toThrow();
  });
  it("refuse a row of the wrong shape, such as a door that does not exist", async () => {
    const { client } = fakeSupabase({ staff_team: () => ({ data: [{ out_staff_id: ID, out_access: [{ role: "operator", door: 3 }] }] }) });
    await expect(loadTeam(client)).rejects.toThrow();
  });
  it("send the arguments the database functions declare, and return what they return", async () => {
    const { client, calls } = fakeSupabase({
      staff_register: () => ({ data: [{ out_staff_id: ID, out_email: "a@b.test", out_full_name: "Ada Obi", out_is_admin: false, out_access: [{ role: "operator", door: 2 }], out_languages: ["en"] }] }),
      staff_update_access: () => ({ data: [{ out_staff_id: ID, out_email: "a@b.test", out_full_name: "Ada Obi", out_is_admin: false, out_access: [], out_languages: ["en"], out_access_changed: true, out_released: 2 }] }),
      staff_set_active: () => ({ data: [{ out_staff_id: ID, out_email: "a@b.test", out_full_name: null, out_active: false, out_released: 1 }] }),
      staff_note_welcome: () => ({}), staff_my_access: () => ({ data: [{ out_role: "reviewer", out_door: 2 }] }),
    });
    const input = { fullName: "Ada Obi", email: "a@b.test", isAdmin: false, access: [{ role: "operator" as const, door: 2 as const }], languages: ["en"] };
    expect((await registerStaff(client, input)).id).toBe(ID);
    // What the database returns is what is used afterwards, not what was typed: it lowercases and tidies the address.
    const tidied = fakeSupabase({ staff_register: () => ({ data: [{ out_staff_id: ID, out_email: "ada@b.test", out_full_name: "Ada Obi", out_is_admin: false, out_access: [{ role: "operator", door: 2 }], out_languages: ["en"] }] }) });
    expect((await registerStaff(tidied.client, { ...input, email: "ADA@B.TEST" })).email).toBe("ada@b.test");
    expect(await updateStaffAccess(client, ID, input)).toMatchObject({ accessChanged: true, released: 2 });
    expect(await setStaffActive(client, ID, false)).toEqual({ released: 1 });
    await noteWelcome(client, ID, false, "resend:x");
    expect(await loadMyAccess(client)).toEqual([{ role: "reviewer", door: 2 }]);
    // The argument names are the ones the migration declares.
    for (const c of calls) for (const key of Object.keys(c.args ?? {})) expect(migration, `${c.fn}(${key})`).toContain(key);
    expect(calls.find((c) => c.fn === "staff_register")!.args).toEqual({ p_email: "a@b.test", p_full_name: "Ada Obi", p_is_admin: false, p_access: [{ role: "operator", door: 2 }], p_languages: ["en"] });
  });
  it("turn a database refusal into a staff message key, and log only the code, never the message", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { client } = fakeSupabase({ staff_register: () => ({ error: { code: "P0001", message: "staff_register: already_registered Ada Obi ada@b.test" } }) });
    const error = await registerStaff(client, { fullName: "Ada Obi", email: "ada@b.test", isAdmin: false, access: [{ role: "operator", door: 1 }], languages: ["en"] }).catch((e) => e);
    expect(error).toBeInstanceOf(StaffDbError);
    expect(error.key).toBe("staff_register.already_registered");
    expect(JSON.stringify(spy.mock.calls)).not.toContain("ada@b.test");
    spy.mockRestore();
  });
  it("never lets a failed note about an email stop anything", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { client } = fakeSupabase({ staff_note_welcome: () => ({ error: { code: "XX", message: "boom" } }) });
    await expect(noteWelcome(client, ID, true)).resolves.toBeUndefined();
  });
});

describe("staff messages for the new functions", () => {
  it("has a message for every refusal the migration can raise, and none is the generic text", () => {
    const raised = [...migration.matchAll(/raise exception '((?:team|staff_register|staff_update|staff_set_active|staff_note_welcome|workflow|confirm_payment|reopen_payment|confirm_topup): [a-z_]+)'/g)].map((m) => m[1]);
    expect(new Set(raised).size).toBeGreaterThan(20);
    const generic = staffErrorMessage(null);
    for (const message of new Set(raised)) {
      const key = staffErrorKey(message);
      expect(key, message).not.toBeNull();
      expect(staffErrorMessage(key), message).not.toBe(generic);
    }
  });
});

/** Latest definition of every function across all migrations, by name. */
function latestDefinitions(): Map<string, { file: string; body: string }> {
  const defs = new Map<string, { file: string; body: string }>();
  for (const file of readdirSync("supabase/migrations").filter((f) => f.endsWith(".sql")).sort()) {
    const text = readFileSync(`supabase/migrations/${file}`, "utf8");
    for (const m of text.matchAll(/create (?:or replace )?function public\.([a-z_0-9]+)\(/g)) {
      const open = text.indexOf("$$", m.index);
      const close = text.indexOf("$$", open + 2);
      defs.set(m[1], { file, body: text.slice(m.index, close + 2) });
    }
  }
  return defs;
}

describe("the door lock covers every function that checks ownership", () => {
  const defs = latestDefinitions();
  const owned = [...defs].filter(([, d]) => d.body.includes("not_your_ticket"));

  it("finds the eleven functions that check who owns a ticket", () => {
    expect(owned.map(([n]) => n).sort()).toEqual(["attest_deletion", "authorize_file_download", "begin_delivery", "confirm_payment", "confirm_topup", "register_deliverable", "remove_deliverable", "reopen_payment", "staff_ticket_detail"].sort());
  });
  it("gives each of them a door check straight after the ownership check, so a new function that copies the pattern is caught", () => {
    for (const [name, d] of owned) {
      expect(d.file, name).toBe("20261211000100_staff_team_and_doors.sql");
      const lines = d.body.split("\n");
      const i = lines.findIndex((l) => l.includes("not_your_ticket"));
      expect(lines[i + 1], name).toMatch(/staff_serves_door\(public\.ticket_door\(/);
      expect(lines[i + 1], name).toMatch(/wrong_door/);
    }
  });
  it("filters both queues by door", () => {
    expect(defs.get("staff_work_queue")!.body).toContain("public.staff_serves_door(s.door)");
    expect(defs.get("staff_payment_queue")!.body).toContain("public.staff_serves_door(sx.door)");
    expect(defs.get("staff_ticket_access")!.body).toContain("public.staff_serves_door(public.ticket_door(p_ticket_id))");
  });
  it("keeps the door helpers and the admin functions closed to browser roles", () => {
    for (const name of ["ticket_door", "staff_serves_door", "require_team_admin", "team_parse_access", "team_clean_languages", "team_release_work"]) {
      expect(migration, name).toMatch(new RegExp(`revoke all on function public\\.${name}\\([^)]*\\) from public, anon, authenticated;`));
    }
    for (const name of ["staff_team", "staff_register", "staff_update_access", "staff_set_active", "staff_note_welcome", "staff_my_access"]) {
      expect(migration, name).toMatch(new RegExp(`revoke all on function public\\.${name}\\([^)]*\\) from public, anon;`));
      expect(migration, name).toMatch(new RegExp(`grant execute on function public\\.${name}\\([^)]*\\) to authenticated;`));
    }
  });
});
