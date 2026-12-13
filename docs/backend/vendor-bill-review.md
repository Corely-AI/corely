# Vendor bill review and settlement

In **Purchasing → Settings**, workspace managers can choose an active Approvals
policy by ID. The policy must assign one named reviewer who has Purchasing read
and write access to the workspace. This workflow supports unconditional policies.
It covers workspace-owned bills, including new manual bills in a workspace with
review enabled. Existing tenant-wide bills continue through direct approval.

On a saved draft, select **Submit for review**. The assigned reviewer can approve,
return for correction, or reject it. A return or rejection requires a reason. The
bill records each submission and outcome. When a submitted draft changes, the
submitter or reviewer can withdraw the submission and send the current version.
A workspace manager with Purchasing access can also withdraw it with a reason,
for example when the original participants have left. Resubmission uses the
current review route.

**Outstanding** and **Overdue** show approved, posted, and partially paid bills
with a positive balance. The overdue view compares the due date to the viewer's
calendar date. A manager can record a planned date and reference from an external
payment process. Schedule changes keep the previous and current reference in
the audit history. If someone else changes the schedule while the form is open,
reopen it to review the current entry.

On an approved, unposted workspace bill, select **Confirm external payment** to
record a completed payment using its confirmation reference. A partial payment
reduces the outstanding balance. An incorrect confirmation can be corrected
from the payment history, which restores the amount due and retains the original
record. Posted bills and verified whole-đồng pilot bills use their existing
accounting workflows. A linked posting journal is shown separately from review
and settlement.

Use the existing [bill correction flow](../tasks/686-vendor-bill-corrections.md)
where supported. Refunds, credit notes and provider payment instructions remain
outside this workflow.
