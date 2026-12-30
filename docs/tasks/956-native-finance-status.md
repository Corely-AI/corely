# 956 · Manage Finance statuses and payment evidence in Corely

[Issue #956](https://github.com/Corely-AI/corely/issues/956) is part of [Finance Inbox #944](https://github.com/Corely-AI/corely/issues/944). Branch `956-native-finance-status` targets `development` after [reconciliation PR #974](https://github.com/Corely-AI/corely/pull/974) merged at `54a0daf74`.

## Native workflow

Finance records an external payment in the existing reconciliation form with its date, currency, amount, reference, method, and optional note. The owner payment history displays those details and the recorder, timestamp, and reversal reason when available. The direct Expense Claim form also records and displays an optional payment method. Closed owner records identify the owning outcome. A cancelled batch shows its cancellation reason and keeps prior evidence visible.

[Native handoff PR #976](https://github.com/Corely-AI/corely/pull/976) owns review approval, return, rejection, withdrawal, and the internal payment request. [Issue #953](https://github.com/Corely-AI/corely/issues/953) owns private file storage and the evidence adapter. This branch uses its shared Documents port. An installed adapter enables the optional payment proof control and links the proof to the immutable owner payment or reimbursement. The batch actor must be able to read the owner and its linked file for every signed download. With no adapter, manual confirmation still works. The file control stays hidden and the API rejects a request carrying a file before recording payment.

The [operator and API guide](../backend/payment-reconciliation.md) describes the supported transitions, authorization, retries and rollback behavior. This work reuses the owner histories, ext storage, transactional audit and outbox. It requires no database migration or provider configuration for payment recording.

The shared Documents port optionally cleans up each staged upload attempt after the reconciliation transaction settles. The Documents adapter determines whether the attempt has a persisted file before deleting it. A cleanup failure leaves the recorded or rejected payment result intact.

## Verification

- The staged-file follow-up passed all seven reconciliation tests on disposable PostgreSQL. The scoped Documents fake observed registration and attachment before cleanup, rollback and commit from outside the transaction, and no new upload on replay. A synthetic cleanup failure preserved both the original owner rejection and the successful payment. The suite also exercised manual confirmation with no Documents adapter.
- The follow-up passed API typecheck and build, the architecture check, Prettier, and ESLint on the changed production files. The packaged Docker API without the Documents adapter returned 200 from `/health` and 401 to anonymous reconciliation and evidence requests.
- 24 tests passed against disposable PostgreSQL across payment reconciliation, batch reservations and Expense Claim bookkeeping. A 30-second per-test allowance accommodated shared host load. The new cases cover the missing Documents adapter, owner method and note persistence, an atomic proof association using a scoped fake Documents port, replay, guarded downloads, and voided versus cancelled status.
- The targeted signed download HTTP test passed with `Cache-Control: no-store`. The API and Backoffice typechecks and contracts and API builds passed. The Docker API booted without the Documents evidence adapter, returned 200 from `/health`, and returned 401 to anonymous requests for reconciliation and payment evidence.
- Two browser scenarios passed on Chromium at 1440 × 900 desktop and 390 × 844 phone. The synthetic reconciliation fixture covers method, notes, proof controls, payment history, mixed outcomes, partial and full payment, reversal and cancellation. The browser fixture returns simulated file metadata. The actual #953 storage adapter requires both branches on a common base.
- The attachment follow-up passed both viewport scenarios. After switching away from confirmation and back, the empty file chooser sent no attachment. A file still selected at confirmation was sent and displayed in history.
- The direct Expense Claim bookkeeping browser scenario passed at 1280 × 720, including selecting a bank transfer, reading its reference and method in history, and exporting each payment line once.

On the merged development base, all 39 migrations applied to the disposable databases and 27 focused PostgreSQL checks passed. The packaged API started with the shared Documents binding and local storage. Health returned 200, and anonymous reconciliation, Documents, and evidence downloads returned 401. The desktop and phone reconciliation scenarios and the direct claim bookkeeping scenario passed on packaged Backoffice. The desktop case also revisits the Finance Register in the same workspace session, where a partial payment shows the remaining balance and the updated payment status.

## UI evidence

- Desktop [confirmation form](956-assets/desktop-confirmation-form.png), [payment history](956-assets/desktop-evidence-history.png), [failure](956-assets/desktop-failed.png), and [cancelled batch](956-assets/desktop-cancelled.png)
- Phone [payment history](956-assets/phone-evidence-history.png) and [reversed evidence](956-assets/phone-reversed.png)
- Direct Expense Claim [method and partial payment history](956-assets/desktop-direct-claim.png)
