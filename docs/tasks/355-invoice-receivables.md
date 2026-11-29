# Issue 355 Invoice delivery, receivables and reminders

## Tracking and outcome

- [Issue #355](https://github.com/Corely-AI/corely/issues/355) under
  [Invoices #295](https://github.com/Corely-AI/corely/issues/295). The maintainer's
  [promotion decision](https://github.com/Corely-AI/corely/issues/295#issuecomment-7259165611)
  approves the remaining work.
- Branch `355-invoice-receivables` targets `development` at `6cc3d2b0a`.
  The base includes [invoice lifecycle #568](https://github.com/Corely-AI/corely/pull/568)
  and [project time #578](https://github.com/Corely-AI/corely/pull/578).
- The scope is customer invoice email history, invoice-local payment receipts,
  evidence of approved credits, and reviewed reminders. See the
  [operator guide](../backend/invoice-receivables.md).

## Reuse and implementation

- The Invoices owner retains payment receipts and records credit adjustments
  separately. Both write with the invoice revision and audit entry in the
  same transaction. Cash receipt retries use the request key. Credits replay
  by reference, which is unique to the workspace.
- The existing delivery table and outbox are committed together. The worker
  uses a stable provider request key, and the signed callback matches the
  recorded recipient before advancing delivery status.
- Reviewed reminders share the existing send dialog and outbox with configured
  automation. They require an overdue balance and retain the reviewed amount.
  Both paths reserve the same tenant-local date, and stale queued reminders
  stop before provider handoff.
- The additive migration requires applying Prisma migrations before releasing
  the updated API and background runtime. Both surfaces share the existing API.
  The default reminder policy uses manual review when no workspace policy was
  explicitly configured. Workspaces with an explicit policy retain automation.

## Verification

Verification results will be recorded from the isolated PostgreSQL and focused Chrome runs.

## UI/UX evidence

Synthetic invoice fixture through the focused Invoice detail route.
