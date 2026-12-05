import { getSessionUser } from "./session";

/**
 * The signed-in user and their customer profile. Row-level security limits the query to the user's own row, so
 * `customer` is never someone else's. `customer` is null while the profile is still being created after first sign-in.
 */
export async function getCurrentCustomer() {
  const { supabase, user } = await getSessionUser();
  if (!user) return { supabase, user: null, customer: null } as const;
  const { data } = await supabase.from("customers").select("id, is_test, email_verified_at, preferred_language, full_name").maybeSingle();
  return { supabase, user, customer: data };
}
