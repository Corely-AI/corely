# 948 · Detect duplicate spend and hold risky items across both apps

## Tracking and outcome

- [Issue #948](https://github.com/Corely-AI/corely/issues/948), part of [Finance Inbox #944](https://github.com/Corely-AI/corely/issues/944).
- [Draft PR #964](https://github.com/Corely-AI/corely/pull/964).
- Branch `948-spend-safeguards` targets `development` at `ef112185f`. No prerequisite branch.
- Compare approved or submitted spend within the owning workspace before bill approval, claim approval, receipt submission, or external bill scheduling. An authorized reviewer can clear a plausible duplicate or verification exception with a reason. The check exposes only generic reasons and preserves immutable payment evidence.

## Reuse and design

- Compare records through the existing owners and reuse the receipt comparison rules and private Documents fingerprints.
- Serialize eligibility transitions for the workspace with a transaction advisory lock. Save scoped clearances in owner extension storage and record the actor and outcome through the audit port.
- Use the existing bill review, claim determination, and receipt submission screens. See [Duplicate spend and payment holds](../backend/spend-safety.md).

## Verification

Docker PostgreSQL at the ticket-specific loopback port applied all 38 baseline migrations. This change uses existing extension storage and adds no migration or external service configuration.

- The 44-test focused API run passed. The Docker-backed integration suite verified concurrent approval/submission for the same original, legacy hash lookup, workspace isolation, rejection of stale clearance after a changed beneficiary, reopened claims with active reimbursements, and replay of the same clearance without another audit action.
- Matcher and claim regression tests covered same-file and plausible matches, re-encoded evidence, repeats, and exact conversion across amount scales.
- The API package typecheck, architecture check, and targeted ESLint completed. ESLint reported no errors.
- Two Playwright cases passed on the Docker-hosted Backoffice with synthetic authentication and finance API responses. The bill case covered unavailability, retry, blocked approval and reason-based clearance. The receipt case covered a redacted hold summary and authorized clearance.

## UI evidence

The vendor bill detail review was exercised in English at 1440 × 900 and Vietnamese at 390 × 844. On both viewports the test checked that the page fits horizontally, a hold disables approval, and a documented clearance enables it.

- Desktop [held](948-assets/desktop-held.png) and [cleared](948-assets/desktop-cleared.png)
- Phone [held](948-assets/phone-held.png) and [cleared](948-assets/phone-cleared.png)

## Rollback

Removing the deployment restores the previous approval and scheduling behavior. Existing bill, claim, receipt, and settlement data stay in their owner. Keep clearance and audit history for review; there is no reverse migration.

The review follow-up was verified through four Docker Backoffice browser cases and four disposable PostgreSQL cases. The new reviewer flow protects private draft details while allowing resolution of a submitted plausible duplicate.

- [Desktop receipt clearance](948-assets/receipt-clearance-desktop.png) and [phone receipt clearance](948-assets/receipt-clearance-phone.png).

A later review found that direct posting and settlement could bypass the spend check. The ordinary and Vietnamese Purchasing commands and direct claim reimbursement now check the hold inside their owner transaction before new accounting or payment effects. Seventeen PostgreSQL cases and six focused units passed. The new cases cover direct bill posting, ledger payment, external confirmation and a held claim reimbursement that can be retried after clearance. The Docker API returned 200 from `/health` and rejected an anonymous payment request with 401.

The first review follow-up added regressions for historical reviewer authorization, inactive policy reads, claimant and clearance privacy, and beneficiary verification tied to the prior bill's current evidence. Legacy clearances still apply to their original hold revision. A new beneficiary requires a verification-specific clearance. Historical comparisons read bounded database pages and still examine records after the first page.

The focused checks passed 22 PostgreSQL cases and four matcher cases. The rebuilt Docker API returned 200 from `/health` and 401 to an anonymous hold request. Four English desktop and Vietnamese phone browser cases verified bill approval after clearance, receipt redaction, explanation reset, and keeping Save Draft available while a hold blocks Submit. See the [desktop receipt controls](948-assets/receipt-held-controls-desktop.png) and [phone receipt controls](948-assets/receipt-held-controls-phone.png).

The CodeRabbit follow-up added a claimant action to request review of a saved receipt without creating an expense. It clears stale receipt selections on pagination and keeps a stable revision when the same claim snapshots remain payable after reopening. Purchasing now filters normalized ASCII invoice references in PostgreSQL and checks Unicode references with the existing matcher.

The integration with the mobile capture branch keeps the original fixed-two amount scale for older emailed receipts and records the ISO scale for new edited amounts. The PostgreSQL regression compares a whole-unit bill with both historical and ISO-scale receipts and checks the inbox's displayed amount scale.

The post-integration run passed 23 PostgreSQL cases, four matcher cases and four Docker browser scenarios. The browser checks covered the review request, restricted detail paging, and leaving Submit blocked. See the [rendered request confirmation](948-assets/receipt-review-request-desktop.png).
