import "server-only";
import { getSensitiveCodec } from "@/lib/crypto/config";
import { createAdminClient } from "@/lib/supabase/admin";
import { createSupabaseRequestDb } from "./supabase-db";
import { submitServiceRequest, type SubmitInput } from "./submit";

export type { SubmitInput, SubmitResult, RejectCode } from "./submit";

/**
 * Server code only. Call it from a server action after the customer is signed in and their customer id is known.
 * It never trusts the browser: answers are validated, priced and encrypted here.
 */
export function submitRequestForCustomer(input: SubmitInput) {
  return submitServiceRequest({ db: createSupabaseRequestDb(createAdminClient()), codec: getSensitiveCodec() }, input);
}
