# 0027: Services in the menu, and a form builder

**What it does.** "Services" is in the staff side menu. Add a blank service, add questions (including numbers only and choice lists), mark private or required, mark a service unavailable, restore or remove it.

**Steps.** `git apply 0027-form-builder.patch` (after 0026), run `20261226000100_admin_services.sql` in the Supabase SQL editor, then `rm -rf .next`, `npm run check`, `npm run dev`.

**Tests.** Add "Test service". Add one question of each type and save after each. As a test customer open `/services/test-service`; try letters in a numbers question, a missing required answer, and a renamed `.txt` file in an upload (it must be refused). Remove the service.

**If something fails.** Send the exact error text or a screenshot.

**Not yet.** Reordering questions, adding sections, editing the choices of an existing question (remove and add it again).

**Upload safety.** Only PDF, JPEG and PNG, checked by their first bytes and size, stored privately and downloaded as attachments. There is no virus scan, and a file is not inspected beyond its signature. Open customer files only on an up-to-date computer with antivirus.
