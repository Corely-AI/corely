# 667 Vietnamese VAT for pilot transactions

[Issue #667](https://github.com/Corely-AI/corely/issues/667) follows [Vietnamese ledger setup #665](https://github.com/Corely-AI/corely/issues/665) under [the Vietnamese accounting pilot #663](https://github.com/Corely-AI/corely/issues/663). This Draft uses the setup branch as its temporary base. Its intended integration target is `development`.

## Accountant workflow

1. In Accounting and the activated VND pilot workspace, review the output VAT configuration. Approve a classification code, treatment and legal basis for each in-scope domestic service.
2. In an invoice draft, select VND and the Vietnamese legal tax date. Select the reviewed classification on each line. The pilot requires service completion and invoice issue on the same legal date. Save the draft before issuing it. The issued invoice retains its reviewed rule version, classifications and rounded amounts. Corrections link to the original and retain the original tax evidence.
3. In Purchasing, open a dated bill belonging to the pilot workspace. Record the original supplier invoice reference, invoice gross and input VAT, combined gross from the same supplier on the same day, the approved deductible amount and the payment evidence when applicable. An open review can retain a pending decision. A reviewer can edit a draft or approved bill, and posting fixes the review.

Post pilot bills through the Vietnamese supplier posting path in [#670](https://github.com/Corely-AI/corely/issues/670). That path checks the current VAT review inside the same bill lock and transaction used to record the journal and update the bill. The ordinary posting path rejects VND bills once the tenant activates the Vietnamese accounting ledger.

The pilot uses the deduction method for a synthetic domestic service company in November and December 2026. A tenant accountant decides which services qualify for the temporary reduction. The implementation uses 8% only for approved categories through 31 December 2026, 10% for approved standard services, and an explicitly exempt treatment. Zero-rated or unsupported treatments require separate review. November and December are the implemented date window. Later fiscal years need a new reviewed profile and rule coverage. [November 2026 VAT rules](https://vanban.chinhphu.vn/?classid=0&docid=220406&pageid=27160) · [Temporary reduction](https://xaydungchinhsach.chinhphu.vn/toan-van-nghi-quyet-so-204-2025-qh15-ve-giam-thue-gia-tri-gia-tang-119250628082120511.htm)

Pilot approval can adopt a same-date legacy Vietnamese VND profile whose existing VAT settings cover the pilot window and have no prior review. Approval preserves its historical dates and details. Resolve an incompatible profile-date collision with the accountant before activating the pilot. Record new VND tax evidence by issuing a reviewed invoice or reviewing a supplier bill. The generic tax snapshot endpoint can replay earlier records.

An invoice can use an existing reviewed VAT profile for its verified company even when no Accounting ledger exists. The Accounting approval screen still requires pilot setup. An invoice issued without a ledger has no Accounting journal.

The November supplier fixture applies the inclusive 5,000,000 ₫ same-supplier daily threshold and requires a recorded qualifying non-cash evidence reference for a positive deduction. Document eligibility and any regulatory exceptions remain an accountant decision. The supplier bill total is the imported or entered gross. The review stores input VAT separately and ties it to the supplier, invoice number, tax date, gross and line evidence. An approved review becomes stale when its line evidence changes, including edits that preserve the gross. Reviews recorded under the earlier gross-only check require a fresh approval before posting. [Payment evidence rules, Article 26](https://datafiles.chinhphu.vn/cpp/files/vbpq/2026/11/67-vbhn-btc.signed.pdf#page=33)

## Verification

- The API bundle built. Thirty-eight output/VAT cases passed, including 16 in PostgreSQL. The Vietnamese fixture issued net 1,000,007 ₫ at 8%, preserved VAT of 80,001 ₫, and reproduced the original tax snapshot after linked correction and a competing profile write.
- The supplier rules passed three unit cases. A separate PostgreSQL test checks workspace scope, gross mismatch, concurrent retry with one audit row, 350,000 ₫ deductible and 150,000 ₫ non-deductible, same-gross line edits that require a fresh approval, and a frozen assessment after posting.
- The database migration applied in a fresh local PostgreSQL 16 database. The test case names are `invoice-tax-snapshot-usecase.int.test.ts`, `vietnamese-vat-pilot.pack.spec.ts`, `vendor-bill-vat-review.spec.ts` and `vendor-bill-vat-review.int.test.ts`. The latter runs through the integration workspace with `VENDOR_BILL_VAT_TEST_DATABASE_URL` set to a dedicated local `corely_vendor_bill_vat_test` database.
- Chrome Backoffice used intercepted fixture APIs to exercise a Vietnamese buyer with and without the review permission. Invoice testing used the actual invoice form and synthetic local service responses. No bill or invoice used a live taxpayer or provider.
- The supplier review conflict scenario passed in Chrome on English desktop and Vietnamese phone. The open form retained its edits and original review version during a refetch. A conflicting save preserved the newer decision, and reopening the form allowed a fresh approval.

## Purchasing review

- [Awaiting review, Backoffice 1440 × 980](./667-assets/vn-vat-awaiting-review-desktop.png)
- [Partial deduction with payment evidence, Backoffice 1440 × 980](./667-assets/vn-vat-partial-deduction-desktop.png)
- [Read-only bill review, Backoffice 390 × 844](./667-assets/vn-vat-read-only-mobile.png)
- [Stale review conflict, Backoffice 1440 × 980](./667-assets/vn-vat-stale-approval-desktop.png)
- [Stale review conflict, Backoffice 390 × 844](./667-assets/vn-vat-stale-approval-mobile.png)

## Invoice review

- [VND invoice draft with line classification, desktop](./667-assets/invoice-vat-desktop.png)
- [Vietnamese classification selection, mobile](./667-assets/invoice-vat-mobile.png)
- [Invoice inputs locked during PDF-triggered finalization, Backoffice desktop](./667-assets/invoice-vat-pdf-pending-desktop.png). The editor reopened after a synthetic refusal. The focused Invoice draft sent its workspace's legal entity in a separate browser check.
- [Accountant approval, Backoffice desktop](./667-assets/vn-output-vat-approval-desktop.png)
- [Approved classifications, Backoffice mobile](./667-assets/vn-output-vat-approved-mobile.png)
