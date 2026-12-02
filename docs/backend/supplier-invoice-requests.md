# Supplier invoice requests

Open an approved purchase order in Purchasing. If the supplier has a primary email address, select **Send invoice request**. The order shows the email status and links to the vendor bill once the supplier submits it.

The supplier opens a private sign-in link in the email. It expires after 14 days. The supplier can see the order reference and use its lines as a starting point for the invoice. They enter the invoice number, invoice date, due date, and line items. The buyer reviews the resulting draft under **Purchasing → Vendor bills** before approving or posting it.

If the link expires or the email fails to send, the buyer can send a new link. This replaces the previous link. A submitted request always points to the same draft. The link only grants access to its request, so suppliers should treat it as a credential.

## Deployment

- Apply the supplier invoice request migration before releasing the updated Backoffice and API.
- Set `WEB_BASE_URL` to the Backoffice origin. The email opens `/supplier/invoice-request` on that origin.
- Delivery uses the existing API-hosted outbox and Resend configuration.
- Links use the API's configured `JWT_SECRET` with a separate signing context. Rotating that secret invalidates existing links.
