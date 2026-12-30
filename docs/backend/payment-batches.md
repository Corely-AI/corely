# Payment batches

Use **Payment batches** from the vendor bills list in Purchasing or claim bookkeeping in Expenses. The page lists outstanding approved obligations from the apps the workspace role can use. Select available items, preview separate subtotals for each currency, and save a draft. A hold, expired revision, or conflicting reservation leaves the other eligible items available for a separate request.

An Expenses bookkeeper can prepare reimbursement lines for other employees. A user with Purchasing read and write access can prepare supplier bill lines. Both types can appear in the same batch when the user has both roles. Company-paid expenses remain in their existing Expenses workflow.

A saved draft keeps the source record references and their revisions. Open a draft from history to inspect changes, reopen it to edit, or cancel it to release the selected items. An underlying change can make the original line stale, put it on hold, or make it ineligible. Remove the original line and explicitly select the current record once it is eligible. A correction can distinguish an earlier amount from the newly outstanding amount because the source continues to own the balance.

## API and ownership

The API uses `/finance/payment-batches` for history, draft creation, and reads. It also exposes candidate pages and preview, reopen, update, and cancellation actions. Draft writes use the normal workspace scope and idempotency header. A retry applies the original write once and returns the current batch under current permissions, including changes to eligibility. Purchase bills and claims remain the source of payees, money, due dates, and approval status.

A manifest stores references, source revisions, the operator, and cancellation metadata in workspace extension storage. The reservation index is updated with the manifest, audit entry, and transactional outbox event. The save operation and the downstream `PaymentBatchService.requireCurrent` hook recheck relevant owner details and reserved sources while holding the transaction locks.

Payment approval, Finance handoff, initiation, and settlement are separate workflows. Bank instructions remain with their current owner. The batch and its financial records stay in Corely. AI and Accounting remain optional.

## Finance approval and handoff

Open a saved batch and select **Payment approval and handoff**. A workspace manager configures the primary reviewer, alternate and Finance members. Each approve, return, reject or withdraw action must include the `reviewId` from the current handoff view along with the batch version. Resubmission creates a new review identity, so an action from an earlier review returns a conflict even when the batch version stays the same.

Approval makes the payment request available in Corely and creates one in-app notification for the configured Finance members who can access every source in the batch. If nobody qualifies, Corely keeps the review pending so the workspace manager can update the Finance audience. The notification opens the approved review version, even after the batch advances. Opening the request applies the owner access checks again. Earlier versions show review and delivery history without actions for the current batch.

Email is optional. When a workspace enables it, an authorized sender previews the recipients and protected Corely links before confirming delivery. A sender can download the request with email disabled. A timeout is reported as uncertain and requires review. Delivery and settlement remain separate.
