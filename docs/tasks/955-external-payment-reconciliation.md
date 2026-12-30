# 955 · Reconcile external payments and corrections

## Tracking

- [Issue #955](https://github.com/Corely-AI/corely/issues/955), part of [Finance Inbox #944](https://github.com/Corely-AI/corely/issues/944).
- Branch `955-external-payment-reconciliation` targets `development` after [payment batch preparation PR #969](https://github.com/Corely-AI/corely/pull/969) merged at `1594ca090`.

## Implementation

The shared batch screen reports settlement from current owner records. Schedule, handoff, initiation, failure, partial settlement, settlement, reversal and reopening have separate states. Workspace-scoped commands authorize and lock each owner and validate the current batch and payment item revisions. Each successful line commits its evidence link, audit and replay receipt. Purchasing and Expenses keep their own payment histories. See the [operator and API guide](../backend/payment-reconciliation.md).

The `finance.payment-batch.handoff-delivered` event established with #952 adds a replay-safe **Sent** state. The optional credit reader exposes the #949 owner-derived credit status when #958 connects the owners on a common base. The isolated test uses a mock credit provider.

## Verification

The Docker API connected to isolated PostgreSQL and Redis and returned 200 for `/health` and 401 for an anonymous request to the reconciliation endpoint. The 38 existing migrations applied on a ticket-local database. PostgreSQL verification used synthetic bills and claims in a mixed workspace and an Expenses-only workspace with Purchasing unavailable. It covered a concurrent direct payment and batch confirmation, mixed outcomes, request replay and duplicate evidence, correction and reversal, and denial of cross-workspace and self-reimbursement actions.

Twenty-one tests passed across payment reconciliation, draft batch reservations, and Expense Claim bookkeeping. The API and Backoffice typechecks and architecture check passed.

The rendered flow uses a synthetic workspace and finance API. The browser does not call email, accounting or bank providers. The PostgreSQL tests use real bill and claim adapters with mocked identity configuration, spend checks, and optional credit status. Live handoff mail and supplier credits await their respective integrations.

After merging development, all 39 migrations applied to the three disposable test databases. Twenty-nine focused checks passed across reconciliation, payment reservations, claim candidate paging and bookkeeping, supplier-name projection, and spend matching. The reconciliation tests exercised the same owner path for scheduling, direct and batch payment races, partial and full settlement, reversal, and a replayed handoff delivery. The packaged Backoffice passed both desktop and phone reconciliation scenarios with synthetic responses.

## UI evidence

- Desktop [open item](955-assets/desktop-open.png) and [mixed outcome](955-assets/desktop-mixed.png), and [reopened](955-assets/desktop-reopened.png)
- Phone [initiated](955-assets/phone-initiated.png), [settled](955-assets/phone-settled.png), and [reversed](955-assets/phone-reversed.png)
