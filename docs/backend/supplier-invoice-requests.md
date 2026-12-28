# Supplier invoice requests

Open an approved purchase order in Purchasing. Select **Send invoice request** and review the recipient, subject and message. The recipient comes from the supplier's primary email. The order shows the email status and links to the vendor bill once the supplier submits it.

The supplier opens a private link in the email. It expires after 14 days. The form prefills the supplier name, the invitation email, and any saved billing address and VAT ID. The supplier can edit those details for this bill and can leave the VAT ID blank. The billing address uses a single-line input. The supplier enters invoice and due dates, any optional service period, line items and declared VAT. They attach the original invoice (PDF, JPEG, PNG or supported XML, up to 10 MiB) and supply payment instructions for an IBAN, local bank account or another method.

Purchase order lines are suggestions. The buyer can leave the unit cost blank when creating an order. The supplier enters the price for those lines and can edit any other suggested price. If an order line has no description, the supplier adds one before submitting.

For an IBAN or local bank transfer, the supplier can also enter the bank name. The saved bill and PDF show the bank name with the other payment instructions when supplied.

The buyer reviews the resulting draft, supplier submission and original under **Purchasing → Vendor bills**. **Export PDF** shows the buyer's company details, the saved bill amounts and the payment instructions. The supplier's billing details and declared totals are available in Backoffice. A discrepancy warning appears on the bill and in the PDF when the supplier's total differs. Finance reconciles differences and verifies new or changed payment instructions before transferring funds outside Corely.

For voided bills, the PDF omits payment instructions and the amount due. A supplier-submitted draft stays linked to the supplier and purchase order on the request. If another submission already won, the form tells the supplier when their changes were not saved.

The email composer uses its own send endpoint and delivery event so an older API or sender cannot substitute the default invitation. If an older sender rejects the event, the restored API shows the delivery as failed and the buyer can resend it. Composed requests require the supplier details and original invoice, including across rollback. The supplier can retry the same link after the current API and form are restored, provided the link is still valid.

If the link expires or the email fails to send, the buyer can send a new link. This replaces the previous link. A submitted request always points to the same draft. The link only grants access to its request, so suppliers should treat it as a credential.

## Deployment

- Apply the supplier invoice request and supplier invoice payment details migrations before releasing the updated Backoffice and API.
- Release the API before the Backoffice when enabling the optional bank name field. Existing supplier submissions require no backfill.
- Set `WEB_BASE_URL` to the Backoffice origin. The email opens `/supplier/invoice-request` on that origin.
- Delivery uses the existing API-hosted outbox and Resend configuration.
- Links use the API's configured `JWT_SECRET` with a separate signing context. Rotating that secret invalidates existing links.
