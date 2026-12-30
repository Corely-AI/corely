# External payment reconciliation

Open **Payment reconciliation** on a saved payment batch. The view reads the current Purchasing bill or Expense Claim and shows paid and outstanding amounts by item. A payment recorded on either source screen appears when reconciliation refreshes. The owner keeps the payment reference, date, and full evidence history. From the batch, open the source record for those details.

Use **Record outcome** to queue the results from an external process. A recorded schedule or initiation leaves the outstanding amount due. To confirm payment, enter the actual payment date, transaction reference, payment method and amount in the displayed item currency. Add notes or supporting proof when applicable. Submit the queued outcomes together. Corely validates and records each one independently. Successful items leave the queue. Review errors and retry the unresolved items. A rejected or mismatched item cannot commit payment or a replay receipt.

An authorized operator can reverse existing owner evidence with a reason. The source retains the original payment and correction. The view distinguishes a reversed payment with a restored balance from a source owner that reopened a claim for correction. Posted bills follow the existing Purchasing accounting correction rules. The batch view uses the owner's external settlement rules for new confirmations.

Open **Payment history** to see the owner-recorded method, reference, notes, responsible user, timestamp, corrections and linked evidence. A voided bill or a closed claim is marked with its source outcome. A cancelled batch shows its cancellation reason and keeps readable payment history. Approval, return, rejection and the internal request stay with the native review and source owners.

Supporting files use the Documents payment evidence provider. When configured, Corely accepts a PDF, JPEG or PNG of up to 2 MiB per confirmation. The evidence registration and payment link commit with the owning payment. A retry of the same request reuses the already recorded confirmation and proof. Downloads are scoped to the batch item and its payment record. The evidence upload control appears when the provider is available. Finance can still record payment details when document upload is unavailable. A file-bearing command requires the provider and leaves the payment unrecorded if the proof cannot be linked.

## Access and integration

The API uses `GET` and `POST /finance/payment-batches/:id/reconciliation`. Writes require the current manifest version, a per-line owner/progress revision and `X-Idempotency-Key`. Results describe recording, replay or rejection per line. Each operation uses the same workspace membership and source permissions as payment batch preparation. Claim bookkeepers cannot record their own reimbursements. Owner locks serialize direct and batch evidence changes.

The optional `finance.payment-batch.handoff-delivered` outbox event carries `workspaceId`, `batchId`, `version`, `deliveredAt` and `deliveryId`. Definite handoff delivery is projected by tenant and workspace to show **Sent**. Delivery never changes amounts due. The workflow can also run without an email provider or handoff state.

`PAYMENT_RECONCILIATION_CREDIT_READER` is an optional provider in `PaymentReconciliationModule`. Its `read` method accepts the authorized workspace actor, bill ID and an optional transaction. An integration can supply the Purchasing top-up owner's current `UNRECORDED`, `PARTIAL`, `MATCHED`, `MISMATCHED`, or `REVERSED` credit verification status. A null result means there is no top-up credit status to display. The reconciliation view keeps credit verification separate from payment settlement.

The feature has no bank connector or transfer command. It adds workspace-scoped workflow and replay information to existing extension storage. A code rollback removes the batch reconciliation screen and API. Bills, claims, and accounting keep their existing payment history.
