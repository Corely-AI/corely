# Incoming invoice email

Workspace admins can enable invoice email under **Settings → Workspace** and copy the forwarding address. A message with a PDF and a PNG produces two drafts in **Purchasing → Vendor bills**. The reviewer opens each original, fills in the supplier and invoice details, saves the draft, and can then approve it. The original remains available from the bill after approval.

A Purchasing user with read and write access can also select **Upload supplier invoice** in
**Purchasing → Vendor bills** without configuring a receiving domain. Upload one
PDF, JPEG, PNG, or UTF-8 UBL Invoice or CII XML file up to 10 MiB. XML originals are
preserved for review. Upload checks XML well-formedness and its invoice namespace,
checks that PDFs contain pages, and decodes JPEG and PNG originals up to 25 megapixels.
The same file bytes uploaded again in the same workspace reopen the existing
bill. The original is private, with a timed download link, and edits to captured
bill identifiers, dates and totals are recorded in the audit history.

## Export a bill as PDF

On an individual vendor bill, select **Export PDF** and choose **Save as PDF**
in the browser print dialog. The PDF contains the saved bill details. Use
**Open original** to view the supplier attachment when the bill has one.

## Review suggestions

On a draft, **Read XML fields** reads the supported invoice header paths locally.
For a PDF or image, **Suggest fields with AI** sends the original to the configured
provider when the AI Copilot app is enabled. The reviewer sees the source filename,
the XML path or a model-reported excerpt, and any uncertainty. Choosing a value
fills that field in the draft form. The supplier still comes from Party, and line
amounts still determine the bill total. You can always enter the details yourself.

**Compare invoices** looks for a matching invoice number or the same supplier,
currency, amount basis and total. On an editable imported draft it uses the current
form and calculates the total from its lines. Editing those details clears the
displayed result. The comparison shows the matching fields and leaves the decision
to the reviewer. When the draft already links to a purchase order, the comparison
flags a lower total or a mismatch. A matching total alone does not establish that
the order was fully invoiced or received.

## Provider setup

1. Apply the VendorBill migration before running the updated API.
2. Configure a Resend receiving domain and publish the MX record for that domain. The address uses `invoice+<workspace ID>@<receiving domain>`. Use a dedicated subdomain when the main domain already receives mail elsewhere. On 27 November 2026, `corely.one` had an existing Amazon SES MX record.
3. Register a dedicated Resend webhook for `email.received` at `POST /purchasing/invoice-email/resend` on the API origin.
4. Set `INVOICE_EMAIL_DOMAIN` and store `INVOICE_EMAIL_RESEND_WEBHOOK_SECRET` in the API's secret store. Ensure `RESEND_API_KEY` can retrieve received attachments and the private Documents bucket accepts uploads and can sign downloads.
5. In a test workspace, enable intake and forward a synthetic email with multiple supported files. Confirm the drafts, originals, and editing flow. Replay the same event through Resend and verify the draft count stays the same.

[Resend inbound setup and attachment API](https://resend.com/blog/inbound-emails)

## Delivery and access

Corely accepts PDF, JPEG, and PNG attachments up to 10 MiB each, checks their file signatures, and skips inline images. The signed webhook's recipient maps to an active workspace with intake enabled. Bill and file access use the selected workspace and the existing Purchasing permissions. Original downloads use a private signed URL valid for two minutes. Share the forwarding address with senders you want to allow to create drafts.

An attachment is keyed by workspace, provider message ID, and provider attachment ID. Failed downloads or writes return a retryable webhook error after Corely attempts the remaining files. Replays preserve any drafts already imported or reviewed. Logs identify failed or rejected attachments by provider IDs and reason, without including the message or file contents.

To pause intake for one workspace, disable it in workspace settings. To pause intake globally, disable the receiving webhook or remove `INVOICE_EMAIL_DOMAIN` from the API configuration. Existing drafts and originals remain available.

For an approved purchase order, the [supplier invoice request](./supplier-invoice-requests.md) can also collect payment instructions for the vendor bill PDF.
