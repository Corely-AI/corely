# Payment batches

Use **Payment batches** from the vendor bills list in Purchasing or claim bookkeeping in Expenses. The page lists outstanding approved obligations from the apps the workspace role can use. Select available items, preview separate subtotals for each currency, and save a draft. A hold, expired revision, or conflicting reservation leaves the other eligible items available for a separate request.

An Expenses bookkeeper can prepare reimbursement lines for other employees. A user with Purchasing read and write access can prepare supplier bill lines. Both types can appear in the same batch when the user has both roles. Company-paid expenses remain in their existing Expenses workflow.

A saved draft keeps the source record references and their revisions. Open a draft from history to inspect changes, reopen it to edit, or cancel it to release the selected items. If the underlying document, approval, spend check, or remaining amount changes, its original draft line becomes stale. Remove the stale line and choose the current record explicitly. A correction can distinguish an earlier amount from the newly outstanding amount because the source continues to own the balance.

## API and ownership

The API uses `/finance/payment-batches` for history, draft creation, and reads. It also exposes candidate pages and preview, reopen, update, and cancellation actions. Draft writes use the normal workspace scope and idempotency header. Purchase bills and claims remain the source of payees, money, due dates, and approval status.

A manifest stores references, source revisions, the operator, and cancellation metadata in workspace extension storage. The reservation index is updated with the manifest, audit entry, and transactional outbox event. The save operation and the downstream `PaymentBatchService.requireCurrent` hook recheck relevant owner details and reserved sources while holding the transaction locks.

Payment approval, Finance handoff, initiation, and settlement are separate workflows. Bank instructions remain with their current owner. The batch and its financial records stay in Corely. AI and Accounting remain optional.

## Finance approval and handoff

Open a saved batch and select **Payment approval and handoff**. A workspace manager configures the primary reviewer, alternate and Finance members. The reviewer can approve, return or reject the submitted version. Approval makes the payment request available in Corely and creates an in-app notification for configured Finance members who can access the underlying records.

Email is optional. When a workspace enables it, an authorized sender previews the recipients and protected Corely links before confirming delivery. A sender can download the request with email disabled. A timeout is reported as uncertain and requires review. Delivery and settlement remain separate.
