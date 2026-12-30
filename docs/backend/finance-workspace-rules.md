# Workspace finance rules

Open **Workspace finance rules** from the Purchasing or Expenses Finance Inbox. A workspace manager can create, edit or pause rules. The policy starts paused. Each save advances the version and records an audit event. The policy retains previous versions alongside the audit records.

A rule matches the document kind, known payer and a supplier or category. If both references are supplied, both must match. A recognized payer determines the suggested owner. The rule can suggest a category without editing the original or owner record. Unknown, disputed or mixed payers and overlapping active rules go to manual review. A supplier must be present in the existing Purchasing supplier directory.

Use **Dry run** to test the unsaved rules with synthetic document facts. It shows the matching rule and its suggestion without writing records, starting approval or sending notifications. Pause one rule to remove its match while leaving other rules active. Pause the workspace policy to stop rules across that workspace. A save against an obsolete version prompts the operator to reload.

## Native actions

- **Make available for a payment request** checks the existing payment selection and leaves the item available in the Finance payment batches workflow. Corely checks the saved Finance assignment or the initiating user's current access.
- **Prepare a payment batch draft** can reserve an item only through the payment batch owner. The actor must hold the native permission to prepare that source. A Finance user still opens and submits the draft to the existing payment request review. The handoff owner tells the assigned Finance users when their request is approved.
- **Settlement and supplier credit follow-up** uses committed results from Purchasing or Expenses. Recipients and language come from the existing payment handoff settings. Recipient access to the exact owner record is checked before queuing a private in-app notification. Supplier credit is handled separately from the paid balance.
- **Overdue review reminder** verifies the current pending submission and its assigned reviewer when a trusted overdue owner event arrives. Connecting that event to the Finance follow-up scheduler is still pending. The scheduler owns reminder dates, quiet hours, snoozes and cancellation.

The action history records the rule version, source, effect, result and attempt count. A manager with current access to the owner record can see its outcomes and retry a failed action after resolving its reason. The same source event cannot create a second draft or replay a successful notice. A paused or superseded policy, stale record, revoked access, or spend hold blocks the corresponding write. Older approval events do not populate a newly activated policy.

Rules work without AI, bank feeds, cloud spreadsheets or optional email. A company-paid document carries no payment obligation. Purchasing and Expenses continue to own their approvals, payments, credits and manual operations.
