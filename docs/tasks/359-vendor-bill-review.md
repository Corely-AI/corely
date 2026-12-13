# 359 Route vendor bill review and reconcile balances

[Issue #359](https://github.com/Corely-AI/corely/issues/359) ·
[Bills #296](https://github.com/Corely-AI/corely/issues/296)

`359-vendor-bill-review` targets `358-vendor-bill-suggestions` temporarily so both
features can coexist on the bill detail page before integration. #310 is complete.

## Reuse and scope

An existing Approvals policy assigns one reviewer per workspace. Purchasing owns
the versioned bill and approval transition. Review entries, audit, outbox event
and replay result commit together under the bill lock. The review record uses
Purchasing's workspace-scoped extension storage. The existing BillPayment and
journal links determine balance and accounting evidence. See [the workflow](../backend/vendor-bill-review.md).

A workspace manager can withdraw a pending review with a reason when the original
participants are unavailable. External schedules carry a revision and record
the prior and current references in audit history. Confirmed external payments
can settle an unposted workspace bill and can be corrected from payment history.

## Verification

- Eight Vitest tests passed against fresh Docker PostgreSQL and in the settlement
  aggregate suite. The new flow exercises submit replay, reviewer denial, stale
  revisions, manager withdrawal and rerouting, competing approvals and schedule
  edits, and the overdue balance query. The settlement tests exercise recording
  partial and full external payments and restoring the balance without a journal.
- API and Backoffice type checks and `pnpm arch:check` passed.
- Chromium checks the manager withdrawal reason, scheduled evidence, and
  external payment confirmation in English and German at 1440 × 900 and
  Vietnamese at 390 × 844 using a synthetic API.

## UI review

[Pending review, German desktop](359-assets/pending-de.png) ·
[Manager withdrawal, German desktop](359-assets/manager-withdrawal-de.png) ·
[Scheduled externally, Vietnamese phone](359-assets/scheduled-vi.png) ·
[External payment confirmation, Vietnamese phone](359-assets/external-payment-vi.png)
