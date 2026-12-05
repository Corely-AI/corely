# 671 Vietnamese books and close export

[Issue #671](https://github.com/Corely-AI/corely/issues/671) uses the source postings in [Vietnamese sales #669](https://github.com/Corely-AI/corely/issues/669) and [supplier postings #670](https://github.com/Corely-AI/corely/issues/670). Both must integrate before the intended `development` merge.

## Closed-period review

The Vietnamese accounting company can select a closed period in the Accounting Reports hub. It can review the general journal, general ledger, F01-DNN trial balance with opening, movement and closing totals, and customer and supplier balances. Journal references link to entries. Supplier payment entries display the payment reference used for reconciliation.

The service-SME sample uses the B01a-DNN going-concern statement and B02-DNN income statement lines supported by the pilot chart. B09-DNN disclosures are reviewed notes with optional source references. The B01a-DNN comparative uses the opening position of the current financial year. The B02-DNN comparative uses prior-year income activity through the matching month and day and is unavailable if no such activity exists. For a report ending November 30, 2026, a December 2025 posting can affect the opening position while the income comparative remains unavailable. [Circular 133 and Appendix 2](https://stc.dongnai.gov.vn/uploads/stc/news/2023/11/996_phu_luc_133_2016_tt_btc.pdf#page=6)

The report carries approved opening imports into the opening columns and starts running balances with those amounts. Ordinary migration journals contribute to turnover on their posting date. Unknown accounts, missing counterparty attribution and unexpected VAT balances require review before export. Fully linked reversals clear an unmapped account issue when its balance is zero across the ledger and within each statement period. The JSON review package stores exact VND amounts as decimal strings.

The downloaded JSON includes the exact report used for review, the effective profile/report versions, period close time, separate disclosures, export creator and content hash. After reopening, the prior report can still be downloaded by an authorized user in the same legal entity. A new review uses the current closed period and report hash. The pilot uses a bounded ledger and export size.

## Synthetic reconciliation

The sample starts with a 2,500,000,001 ₫ bank opening. A 10,800,000 ₫ sale and 4,800,000 ₫ receipt leave 6,000,000 ₫ receivable. A 4,000,000 ₫ supplier bill and 1,000,000 ₫ payment leave 3,000,000 ₫ payable. November ends with 2,503,800,001 ₫ in the bank, 300,000 ₫ input VAT and 800,000 ₫ output VAT. A December sales reversal is excluded from November activity. Debits and credits agree, and the sample statement balances at 2,510,100,001 ₫.

Differences can be traced through the dated journal and source references. The accountant's real comparative data, disclosure wording, filing format and reconciliation approval are pilot inputs.

## Verification

Nine report calculation cases passed, including reversals that leave an unmapped balance in one statement period. In Docker PostgreSQL 16, a review kept its original close and journal amounts even when another transaction reopened the period and changed amounts before the review finished reading. Concurrent export requests stored one reviewed file and one audit event. The stored JSON restored byte for byte after reopening, and a request scoped to another legal entity could not retrieve it.

The Vietnamese Backoffice browser fixture used synthetic HTTP responses at 1440 × 980 and 390 × 844. It checked the source journal, exact statement totals, reviewed disclosure, JSON download and retrieval, open period and permission denial.

The review regressions confirmed that mid-period imports stay in opening balances, same-day activity follows opening imports, and missing beginning-year values stay unavailable. The browser required a second confirmation after a report changed, kept journal rows reachable when the list shrank, and downloaded a saved export while the current report was unavailable. PostgreSQL verified that report previews skip the ledger write lock and that each saved export has its own metadata record.

- [Closed-period journal](./671-assets/close-journal-desktop.png)
- [Statement samples](./671-assets/close-statements-desktop.png)
- [Export and retrieval](./671-assets/close-export-desktop.png)
- [Open period](./671-assets/close-open-mobile.png)
- [Permission denial](./671-assets/close-denied-mobile.png)
- [Localized journal pagination](./671-assets/close-journal-pagination-desktop.png)
- [Confirmation cleared after a refresh](./671-assets/close-review-refreshed-desktop.png)
