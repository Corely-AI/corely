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
export copies the stored PDF and never queues generation. When an intact old PDF
lacks a renderer checksum, the export preserves its bytes and identifies the
weaker legacy provenance. Missing, corrupt, or unsupported content returns a
download error and leaves the record untouched. The stored PDF limit is 15 MiB.

## What to review

The ZIP contains:

- `invoice.pdf`, the exact stored PDF bytes.
- `invoice-manifest.json`, schema version 1. It contains invoice and correction
  references, issue date, canceled status, lines, and the committed tax
  breakdown in integer cents. Keep the manifest and PDF together.

Compare the invoice number, issuer, recipient, supply details, and amounts on
the PDF with the original billing record and the manifest. A canceled original
or linked correction may require a separate accounting adjustment. The ZIP
does not change receivables. Store each accepted ZIP and any rejection report
with the original billing records.

The original's SHA-256 identifies the PDF bytes. `VERIFIED_AT_RENDER` means
the archive matched the checksum saved by the renderer. `CAPTURED_AT_EXPORT`
means an older linked PDF passed a structure and size check and was hashed
when it was exported. Neither verifies the PDF's printed fields against the
manifest. The package source version covers the stored issuance data and PDF
digest. A changed document or cancellation yields a different source version.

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
