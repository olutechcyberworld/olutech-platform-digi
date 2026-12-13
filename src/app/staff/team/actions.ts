"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { StaffActionState } from "@/components/staff/action-form";
import { getEmailProvider } from "@/lib/email";
import { getPublicEnv } from "@/lib/env/public";
import { requireStaff } from "@/lib/staff/context";
import { staffErrorMessage } from "@/lib/staff/messages";
import { StaffDbError } from "@/lib/staff/payments-db";
import { loadTeam, noteWelcome, registerStaff, setStaffActive, updateStaffAccess } from "@/lib/staff/team-db";
import { parseStaffId, parseTeamForm } from "@/lib/staff/team-forms";
import { sendStaffEmail, sendTestEmail, type MailOutcome } from "@/lib/staff/team-mail";

// Each action asks the database, which refuses anyone who is not an admin signed in with two-step verification. The
// screens only decide what to show.

const refusal = (error: unknown): StaffActionState => ({ status: "error", message: staffErrorMessage(error instanceof StaffDbError ? error.key : null) });

const raw = (formData: FormData) => ({
  fullName: formData.get("fullName"), email: formData.get("email"), kind: formData.get("kind"),
  access: formData.getAll("access"), languages: formData.getAll("languages"),
});

/** `?mail=sent` or `?mail=failed&code=...` for the banner. The code is a short provider code, never a message. */
const mailQuery = (outcome: MailOutcome) => (outcome.status === "sent" ? "mail=sent" : `mail=failed&code=${encodeURIComponent(outcome.error)}`);

export async function registerStaffAction(_previous: StaffActionState, formData: FormData): Promise<StaffActionState> {
  const { supabase } = await requireStaff();
  const parsed = parseTeamForm(raw(formData), { needEmail: true });
  if (!parsed.ok) return { status: "error", message: parsed.message };
  let person;
  try {
    person = await registerStaff(supabase, parsed.value);
  } catch (error) {
    return refusal(error);
  }
  const outcome = await sendStaffEmail(getEmailProvider, "registered", { ...person, siteUrl: getPublicEnv().NEXT_PUBLIC_SITE_URL });
  await noteWelcome(supabase, person.id, outcome.status === "sent", outcome.status === "sent" ? undefined : outcome.error);
  revalidatePath("/staff/team");
  redirect(`/staff/team?done=registered&${mailQuery(outcome)}`);
}

export async function updateStaffAction(_previous: StaffActionState, formData: FormData): Promise<StaffActionState> {
  const { supabase } = await requireStaff();
  const id = parseStaffId(formData.get("staffId"));
  if (!id.ok) return { status: "error", message: id.message };
  const parsed = parseTeamForm(raw(formData), { needEmail: false });
  if (!parsed.ok) return { status: "error", message: parsed.message };
  let person;
  try {
    person = await updateStaffAccess(supabase, id.value, parsed.value);
  } catch (error) {
    return refusal(error);
  }
  let query = "done=updated";
  if (person.accessChanged) {
    const outcome = await sendStaffEmail(getEmailProvider, "changed", { ...person, siteUrl: getPublicEnv().NEXT_PUBLIC_SITE_URL });
    await noteWelcome(supabase, person.id, outcome.status === "sent", outcome.status === "sent" ? undefined : outcome.error);
    query += `&${mailQuery(outcome)}`;
  }
  if (person.released > 0) query += `&released=${person.released}`;
  revalidatePath("/staff/team");
  redirect(`/staff/team?${query}`);
}

export async function setActiveAction(_previous: StaffActionState, formData: FormData): Promise<StaffActionState> {
  const { supabase } = await requireStaff();
  const id = parseStaffId(formData.get("staffId"));
  if (!id.ok) return { status: "error", message: id.message };
  // Only an explicit "true" or "false" is accepted. A missing or odd value must never be read as "deactivate".
  const wanted = formData.get("active");
  if (wanted !== "true" && wanted !== "false") return { status: "error", message: staffErrorMessage("staff_set_active.invalid_request") };
  const active = wanted === "true";
  let released = 0;
  try {
    released = (await setStaffActive(supabase, id.value, active)).released;
  } catch (error) {
    return refusal(error);
  }
  revalidatePath("/staff/team");
  redirect(`/staff/team?done=${active ? "activated" : "deactivated"}${released > 0 ? `&released=${released}` : ""}`);
}

/** Sends the welcome email again, with the person's current access. */
export async function resendWelcomeAction(_previous: StaffActionState, formData: FormData): Promise<StaffActionState> {
  const { supabase } = await requireStaff();
  const id = parseStaffId(formData.get("staffId"));
  if (!id.ok) return { status: "error", message: id.message };
  let person;
  try {
    person = (await loadTeam(supabase)).find((m) => m.id === id.value);
  } catch (error) {
    return refusal(error);
  }
  if (!person) return { status: "error", message: staffErrorMessage("staff_update.not_found") };
  const outcome = await sendStaffEmail(getEmailProvider, "registered", {
    fullName: person.fullName ?? person.email, email: person.email, isAdmin: person.isAdmin, access: person.access, siteUrl: getPublicEnv().NEXT_PUBLIC_SITE_URL,
  });
  await noteWelcome(supabase, person.id, outcome.status === "sent", outcome.status === "sent" ? undefined : outcome.error);
  revalidatePath("/staff/team");
  redirect(`/staff/team?done=resent&${mailQuery(outcome)}`);
}

/** Sends a test email to the admin's own address, to check the email service. */
export async function sendTestEmailAction(_previous: StaffActionState, _formData: FormData): Promise<StaffActionState> {
  void _formData;
  const { staff } = await requireStaff();
  if (staff.role !== "admin") return { status: "error", message: staffErrorMessage("team.not_allowed") };
  const outcome = await sendTestEmail(getEmailProvider, staff.email, getPublicEnv().NEXT_PUBLIC_SITE_URL);
  redirect(`/staff/team?done=test&${mailQuery(outcome)}${outcome.provider ? `&via=${encodeURIComponent(outcome.provider)}` : ""}`);
}
