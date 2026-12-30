# Duplicate spend and payment holds

Workspace-owned supplier bills, employee claims, and imported or directly uploaded receipt drafts share a spend check. Purchasing checks direct and routed bill approval and external scheduling. Expense Claims checks approval. Expenses checks receipt submission. Payment preparation can call the same check in the transaction that reserves the payable record.

The check compares approved bills and claims, submitted receipts, and prior claim submissions with active reimbursements in the same workspace. Identical originals are matched by the Documents digest, including uploads registered before the digest field was populated. Supplier identity, normalized invoice reference, matching currency and precise amounts around the same date can flag re-encoded evidence for review. A recurring bill with a different reference and date remains eligible. A workspace transaction lock ensures that concurrent approvals or submissions cannot both pass before either owner commits.

The review panel shows generic reasons and preserves the confidentiality of claimant identities, private document links, and bank details. Reviewers with the owning record's access can document clearance for plausible duplicates and discrepancies or confirm supplier instructions through a trusted channel. An identical original, a rejected record, or missing required evidence needs correction or rejection. Approving a bill does not update supplier banking information.

Clearance is tied to the source and matching evidence revision. A material edit or new conflicting record requires another review. The actor, reason, and revision are recorded with audit. Reviewing or clearing a hold does not settle a payment or record an accounting entry.

For a held receipt draft, the claimant can save corrections and request review of the saved draft. The request makes the receipt visible in the authorized review inbox with redacted details. The claimant can submit the expense after an authorized reviewer clears the hold.

## Integration

Use `SpendSafetyService.assertClear(source, scope, tx)` after authorizing and locking the source in its owner. Keep its transition in the same transaction. The internal read-only `inspect` method is available for previews. Owner controllers authenticate and authorize before exposing an inspection or allowing clearance.

The shared check does not assign a workspace to tenant-wide historical vendor bills or ordinary expenses that have no workspace-owned receipt. Existing paths for those records remain available. No database migration or external provider is required.
