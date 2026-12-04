# 671 Vietnamese books and close export

[Issue #671](https://github.com/Corely-AI/corely/issues/671) uses the source postings in [Vietnamese sales #669](https://github.com/Corely-AI/corely/issues/669) and [supplier postings #670](https://github.com/Corely-AI/corely/issues/670). Both must integrate before the intended `development` merge.

## Closed-period review

The Vietnamese accounting company can select a closed period in the Accounting Reports hub. It can review the general journal, general ledger, F01-DNN trial balance with opening, movement and closing totals, and customer and supplier balances. Journal references link to entries, which retain links back to their owning invoices, bills and recorded payments.

The service-SME sample uses the B01a-DNN going-concern statement and B02-DNN income statement lines supported by the pilot chart. B09-DNN disclosures are reviewed notes with optional source references. Missing prior-year data is shown as unavailable. Unknown accounts, missing counterparty attribution and unexpected VAT balances require review before export. The JSON review package stores exact VND amounts as decimal strings. [Circular 133 and Appendix 2](https://stc.dongnai.gov.vn/uploads/stc/news/2023/11/996_phu_luc_133_2016_tt_btc.pdf#page=6)

The downloaded JSON includes the exact report used for review, the effective profile/report versions, period close time, separate disclosures, export creator and content hash. After reopening, the prior report can still be downloaded by an authorized user in the same legal entity. A new review uses the current closed period and report hash. The pilot uses a bounded ledger and export size.

## Synthetic reconciliation

The sample starts with a 2,500,000,001 ₫ bank opening. A 10,800,000 ₫ sale and 4,800,000 ₫ receipt leave 6,000,000 ₫ receivable. A 4,000,000 ₫ supplier bill and 1,000,000 ₫ payment leave 3,000,000 ₫ payable. November ends with 2,503,800,001 ₫ in the bank, 300,000 ₫ input VAT and 800,000 ₫ output VAT. A December sales reversal is excluded from November activity. Debits and credits agree, and the sample statement balances at 2,510,100,001 ₫.

Differences can be traced through the dated journal and source references. The accountant's real comparative data, disclosure wording, filing format and reconciliation approval are pilot inputs.
