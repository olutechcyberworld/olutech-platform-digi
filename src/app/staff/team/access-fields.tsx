import { ACCESS_CHOICES, DOOR_NAMES, LANGUAGES, ROLE_NAMES, accessKey, type AccessItem } from "@/lib/staff/team";
import { DOORS } from "@/lib/brand";

/**
 * The fields shared by the registration form and the edit form. A person is either an admin, or holds the ticked roles in
 * the ticked doors. The ticks are ignored for an admin, so a form that was left ticked does no harm.
 */
export function AccessFields({ idPrefix, isAdmin = false, access = [], languages = ["en"] }: { idPrefix: string; isAdmin?: boolean; access?: readonly AccessItem[]; languages?: readonly string[] }) {
  const has = new Set(access.map(accessKey));
  return (
    <>
      <fieldset className="mt-4">
        <legend className="text-sm font-medium">Kind of access</legend>
        <label className="mt-2 flex items-start gap-2 text-sm"><input type="radio" name="kind" value="staff" defaultChecked={!isAdmin} className="mt-1" /><span>Operator or reviewer, in the doors ticked below</span></label>
        <label className="mt-1 flex items-start gap-2 text-sm"><input type="radio" name="kind" value="admin" defaultChecked={isAdmin} className="mt-1" /><span>Admin: can do everything, in both doors, and manage staff (the ticks below are ignored)</span></label>
      </fieldset>
      <fieldset className="mt-4">
        <legend className="text-sm font-medium">Roles and doors</legend>
        <div className="mt-2 grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
          {DOORS.map((d) => (
            <div key={d.slug}>
              <p className="font-medium">{DOOR_NAMES[d.slug]}</p>
              {(["operator", "reviewer"] as const).map((role) => {
                const item = ACCESS_CHOICES.find((c) => c.role === role && c.door === d.number)!;
                return (
                  <label key={role} className="mt-1 flex items-center gap-2">
                    <input type="checkbox" name="access" value={accessKey(item)} defaultChecked={has.has(accessKey(item))} id={`${idPrefix}-${role}-${d.slug}`} />
                    {ROLE_NAMES[role]}
                  </label>
                );
              })}
            </div>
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
