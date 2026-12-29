# 953 Corely finance document storage and retrieval

- [Issue #953](https://github.com/Corely-AI/corely/issues/953) in [Finance Inbox #944](https://github.com/Corely-AI/corely/issues/944).
- Branch `953-corely-finance-documents` targets `development`.

## Outcome

The native Finance documents view links back to Purchasing, Expenses, Expense Claims and Invoices. It uses existing source records and private Documents storage to preview and download original files, retrieve available PDF revisions, and generate a separate confirmation PDF of an already recorded payment. Payment owners can associate authorized existing evidence without re-uploading it.

See [Finance documents](../backend/finance-documents.md) for user workflows, roles, the evidence port and S3-compatible configuration.

## Verification

The verification environment uses synthetic Finance records, local database data and a fake object-storage adapter for HTTP integration. Browser tests use fixture responses and preserve the Backoffice’s existing navigation.

## UI/UX evidence

Record list, filters and original preview on desktop, plus a historical claim receipt view on a phone.

## Impacts

No new storage schema or payment ledger. Historical versions already overwritten by legacy PDF regeneration cannot be recovered. The change retains prior verified files from new regeneration events. The outbox and existing source approval/payment paths remain authoritative.
