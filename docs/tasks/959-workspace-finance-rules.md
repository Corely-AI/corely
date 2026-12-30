# #959 Workspace finance rules

## Tracking and outcome

- [Issue #959](https://github.com/Corely-AI/corely/issues/959), [epic #944](https://github.com/Corely-AI/corely/issues/944), [routing #946](https://github.com/Corely-AI/corely/issues/946) and [spend safeguards #948](https://github.com/Corely-AI/corely/issues/948).
- Branch `959-workspace-finance-rules`. Base `development` includes the native handoff from [PR #976](https://github.com/Corely-AI/corely/pull/976) at `d98ae65d`.
- [Operator workflow and rollback](../backend/finance-workspace-rules.md).

## Reuse and plan

Finance Inbox keeps scoped rules and action receipts in existing extension storage. The existing Purchasing supplier directory validates references. Purchasing and Expenses emit versioned owner facts after committing their commands. The payment batch owner verifies the current source, exact permissions, reservations and spend holds before draft creation. The native handoff settings provide Finance recipients and language. The notification and background modules deliver internal intents. The reminder scheduler retains its own timing and cancellation rules.

## Verification

Verification uses synthetic workspaces and disposable PostgreSQL on port 6959, the Docker API on 3959 and a local Docker Backoffice bundle on 5959. No payment initiation, email provider, bank connection or AI provider is part of the rule verification.

- Five focused tests cover deterministic matching, per-recipient access checks and a retryable receipt written after a failed owner transaction rolls back.
- A Docker API and PostgreSQL test covers opposite policies in two workspaces, conflicts and unknown payers in dry run, manager access, policy versioning, stale approvals, actual spend holds, scoped retry and replay, pausing and audit.
- Two Edge browser tests exercise the operator UI with synthetic HTTP responses. The [desktop dry run](959-assets/desktop-dry-run.png) at 1280 × 1000 shows the matching rule. The [phone action history](959-assets/phone-action-recovery.png) at 390 × 844 shows a held action and its retry control. The tests also check manual review, pause and recovery after retry.
- API typecheck, shared contracts build and Backoffice production build passed.

The rule service can consume an overdue owner event, but the native Finance follow-up scheduler does not publish that event yet. The disposable HTTP test covers the bill approval and draft path. The unit test covers settlement recipient filtering. Dedicated end-to-end runs for claim approvals and payment and credit follow-up are pending.
