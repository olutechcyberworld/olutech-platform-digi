# Digital Hub Platform: Session Handover 7

Olutech Digital Cafe. Written 23 December 2026. Migration filenames carry dates up to 28 December; these only fix their order. Where this differs from earlier handovers, this wins.

## State
Patches 0018 to 0031 were delivered in this session. GitHub `main` was last seen at `a0afc0e`, which holds up to 0023. Apply 0024 to 0031 in order, run the SQL file each guide names (20261223 to 20261228), then commit and push. The owner reported running the builder locally; the Services list failed after 0029 and 0030 fixes it (not yet confirmed). Nothing is deployed and no service is open to customers.

## Owner decisions
- The catalogue, price list and Service Schedule dated 20 December supersede earlier documents; all their services at launch, NERD first.
- NERD ₦10,000 in four lines (₦2,520, ₦4,750, ₦2,500, ₦230), no express. Olutech states it is an accredited centre.
- Delivery by email or platform, never WhatsApp. Refunds are net of bank charges and stamp duty. 24/7; standard 24 hours.
- One admin may publish. Customers may edit until staff take the request. Business mail: support@olutechworld.com.
- Public pages do not name hosting, database or email providers. Paystack later; it needs the live site and privacy policy.

## Not built
Deployment guide; cafe page wording against the catalogue; refund for a paid request that cannot be completed; refund deductions and overpayment refunds; download from the platform; image or Excel deliverables; variable official fees and percentage charges; PIN delivery and one-time secrets; express sorted to the top of the queue; show-if questions, answer-based charges, and editing retention days or turnaround in the builder; virus scanning, deeper file checks, photo location data, submission rate limits; Paystack.

## Points raised and still open
- NERD: a reproduced advisory says centres may not charge network or expedite fees; the ₦230 line should be checked against the centre agreement.
- NIN and BVN: no licence evidence yet for ArewaGate or Gooverify. No automatic connection until there is.
- Privacy, terms and Schedule pages have had no legal review.
- CVs and letters: the Schedule says 14 days; services made in the builder use 7.

## Next session
1. Confirm 0024 to 0031 are applied and pushed, and clone `main`.
2. Collect screenshots of the Services screens and the first service the owner builds.
3. Hardening (uploads and rate limits), the refund gap, then the deployment guide and trial deployment.

## Working notes
Commit after each patch before building the next (0022 once carried 0021 by mistake). The class for inputs is `field`. Admin screens are not run against a real database in tests; check column names.
