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
  Both paths reserve the same tenant-local date. The worker suppresses stale
  queued reminders detected at its final revision check. Settlement can still
  race with the subsequent provider call.
- The additive migration requires applying Prisma migrations before releasing
  the updated API and background runtime. Pause affected writes and workers until
  all instances account for credits and reviewed reminder revisions. The
  [operator guide](../backend/invoice-receivables.md#deploy-and-roll-back) describes
  the rollout and rollback sequence.

## PR review follow-up

- Changing invoices discards the settlement draft and isolates in-flight saves.
  Cash and credit allocations are capped at the credit-adjusted balance.
  Paid invoices offer Resend in the overflow menu. Credit approval remains in
  the originating workflow, and the Copilot payment tool accepts cash only.
- A stale reminder review refreshes the balance and resets the editing fields
  to defaults for a fresh review. New delivery attempts retain the same
  correlation tag across retries. The signed webhook asks Resend to retry an
  early matching event while the provider message ID is pending.

## Verification

### Review follow-up

- The settlement retry regression also covers a focused Invoice route remount.
  The same authenticated app session retains pending keys across navigation.
  The PostgreSQL case pauses an older reminder worker and verifies its later
  stop keeps the accepted provider ID available to callbacks.
- The settlement hook's two tests cover invoice navigation and overlapping
  attempts, plus a retry after the balance drops. A deliberate new payment gets
  a fresh key. The existing Focused Invoice desktop and mobile Chrome checks passed.
- All seven receivables integration tests passed against disposable Docker
  PostgreSQL. The added case simulates a failed status write after the provider
  accepts a reminder, settles the invoice, then verifies the delivery callback can
  still update the original delivery without resending.

### PR review rerun

- Migrated a fresh disposable Docker PostgreSQL database with
  `pnpm prisma:migrate` and regenerated Prisma Client. The receivables and
  lifecycle suites passed 15 cases, including paid Resend and early delivery
  callback replay.
- API typecheck and build passed. The focused Invoice web-feature suite passed
  ten cases and Chrome passed both receivables cases at desktop and mobile
  sizes. The desktop test changes the balance mid-review and verifies the old
  amount and edited message cannot be sent.
- Verified the two new translation keys across all ten locale catalogs.
  Repository-wide checks still report existing missing translations and
  Prisma boundary violations. The web-features typecheck reports Cash
  Management and People fixture errors.

### Initial implementation

- Existing invoice unit suite passed 74 tests. The calendar helper passed three
  cases after adding the daylight-saving boundary. Invoice web-feature tests
  passed seven cases.
- The invoice lifecycle PostgreSQL suite passed nine cases. The receivables
  suite passed five cases across the full and targeted cancellation runs.
  Used `pnpm --dir services/api exec vitest run src/modules/invoices/__tests__/invoice-receivables.int.test.ts`
  with `INVOICE_TEST_DATABASE_URL` set to a disposable migrated Docker database.
- `pnpm prisma:generate`, `pnpm prisma:migrate`, API typecheck and
  `pnpm build:api` passed. The checked-in API Dockerfile stopped at a missing
  testkit `tsdown` binary. The local runtime image with the built API,
  current contracts and data packages, and regenerated Prisma reached
  `GET /health` against the same migrated Docker database.
- Changed-source lint, staged formatting, and file length checks passed.
  Repository-wide pre-push checks were bypassed because the existing
  Cash Management and People defects keep web-features typechecking red.
- Chrome passed both focused invoice cases. Run
  `PLAYWRIGHT_CHANNEL=chrome pnpm --dir apps/e2e exec playwright test --config playwright.invoice.config.ts invoice-receivables.spec.ts`.
  The evidence run used an alternate loopback port so it could run alongside
  the other invoice tickets. Browser requests and email-provider results used
  synthetic transport. The VAT payment test locators match the renamed
  settlement action. The full VAT browser suite was outside this run.

## UI/UX evidence

Focused Invoice at `/invoices/invoice-1`, English, synthetic test workspace.
Verified keyboard entry to the settlement dialog, credit reference validation,
the new €232 balance, and review before submitting a reminder. The updated
history showed a queued reminder separately from the earlier delivered email.

- [Balance and delivery on desktop at 1280 × 720](../frontend/images/invoice-receivables/invoice-receivables-desktop.png)
- [Balance and delivery on phone at 390 × 844](../frontend/images/invoice-receivables/invoice-receivables-mobile.png)
- [Approved credit dialog on phone](../frontend/images/invoice-receivables/invoice-credit-mobile.png)
- [Reminder review on desktop](../frontend/images/invoice-receivables/invoice-reminder-desktop.png)
- [Refreshed reminder review after a balance change](../frontend/images/invoice-receivables/invoice-reminder-refresh-desktop.png)
