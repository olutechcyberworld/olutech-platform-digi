import { LANGUAGES, ROLE_CHOICES, ROLE_NAMES, type TeamRole } from "@/lib/staff/team";

/**
 * The fields shared by the registration form and the edit form. A person is either an admin, or holds the ticked roles. The
 * ticks are ignored for an admin, so a form that was left ticked does no harm.
 */
export function AccessFields({ idPrefix, isAdmin = false, access = [], languages = ["en"] }: { idPrefix: string; isAdmin?: boolean; access?: readonly TeamRole[]; languages?: readonly string[] }) {
  const has = new Set<TeamRole>(access);
  return (
    <>
      <fieldset className="mt-4">
        <legend className="text-sm font-medium">Kind of access</legend>
        <label className="mt-2 flex items-start gap-2 text-sm"><input type="radio" name="kind" value="staff" defaultChecked={!isAdmin} className="mt-1" /><span>Operator or reviewer, as ticked below</span></label>
        <label className="mt-1 flex items-start gap-2 text-sm"><input type="radio" name="kind" value="admin" defaultChecked={isAdmin} className="mt-1" /><span>Admin: can do everything and manage staff (the ticks below are ignored)</span></label>
      </fieldset>
      <fieldset className="mt-4">
        <legend className="text-sm font-medium">Roles</legend>
        <div className="mt-2 grid gap-y-2 text-sm">
          {ROLE_CHOICES.map((role) => (
            <label key={role} className="flex items-center gap-2">
              <input type="checkbox" name="access" value={role} defaultChecked={has.has(role)} id={`${idPrefix}-${role}`} />
              {ROLE_NAMES[role]}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="mt-4">
        <legend className="text-sm font-medium">Languages spoken</legend>
        <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm">
          {LANGUAGES.map((l) => (
            <label key={l.code} className="flex items-center gap-2"><input type="checkbox" name="languages" value={l.code} defaultChecked={languages.includes(l.code)} />{l.label}</label>
          ))}
        </div>
      </fieldset>
    </>
  );
}
