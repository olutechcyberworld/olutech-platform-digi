import { ACCESS_CHOICES, LANGUAGES, accessKey, sortAccess, type AccessItem } from "./team";

export type TeamForm = { fullName: string; email: string; isAdmin: boolean; access: AccessItem[]; languages: string[] };
export type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

const clean = (v: FormDataEntryValue | null | undefined): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

/**
 * Reads the registration form, or the edit form (which has no email: an address is never changed, because it is the
 * identity the person signs in with). Everything is checked again by the database; this gives a clear message first.
 * `access` is a list of "role:door" values from the checkboxes. For an admin the roles are ignored, because an admin
 * holds every role and the database refuses an admin who is also given doors.
 */
export function parseTeamForm(
  raw: { fullName: FormDataEntryValue | null; email?: FormDataEntryValue | null; kind: FormDataEntryValue | null; access: FormDataEntryValue[]; languages: FormDataEntryValue[] },
  opts: { needEmail: boolean },
): Parsed<TeamForm> {
  const fullName = clean(raw.fullName);
  if (fullName.length < 2 || fullName.length > 100) return { ok: false, message: "Enter the person's full name (2 to 100 characters)." };

  let email = "";
  if (opts.needEmail) {
    email = clean(raw.email).toLowerCase();
    if (email.length > 254 || !EMAIL.test(email)) return { ok: false, message: "That does not look like an email address." };
  }

  if (raw.kind !== "admin" && raw.kind !== "staff") return { ok: false, message: "Choose whether the person is an admin or staff." };
  const isAdmin = raw.kind === "admin";

  // Only the four offered choices can be picked, because the list below is built from them and not from what was posted.
  const picked = new Set(raw.access.filter((v): v is string => typeof v === "string"));
  const access = isAdmin ? [] : sortAccess(ACCESS_CHOICES.filter((c) => picked.has(accessKey(c))));
  if (!isAdmin && access.length === 0) return { ok: false, message: "Choose at least one role and door, or make the person an admin." };

  const known = new Set<string>(LANGUAGES.map((l) => l.code));
  const languages = [...new Set(raw.languages.filter((v): v is string => typeof v === "string" && known.has(v)))];
  return { ok: true, value: { fullName, email, isAdmin, access, languages: languages.length > 0 ? languages : ["en"] } };
}

export function parseStaffId(value: FormDataEntryValue | null): Parsed<string> {
  const id = typeof value === "string" ? value.trim() : "";
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? { ok: true, value: id } : { ok: false, message: "That did not work. Reload the page and try again." };
}
