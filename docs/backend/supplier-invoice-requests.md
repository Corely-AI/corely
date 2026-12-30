# Supplier invoice requests

Open an approved purchase order in Purchasing. Select **Send invoice request** and review the recipient, subject and message. The recipient comes from the supplier's primary email. The order shows the email status and links to the vendor bill once the supplier submits it.

The supplier opens a private link in the email. It expires after 14 days. The form prefills the supplier name, the invitation email, and any saved billing address and VAT ID. The supplier can edit those details for this bill and can leave the VAT ID blank. The billing address uses a single-line input. The supplier enters invoice and due dates, any optional service period, line items and declared VAT. They supply payment instructions for an IBAN, local bank account or another method. The original invoice is optional. The form accepts PDF, JPEG, PNG and supported invoice XML up to 10 MiB and explains any rejection beside the upload field. The supplier can replace or remove a rejected attachment.

Purchase order lines are suggestions. The buyer can leave the unit cost blank when creating an order. The supplier enters the price for those lines and can edit any other suggested price. If an order line has no description, the supplier adds one before submitting.

Enter prices and VAT without thousands separators, with up to two decimal places. The total including declared VAT is capped at 2 billion VND for VND orders and 20 million in the order currency for other currencies. The API derives the currency from the linked purchase order. When a VND draft requires the expanded money columns, the API deployment must have wide-money writes enabled.

For an IBAN or local bank transfer, the supplier can also enter the bank name. The saved bill and PDF show the bank name with the other payment instructions when supplied.

The next request prefills editable billing details from the latest bill submitted before the link was issued for the same supplier, workspace, and invitation email. Bank details come from the latest eligible bill in the new order's currency. If the supplier's primary email changes, the form uses the supplier profile defaults. Invoice fields, attachments, payment references, and free-form payment instructions are entered for each invoice.

The buyer reviews the resulting draft, supplier submission and original under **Purchasing → Vendor bills**. **Export PDF** shows the buyer's company details, the saved bill amounts and the payment instructions. The supplier's billing details and declared totals are available in Backoffice. A discrepancy warning appears on the bill and in the PDF when the supplier's total differs. Finance reconciles differences and verifies new or changed payment instructions before transferring funds outside Corely.

For voided bills, the PDF omits payment instructions and the amount due. A supplier-submitted draft stays linked to the supplier and purchase order on the request. If another submission already won, the form tells the supplier when their changes were not saved.

The email composer uses its own send endpoint and delivery event so an older API or sender cannot substitute the default invitation. If an older sender rejects the event, the restored API shows the delivery as failed and the buyer can resend it. Composed requests require supplier details. If the deployment rolls back to an API that requires an attachment, the supplier can retry the same link after the current API and form are restored, provided the link is still valid.

If the link expires or the email fails to send, the buyer can send a new link. This replaces the previous link. A submitted request always points to the same draft. The link only grants access to its request, so suppliers should treat it as a credential.

## Deployment

- Apply the supplier invoice request and supplier invoice payment details migrations before releasing the updated Backoffice and API.
- Apply the optional-original migration before releasing the API for attachment-free submissions. Release the API before the Backoffice form.
- Follow the [wide-money rollout](../tasks/664-vnd-money.md#pilot-rollout-and-recovery) before enabling writes into expanded amount columns.
- Release the API before the Backoffice when enabling the optional bank name field. Existing supplier submissions require no backfill.
- Set `WEB_BASE_URL` to the Backoffice origin. The email opens `/supplier/invoice-request` on that origin.
- Delivery uses the existing API-hosted outbox and Resend configuration.
- Links use the API's configured `JWT_SECRET` with a separate signing context. Rotating that secret invalidates existing links.

## Supplier balance top-ups

Open a workspace vendor bill in Purchasing and use **Purchase purpose** to confirm an ordinary invoice or a supplier balance top-up. A workspace manager can set a default for that supplier in the same section. Confirm the purpose on each bill when a workspace sets a supplier default. An unclassified bill for a supplier without a workspace default follows the legacy approval flow. Select the ordinary purpose to override the supplier default. Material bill edits require a fresh confirmation.

For a top-up, enter the supplier source reference and describe the supporting evidence. The bill's normal attachment and approval controls still apply. Purchasing reserves the reference within the supplier and workspace. Approval also reserves the printed bill number for the same top-up. Correct the purpose or reference while the bill is a draft. An unpaid voided bill releases its reserved references. A voided bill with settlement history keeps the references reserved.

After approval, **External payment** and **Supplier credit** show separate balances. Use **Record supplier credit** to enter the amount, currency, precision, date, supplier credit reference, and supporting evidence. Purchasing shows partial matches and amounts or currencies that need review. An unresolved credit remains visible after external payment. Use **Reverse credit evidence** with a reason when a record needs correction. Existing payment history stays intact, and the original evidence remains in the credit history.

The source of the payable is the vendor bill. Supplier usage after the prepayment follows the existing expense or purchasing process. Each workspace maintains its own supplier defaults and credit evidence.

## Recurring purchase orders

Open **Purchasing → Purchase Orders → Recurring purchase orders** to set a workspace's supplier, recurrence, time zone, active dates, invoice due offset, currency, and expected lines. Weekly schedules repeat on the original weekday. Monthly, quarterly, and yearly schedules use the original day of the month and use the last valid date in shorter months. The schedule runs at local noon. Blank unit prices represent variable-price items, while zero is a confirmed price.

A schedule produces one draft purchase order per period. An authorized buyer approves it and uses the existing invoice request form to confirm and send the first invitation. The recurring schedule never approves an order automatically. If reminders are authorized for the previewed supplier email, they begin after the invitation was delivered and the invoice is due. They stop when the request is submitted or canceled, the link expires, the recipient changes, or the schedule or its author's access no longer permits sending. The configured count is a maximum within the current link's validity period.

Use **Pause** to stop future generation and reminders. **Resume** authorizes future execution again. When you pause or change reminder settings, previous reminder jobs are retired. **Skip next period** skips one scheduled draft while preserving reminders on already-invited orders. **End schedule** permanently stops generation and reminders. It remains available when the last period is generated or skipped and existing orders could still send reminders. These controls preserve historical orders and submissions.

When you change the recurrence dates, frequency, or time zone, Corely recalculates the next period using the new settings and keeps previously generated periods intact.

Scheduled orders appear only in their owning workspace. On supplier submission the vendor bill details flag unexpected lines, missing lines, quantity changes, and prices beyond the configured tolerance. Variable-price lines still flag missing or changed quantities. A buyer continues reviewing the bill through Purchasing.

Apply the compatible database migration before enabling the code. Schedules are opt-in. To disable a schedule, pause or end it in Purchasing and retain the generated order and document history.
