# Guide for patch 0017: remove the door model

*Applies after patch 0016 (the cafe as one site), which must be applied, committed and pushed first. About 40 minutes. This patch changes the live database once, with one file you run in the Supabase SQL editor.*

## 1. What this patch does

The cafe no longer has doors. Patch 0013 had split staff and services by door, one for the cafe and one for research. Research is now a separate platform, so this patch takes the split out.

For staff: a person is an admin, or an operator, or a reviewer, or both operator and reviewer. There is no door to tick. An operator works on requests that are unassigned or assigned to them, and is refused a request that belongs to another operator. An enquiry with no service chosen is simply unassigned, and any operator may take it. The Team page, the staff home line and the welcome email show roles only.

For the database: one new migration, `20261220000100_remove_door_model.sql`. It does four things. It keeps one assignment row per person and role (a person who was operator in both doors keeps one operator row). It drops the door lock functions and redefines the staff functions without the door check. It switches the team functions to a plain list of roles. It drops `services.door`, which needs four public views to be dropped and made again with the same definitions and grants. No customer data, request, payment or file is touched.

Nothing changes for customers.

## 2. What you need to decide

| Question | Claude's proposed answer | Why |
|---|---|---|
| How should the seed file for the CV service be treated, now that `services.door` is gone? | Leave the file you already ran exactly as it is. A new option, `--legacy-door=1`, lets the generator reproduce it for the drift test. | That file is history: your database has already run it, and the migration log records it by name. Editing it would rewrite something already applied. A service made from now on is generated without a door. |
| Should a person who is both operator and reviewer be allowed? | Yes. | The Team form still has two ticks, and a person can hold both. |

A reply of "agreed" accepts both.

## 3. Steps

1. From the project folder, on `main` with patch 0016 committed and nothing else uncommitted, run `git apply 0017-remove-door-model.patch`. You will see no output when it worked.
2. Delete the generated folder: `rm -rf .next`. This patch removes a source file, and stale type files in that folder fail `npm run check` until it is gone.
3. Run `npm run check`. You will see the type check, the lint and the tests pass.
4. Before the database change, write down who holds what. In the Supabase SQL editor for the project "Olutech Cyberworld DigitalHub", run:

   ```sql
   select s.email, s.role as summary_role, a.role, a.door
     from public.staff_users s left join public.staff_assignments a on a.staff_id = s.id
    order by s.email, a.role, a.door;
   ```

   Keep the result (a screenshot is enough). You will see one row per person and role and door.
5. Open `supabase/migrations/20261220000100_remove_door_model.sql`, copy all of it, paste it into the SQL editor and press Run. You will see "Success. No rows returned". It is safe to run twice, so if you are unsure whether it ran, run it again.
6. Run the query from step 4 again but without the door column:

   ```sql
   select s.email, s.role as summary_role, a.role
     from public.staff_users s left join public.staff_assignments a on a.staff_id = s.id
    order by s.email, a.role;
   ```

   You will see each person once for each role they held, whatever the door was. The summary role of every person is unchanged.
7. Run this check. It must return one row with 0:

   ```sql
   select count(*) from information_schema.columns where table_schema = 'public' and column_name = 'door';
   ```

8. Confirm the migration was logged:

   ```sql
   select filename from public.applied_migrations order by filename desc limit 3;
   ```

   You will see `20261220000100_remove_door_model.sql` at the top.

## 4. Tests to carry out

Run `npm run dev` and sign in to the staff area as before.

**T1. The Team page.** Do: open Team. Expect: each person shows roles only ("Operator", "Reviewer", or both), and the registration form shows a Roles group with two ticks and no door names.

**T2. Changing roles.** Do: on a test staff row, open "Change name, access or languages", tick both roles, save. Expect: the page confirms the change. Do: change it to Reviewer only. Expect: the page confirms, and says how many open requests were handed back (none if they held none).

**T3. The staff home line.** Do: open the staff home as an operator (or ask an operator to). Expect: "You hold: Operator." and no mention of doors. As an admin: "You are an admin: you hold every role."

**T4. The welcome email.** Do: on the Team page use the test email button, and send "Resend" to a test staff row. Expect: the email lists "Operator." or "Reviewer." with no door, and says nothing about research.

**T5. The work queue and payments as an operator.** Do: sign in as an operator and open Work and Payments. Expect: they behave as before, and a request assigned to another operator is refused with a message about ownership.

**T6. Services are untouched.** Do: signed in as your test customer, open `/services`. Expect: the CV service is listed as before.

## 5. If something fails

For `git apply`, send the exact words printed and the output of `git status`. For `npm run check`, send the failing test name and the lines under it. If you did not delete `.next`, do that first. For the SQL editor, send the exact error text shown (it names the line of the file). If step 5 fails, nothing is changed: the file runs as one transaction and rolls back. For a screen in T1 to T6, send the test number, what you saw, and a screenshot. Never send a key.

## 6. Decisions recorded

*Settled (19 December 2026).* The work is split into 0016 and 0017. `services.door` is dropped. Roles stay admin, operator and reviewer, with one person able to hold several.

*Assumed, to confirm.* An enquiry with no service is unassigned and open to any operator, as it was before patch 0013. The seed file already run stays untouched and the generator keeps a marked legacy mode for it.

*Not done, and why.* The deployment guide is not rewritten here. It follows once the cafe is confirmed at `cafe.olutechworld.com`, and it must also change the Supabase redirect URLs and the Google sign-in settings. The kit and the brand package are extracted after this patch. The lab adoptions need a gap check first (Handover 5, B6).

## 7. What to do next

Apply the patch, run steps 1 to 8, carry out T1 to T6, then commit and push and reply with the results (exact words if anything failed). After that the next work is the deployment guide for the cafe, then the Cloudflare trial.
