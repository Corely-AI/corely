# Finance documents

The Backoffice Finance documents view is available from Purchasing and Expenses. Supplier bills, receipt records, claims and issued invoices link directly to their files. It searches source records while keeping their stored files in the existing Documents module. The source record remains responsible for authorization and for business changes.

## Find and open a document

1. Select the workspace and open **Finance documents**.
2. Choose supplier invoices, expense receipts, expense claims, or generated invoices. For claims, the available personal, review and bookkeeping views follow the existing claim permissions.
3. Filter by reference or name, category, dates, and supplier when searching supplier invoices.
4. Choose **View documents** to preview or download the stored original. The business record link returns to the owner’s page.

Uploaded supplier invoices, supplier submissions, inbox receipts and claim receipts remain in their original storage object. Claim submissions keep the individual receipts attached to that revision. The view identifies earlier claim receipts and previously retained invoice PDF versions. Previously overwritten PDF revisions are unavailable. During regeneration, the last verified PDF stays available in the version list. Successful regeneration retains the previous verified object when publication changes the object key.

Recorded supplier payments and claim reimbursements can produce a separate Corely payment PDF from the saved payment facts. The PDF records the state held in Corely, including reversal when applicable. It describes the payment as recorded in Corely. Repeated generation of the same facts reuses the saved document. Existing original files are kept separately from generated PDFs.

## Private evidence and storage

Purchasing and Expense Claims authorize payments, reimbursements, and any source evidence before attaching it. The Documents evidence port links an already authorized file in the same workspace to the owning payment ID in the caller’s transaction. It can stage and register a new private file when evidence has not been uploaded already. A file link never changes the original bytes. Evidence files are available only after resolving an authorized owning business record.

The existing Documents metadata, workspace-owned storage paths and download signing remain in use. Google Workspace accounts and external folders are unnecessary. The default GCS provider remains available for installations already using it. To use an S3-compatible endpoint, including a local endpoint:

| Setting                        | Value                                         |
| ------------------------------ | --------------------------------------------- |
| `STORAGE_PROVIDER`             | `s3`, or `local` with the S3 variables below  |
| `STORAGE_BUCKET`               | An existing private bucket                    |
| `STORAGE_S3_ENDPOINT`          | The trusted S3-compatible endpoint            |
| `STORAGE_S3_REGION`            | The endpoint’s region                         |
| `STORAGE_S3_ACCESS_KEY_ID`     | Access key from the installation secret store |
| `STORAGE_S3_SECRET_ACCESS_KEY` | Secret key from the installation secret store |

The endpoint must be reachable by the API and by browsers using signed URLs. It should permit only the required bucket operations. Installations can retain their existing invoice-specific Supabase configuration. Private originals and generated PDFs use the recorded provider and bucket for reads, including earlier objects saved before a storage change. Configure access to those existing buckets when changing storage settings.
