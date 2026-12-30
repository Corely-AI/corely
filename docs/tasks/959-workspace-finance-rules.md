# #959 Workspace finance rules

## Tracking and outcome

- [Issue #959](https://github.com/Corely-AI/corely/issues/959), [epic #944](https://github.com/Corely-AI/corely/issues/944), [routing #946](https://github.com/Corely-AI/corely/issues/946) and [spend safeguards #948](https://github.com/Corely-AI/corely/issues/948).
- Branch `959-workspace-finance-rules`. Base `development` includes the native handoff from [PR #976](https://github.com/Corely-AI/corely/pull/976) at `d98ae65d`.
- [Draft PR #985](https://github.com/Corely-AI/corely/pull/985) stacks on [Finance follow-ups #984](https://github.com/Corely-AI/corely/pull/984) at `c469e3d` for the existing reminder schedule and delivery.
- [Operator workflow and rollback](../backend/finance-workspace-rules.md).

## Reuse and plan

Finance Inbox keeps scoped rules and action receipts in existing extension storage. The existing Purchasing supplier directory validates references. Purchasing and Expenses emit versioned owner facts after committing their commands. The payment batch owner verifies the current source, exact permissions, reservations and spend holds before draft creation. The native handoff settings provide Finance recipients and language. The notification and background modules deliver internal intents. The reminder scheduler retains its own timing and cancellation rules.

## Verification

Verification uses synthetic workspaces and disposable PostgreSQL on port 6959, the Docker API on 3959 and a local Docker Backoffice bundle on 5959. No payment initiation, email provider, bank connection or AI provider is part of the rule verification.

- Six focused tests cover deterministic matching, per-recipient access checks, a retryable receipt written after a failed owner transaction rolls back, and the reminder owner projection.
- A Docker API and PostgreSQL test covers opposite policies in two workspaces, conflicts and unknown payers in dry run, manager access, policy versioning, stale approvals, actual spend holds, scoped retry and replay, pausing and audit. It also submits real synthetic bill reviews and replays both native due jobs. Each workspace gets one in-app notice to the assigned reviewer. The enabled rule records one successful outcome and the paused policy keeps the regular reminder.
- The same disposable test approves an assigned claim through the Expenses owner and verifies payment-request eligibility, reimbursement and external bill settlement. It checks active and reversed supplier credits, rejects a stale claim revision, filters revoked and review-only recipients, and verifies three single localized notices after replay.
- Two Edge browser tests exercise the operator UI with synthetic HTTP responses. The [desktop dry run](959-assets/desktop-dry-run.png) at 1280 × 1000 shows the matching rule. The [phone action history](959-assets/phone-action-recovery.png) at 390 × 844 shows a held action and its retry control. The tests also check localized loading status, reduced motion, manual review, pause and recovery after retry.
- API typecheck, shared contracts build and Backoffice production build passed.

The development outbox reported the existing `purchasing.bill.review-submit` event's missing consumer. Both due jobs delivered successfully and duplicate due jobs completed without another notice.
