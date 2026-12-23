# 0030: The Services page loads again

**What it does.** 0029 asked the category table for a column it does not have, so the list could not load. No database change.

**Steps.** `git apply 0030-services-list-fix.patch` (after 0029), then restart `npm run dev`.

**Test.** Open `/staff/services`.

**If something fails.** Send the line the terminal prints and a screenshot.
