import { authorizeDownload } from "@/lib/documents/db";
import { contentDisposition } from "@/lib/files/names";
import { createSupabaseStorage } from "@/lib/files/storage";
import { getStaffContext } from "@/lib/staff/context";
import { staffErrorMessage } from "@/lib/staff/messages";
import { StaffDbError } from "@/lib/staff/payments-db";
import { createAdminClient } from "@/lib/supabase/admin";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

/**
 * A staff download of a customer's or a deliverable file. The database authorises it and writes the audit row before this
 * route reads the file, so there is no download without an audit row. The file is sent as an attachment, never shown in the page.
 */
export async function GET(_request: Request, context: { params: Promise<{ documentId: string }> }) {
  const { documentId } = await context.params;
  if (!UUID.test(documentId)) return new Response("Not found.", { status: 404, headers });

  const { supabase, state } = await getStaffContext();
  if (state.state !== "ready") return new Response("Sign in as staff, with two-step verification, to download files.", { status: 401, headers });

  let file: { path: string; filename: string; mime: string };
  try {
    file = await authorizeDownload(supabase, documentId);
  } catch (error) {
    const key = error instanceof StaffDbError ? error.key : null;
    return new Response(staffErrorMessage(key), { status: key === "workflow.not_your_ticket" ? 403 : 404, headers });
  }

  try {
    const bytes = await createSupabaseStorage(createAdminClient()).get(file.path);
    return new Response(bytes as BodyInit, {
      status: 200,
      headers: { ...headers, "Content-Type": file.mime, "Content-Disposition": contentDisposition(file.filename), "Content-Length": String(bytes.length) },
    });
  } catch {
    return new Response("The file could not be read from storage.", { status: 502, headers });
  }
}
