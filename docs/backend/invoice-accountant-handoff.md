# Invoice packages for a German accountant

Use **More actions → Download for accountant** from the issued invoice detail
in Backoffice or the focused Invoice client. Corely prepares one private ZIP
for a German accountant to review manually. Send it through the accountant's
approved channel after checking the files.

## Supported records

The package covers EUR invoices issued by a German business to a German
recipient. Both billing countries must be present in the issuance record.
The tax snapshot must reconcile to the invoice lines and show German standard
VAT rounded per line or the German small-business exemption. Issued originals remain
downloadable after cancellation and are marked as canceled in the manifest.
A linked correction includes the original invoice ID.

Download the issued PDF first if Corely has not generated it yet. The accountant
export copies the stored PDF. An intact legacy PDF can be packaged with its
legacy provenance identified. Missing, corrupt, or unsupported content returns a
download error and leaves the record untouched. The PDF limit is 15 MiB.

## What to review

The ZIP contains:

- `invoice.pdf`, the exact stored PDF bytes.
- `invoice-manifest.json`, schema version 1. It contains invoice and correction
  references, issue date, canceled status, lines, and the committed tax
  breakdown in integer cents. Keep the manifest and PDF together. When a
  time-billing line's quantity and unit price yield a different amount under the
  current rounding formula, the line includes `calculatedNetAmountCents`. The
  committed amount remains in `invoice.tax.lines`. Review the difference against
  the issued PDF.

Compare the invoice number, issuer, recipient, supply details, and amounts on
the PDF with the original billing record and the manifest. A canceled original
or linked correction may require a separate accounting adjustment. The ZIP
does not change receivables. Store each accepted ZIP and any rejection report
with the original billing records.

The original's SHA-256 identifies the PDF bytes. `VERIFIED_AT_RENDER` means
the archive matched the renderer's checksum and the PDF was published for that
invoice ID, number, and issuance time. `CAPTURED_AT_EXPORT` identifies an older,
unversioned linked PDF that passed structure and size checks. A legacy file has
no recorded issuance association. For both, review the PDF's printed fields
against the manifest. The package source version covers the stored issuance
data and PDF digest. A changed document or cancellation yields a different
source version.

## Format and acceptance

Version 1 is a PDF and JSON review package. The BMF's guidance classifies a
plain PDF as a _sonstige Rechnung_. Customer delivery and any structured
e-invoicing requirement depend on the transaction, recipient, and applicable
rules. This package does not include a structured e-invoice or a DATEV import.
See [BMF e-invoicing guidance](https://www.bundesfinanzministerium.de/Content/DE/FAQ/e-rechnung.html)
and [§ 14 UStG](https://www.gesetze-im-internet.de/ustg_1980/__14.html).

The technical checks cover format, source totals, and PDF integrity. A qualified
accountant must still review the sample package and confirm the intake and
retention process for the intended recipient. Record their acceptance and
any required adjustments on [#356](https://github.com/Corely-AI/corely/issues/356).
See [§ 14b UStG](https://www.gesetze-im-internet.de/ustg_1980/__14b.html).

## API access and error records

`GET /invoices/:invoiceId/accountant-export` uses the current workspace,
invoice read permission, and PDF capability. The optional `format` query accepts
`zip`. The private download returns a ZIP on success and an HTTP problem with
an error code on failure. Keep the reported code with a support request when
reviewing a rejected handoff. A failed request returns no partial ZIP.
The storage reader stops when a stream exceeds the recorded PDF size. An API
instance can prepare four archives concurrently and returns HTTP 429 when its
slots are busy. Retry when an export finishes.

## Rollout, rollback and PDF recovery

Pause PDF rendering and drain existing render jobs before enabling the new
workers and accountant downloads. All workers that can render the same invoice
must use the new publisher. It gives each distinct render its own object key and
commits the file key, size, checksum, and ready status together. Earlier workers
can overwrite a published object at its current key.

On rollback, keep earlier workers away from versioned PDFs. Disable PDF
generation and forced regeneration on earlier workers while those documents are
reachable, or retain a compatible PDF worker. Keep the versioned and legacy
objects with the original billing records.

A superseded publication is retried using the current document generation. If
another attempt already made the document ready, the retry keeps that PDF.
An interrupted or superseded render may leave an unpublished object, and a
successful regeneration leaves the previous object in storage. Keep prior
versions used for customer delivery, accounting, audits, or retention. For an
operator cleanup of known unpublished objects, pause and drain render workers
first, confirm each candidate is unreferenced by file metadata and retention
records, and wait for any issued download links to expire. Apply the storage
retention policy before removing confirmed orphan objects.

For `INVOICE_ACCOUNTANT_PDF_MISMATCH` or `INVOICE_ACCOUNTANT_PDF_UNAVAILABLE`,
check the document, issuance details, and stored original in the current
workspace. Preserve the existing object and any accepted ZIP. If rendering a
replacement is appropriate, an authorized operator can request
`GET /invoices/:invoiceId/pdf?forceRegenerate=true` using the normal private
Invoice authentication and PDF permission. Wait until the document is ready on
a compatible worker, then download the package and reconcile it again. Keep the
replacement separate from previously delivered originals.
