# Vietnamese sales invoices, receipts, and corrections

[#669](https://github.com/Corely-AI/corely/issues/669) is part of the [Vietnamese accounting pilot](https://github.com/Corely-AI/corely/issues/663). It builds on [journal controls](https://github.com/Corely-AI/corely/issues/666) and [reviewed VAT classifications](https://github.com/Corely-AI/corely/issues/667).

## Posting policy for pilot review

- The opted-in TT133 ledger receives a domestic service sale when Corely issues an invoice with a matching reviewed and frozen Vietnamese VAT snapshot. The pilot requires the invoice, tax, and service completion dates to match. Debit customer receivables (131), credit service revenue (5113), and credit output VAT (33311) when the snapshot has positive VAT.
- A recorded receipt uses the actual selected channel. Debit cash (1111) or bank (1121) and credit receivables (131) for the exact whole-dong amount. Use the receipt date in `Asia/Ho_Chi_Minh`. The invoice balance changes in the same commit.
- An authorized cancellation of an unpaid sale records a reversal on the supplied approved date in an open period. The original journal and frozen invoice remain available. A separately issued replacement links to the original invoice and posts its own reviewed snapshot.
- Issuance, settlement, and cancellation retain the existing Invoices authorizations. The operational source and journal mutate in one database transaction. A verified workspace legal entity must match the configured ledger. Source-generated journals route corrections through the owning module.

The pilot covers receipts for issued service invoices and cancellation with a linked replacement. It leaves inventory, non-cash credit adjustments, refunds, and corrections of settled invoices to separate workflows. Confirm the recognition date and approved correction procedure in the accountant acceptance exercise. Provider acceptance and integration are tracked separately in [#668](https://github.com/Corely-AI/corely/issues/668) and [#671](https://github.com/Corely-AI/corely/issues/671).

## Compatibility

Invoices remain usable in workspaces without a Vietnamese Accounting profile and while Accounting is disabled. A receipt or correction for an already-posted sale requires Accounting to be enabled so both records can update together. Existing legacy stock-cost posting stays in place. A pre-pilot invoice without a posted sale keeps its existing lifecycle without creating a receipt against a missing ledger balance. The additive migration stores the chosen receipt channel for reliable retries. Historical payment rows retain an empty channel.

A pause in newly authored wide amounts allows an in-range receipt against an invoice that already has a wide payment. Replaying the original receipt retains its method, amount and journal link.

Before enabling the Vietnamese sales pilot, upgrade invoice writers for issue, payment, and cancellation together. After a pilot invoice posts, route its writes only through versions that update the source and journal in the same transaction. If an older writer handled a payment or cancellation, pause writes for the affected pilot and reconcile recorded sales, receipts, and reversals against the ledger before resuming. Use a rollback build that retains those transaction paths.

## Verification

| Check                                                                                        | Result                                                                                                                                                                                                                                                               |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @corely/data exec prisma migrate deploy`                                      | Applied all 19 migrations to the disposable `corely_invoice_test_669` PostgreSQL database in Docker.                                                                                                                                                                 |
| `pnpm --filter @corely/data exec prisma generate`                                            | Generated the Prisma client.                                                                                                                                                                                                                                         |
| Vietnamese sales PostgreSQL integration and invoice regressions                              | 24 tests passed across four files. The five sales cases exercised whole-dong VAT and receipts, issuance and payment replays, audit rollback, tenant/workspace isolation, closed periods, correction and replacement, and Invoices with Accounting disabled or unset. |
| `pnpm --filter @corely/api typecheck`                                                        | Passed.                                                                                                                                                                                                                                                              |
| `pnpm --filter '@corely/api^...' --filter '@corely/web^...' --workspace-concurrency=3 build` | Built the API, Backoffice, and their workspace dependencies.                                                                                                                                                                                                         |

Checks used the combined journal controls and Vietnamese VAT prerequisite revision `25b16b9d`.

## UI evidence

The local Backoffice ran in Chromium with `vi-VN` and the `Asia/Ho_Chi_Minh` time zone. The browser used intercepted synthetic invoice and ledger responses. The PostgreSQL integration checks exercised transaction persistence separately.

- [Mobile receipt at 390 × 844](./669-assets/receipt-mobile.png). Cash selection, exact VND entry, closed-period rejection and same-key retry.
- [Desktop invoice at 1440 × 980](./669-assets/invoice-partial-desktop.png). A 2,500,000,001 đồng receipt, 250,000,000 đồng balance, and links to the sale and receipt.
- [Desktop receipt journal](./669-assets/receipt-ledger-desktop.png). Balanced cash and receivables lines, a link back to the invoice, and source-managed controls.
- [Desktop corrected invoice](./669-assets/invoice-correction-desktop.png). Rejected a closed-period date, then recorded the approved correction while retaining links to the November sale and December reversal.
- Invoice readers without the Accounting read permission could see the journal references as text.
