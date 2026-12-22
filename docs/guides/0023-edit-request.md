# 0023: Edit a request, and the 11-digit NIN

**What it does.** A customer can change their answers until a staff member takes the request. Private answers are entered again. The price cannot change. NIN accepts exactly 11 digits. Uploaded files are changed on the request page as before.

**Steps.** `git apply 0023-edit-request.patch`, run `20261222000100_edit_request.sql` in the Supabase SQL editor, then `rm -rf .next`, `npm run check`, `npm run dev`.

**Tests.** Submit a test NERD request. Press "Edit my details", change a field, review and submit, and check the staff view. Try a NIN with 10 digits and with a letter. Confirm the payment as staff, then check that the edit link has gone.

**If something fails.** Send the exact error text.
