# Supplier invoice requests

Open an approved purchase order in Purchasing. Select **Send invoice request** and review the recipient, subject and message. The recipient comes from the supplier's primary email. The order shows the email status and links to the vendor bill once the supplier submits it.

The supplier opens a private link in the email. It expires after 14 days. The form prefills the supplier name and billing email, which the supplier can edit for this bill. The supplier adds their billing address, an optional VAT ID, invoice and due dates, optional service period, line items and any declared VAT. They attach the original invoice (PDF, JPEG, PNG or supported XML, up to 10 MiB) and supply payment instructions for an IBAN, local bank account or another method.

The buyer reviews the resulting draft and original under **Purchasing → Vendor bills**. **Export PDF** shows the buyer's company name, email and address from the workspace profile, followed by the bill, supplier submission and payment instructions. Supplier-declared VAT and totals remain visible alongside the recorded bill amounts. Finance reconciles any differences and independently verifies new or changed payment instructions before transferring funds outside Corely.

The PDF identifies voided bills. Requests sent with the email composer require the supplier details and the original invoice before the app links a draft. If the API is rolled back, an older form cannot complete those requests. The supplier can retry the same link after the current API and form are restored, provided the link is still valid.

If the link expires or the email fails to send, the buyer can send a new link. This replaces the previous link. A submitted request always points to the same draft. The link only grants access to its request, so suppliers should treat it as a credential.

## Deployment

- Apply the supplier invoice request and supplier invoice payment details migrations before releasing the updated Backoffice and API.
- Set `WEB_BASE_URL` to the Backoffice origin. The email opens `/supplier/invoice-request` on that origin.
- Delivery uses the existing API-hosted outbox and Resend configuration.
- Links use the API's configured `JWT_SECRET` with a separate signing context. Rotating that secret invalidates existing links.
