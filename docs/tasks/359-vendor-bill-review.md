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

## Verification

- Seven Vitest tests passed against fresh Docker PostgreSQL and in the settlement
  aggregate suite. The new flow exercises submit replay, reviewer denial, stale
  revision, return, resubmission, competing approval commands, schedule evidence
  and the overdue balance query. The payment reversal tests exercise balance restoration.
- API and Backoffice type checks and `pnpm arch:check` passed.
- The Chromium review and scheduling journey passed in English and German at
  1440 × 900 and Vietnamese at 390 × 844. It uses a synthetic API and verifies
  the workspace, idempotency key and bill revision on the review command.

## UI review

[Pending review, German desktop](359-assets/pending-de.png) ·
[Scheduled externally, Vietnamese phone](359-assets/scheduled-vi.png)
