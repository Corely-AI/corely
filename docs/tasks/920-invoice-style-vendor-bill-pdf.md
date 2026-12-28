# 920 Vendor bill PDF and supplier receipt

[Issue #920](https://github.com/Corely-AI/corely/issues/920) is delivered on
`920-invoice-style-vendor-bill-pdf`, targeting `development` in
[PR #921](https://github.com/Corely-AI/corely/pull/921).

## Follow-up

- The Backoffice PDF labels the buyer, shows saved supplier contact details under the supplier
  name, and includes each line amount and the currency and balance in the header. Voided bills
  omit the balance and payment instructions.
- Purchasing queues a receipt in the same transaction that saves the submission. The receipt
  contains an HTML table and a plain-text summary. The existing background sender delivers it to
  the original invitation recipient. It uses a stable email idempotency key and masks account
  identifiers. The submitted original stays linked to the bill.
- Requests and receipts set the display name to the buyer workspace's legal or display name
  followed by **via Corely**. Receipts already queued without a name use **Corely**. Resend uses
  the configured mailbox for both messages.
- The additive purchase-order migration distinguishes a blank price from a deliberately entered
  zero so that the supplier form can show each correctly. Existing prices retain their meaning.
- A compatible outbox worker can reclaim a receipt that an older worker marked unhandled.
  Receipt retries stop after 23 hours, within the provider's idempotency window.

## Verification

- The six supplier invoice integration tests passed against Docker PostgreSQL after applying
  the existing Prisma migrations. The receipt test checks one queued event for concurrent
  submissions, tenant scope, the recipient, submitted totals, escaping, and account masking.
  Delivery uses a fake email sender.
- Previewed the [receipt](920-assets/supplier-invoice-receipt.png) in Chromium at 680 px and
  checked for horizontal overflow at 390 px with synthetic data.
- The API and Backoffice TypeScript checks passed. The nine Chromium supplier form and PDF checks
  passed across English, German, and Vietnamese on a local Docker Backoffice with mocked API
  transport. The PDF tests covered EUR and whole-dong VND, keyboard activation, and print-only
  output. The [standard](920-assets/vendor-bill-preview.png) and
  [voided](920-assets/void-vendor-bill-preview.png) A4 exports use synthetic data.
- Checked that the 42-line export kept all lines, repeated the table heading, and kept the bank
  details with the payment instructions.
- Four Resend transport tests checked the serialized From field with synthetic addresses. The
  supplier invoice integration tests also checked the display name on invitations and receipts.
  No live email was sent during validation.
