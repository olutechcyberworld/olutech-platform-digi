import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { staffErrorKey } from "./messages";
import { StaffDbError } from "./payments-db";
import type { AccessItem } from "./team";

const id = z.string().uuid();
const access = z.array(z.object({ role: z.enum(["operator", "reviewer"]), door: z.union([z.literal(1), z.literal(2)]) }));

async function rpc(supabase: SupabaseClient, fn: string, args?: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    // Only the code and the function's own reason are kept; a database message can quote a person's name or address.
    console.error("team database call failed", { fn, code: error.code ?? null });
    throw new StaffDbError(staffErrorKey(error.message));
  }
  return data;
}

const teamRow = z.object({
  out_staff_id: id, out_email: z.string(), out_full_name: z.string().nullable(), out_is_admin: z.boolean(), out_active: z.boolean(),
  out_has_signed_in: z.boolean(), out_languages: z.array(z.string()), out_access: access, out_welcome_sent_at: z.string().nullable(),
  out_welcome_error: z.string().nullable(), out_created_at: z.string(), out_is_self: z.boolean(),
});
export type TeamMember = {
  id: string; email: string; fullName: string | null; isAdmin: boolean; active: boolean; hasSignedIn: boolean; languages: string[];
  access: AccessItem[]; welcomeSentAt: string | null; welcomeError: string | null; createdAt: string; isSelf: boolean;
};

export async function loadTeam(supabase: SupabaseClient): Promise<TeamMember[]> {
  const rows = z.array(teamRow).parse((await rpc(supabase, "staff_team")) ?? []);
  return rows.map((r) => ({
    id: r.out_staff_id, email: r.out_email, fullName: r.out_full_name, isAdmin: r.out_is_admin, active: r.out_active, hasSignedIn: r.out_has_signed_in,
    languages: r.out_languages, access: r.out_access, welcomeSentAt: r.out_welcome_sent_at, welcomeError: r.out_welcome_error, createdAt: r.out_created_at, isSelf: r.out_is_self,
  }));
}

export type TeamInput = { fullName: string; email: string; isAdmin: boolean; access: AccessItem[]; languages: string[] };
export type Registered = { id: string; email: string; fullName: string; isAdmin: boolean; access: AccessItem[]; languages: string[] };

const registered = z.object({ out_staff_id: id, out_email: z.string(), out_full_name: z.string(), out_is_admin: z.boolean(), out_access: access, out_languages: z.array(z.string()) });

export async function registerStaff(supabase: SupabaseClient, input: TeamInput): Promise<Registered> {
  const [row] = z.array(registered).min(1).parse(await rpc(supabase, "staff_register", {
    p_email: input.email, p_full_name: input.fullName, p_is_admin: input.isAdmin, p_access: input.access, p_languages: input.languages,
  }));
  return { id: row.out_staff_id, email: row.out_email, fullName: row.out_full_name, isAdmin: row.out_is_admin, access: row.out_access, languages: row.out_languages };
}

const updated = z.object({
  out_staff_id: id, out_email: z.string(), out_full_name: z.string(), out_is_admin: z.boolean(), out_access: access, out_languages: z.array(z.string()),
  out_access_changed: z.boolean(), out_released: z.number().int().min(0),
});
export type Updated = Registered & { accessChanged: boolean; released: number };

export async function updateStaffAccess(supabase: SupabaseClient, staffId: string, input: Omit<TeamInput, "email">): Promise<Updated> {
  const [row] = z.array(updated).min(1).parse(await rpc(supabase, "staff_update_access", {
    p_staff_id: staffId, p_full_name: input.fullName, p_is_admin: input.isAdmin, p_access: input.access, p_languages: input.languages,
  }));
  return { id: row.out_staff_id, email: row.out_email, fullName: row.out_full_name, isAdmin: row.out_is_admin, access: row.out_access, languages: row.out_languages, accessChanged: row.out_access_changed, released: row.out_released };
}

const activeRow = z.object({ out_staff_id: id, out_email: z.string(), out_full_name: z.string().nullable(), out_active: z.boolean(), out_released: z.number().int().min(0) });
export async function setStaffActive(supabase: SupabaseClient, staffId: string, active: boolean): Promise<{ released: number }> {
  const [row] = z.array(activeRow).min(1).parse(await rpc(supabase, "staff_set_active", { p_staff_id: staffId, p_active: active }));
  return { released: row.out_released };
}

/** Records the result of a welcome email. A failure to record is logged and otherwise ignored: the email has gone either way. */
export async function noteWelcome(supabase: SupabaseClient, staffId: string, ok: boolean, error?: string): Promise<void> {
  try {
    await rpc(supabase, "staff_note_welcome", { p_staff_id: staffId, p_ok: ok, p_error: error ?? null });
  } catch {
    // already logged by rpc()
  }
}

const mine = z.object({ out_role: z.enum(["operator", "reviewer"]), out_door: z.union([z.literal(1), z.literal(2)]) });
export async function loadMyAccess(supabase: SupabaseClient): Promise<AccessItem[]> {
  return z.array(mine).parse((await rpc(supabase, "staff_my_access")) ?? []).map((r) => ({ role: r.out_role, door: r.out_door }));
}
