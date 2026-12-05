# 663 Vietnamese Accounting pilot integration

The [pilot epic](https://github.com/Corely-AI/corely/issues/663) integrates the reviewed heads of [#672](https://github.com/Corely-AI/corely/pull/672), [#673](https://github.com/Corely-AI/corely/pull/673), [#674](https://github.com/Corely-AI/corely/pull/674), [#675](https://github.com/Corely-AI/corely/pull/675), [#676](https://github.com/Corely-AI/corely/pull/676), [#677](https://github.com/Corely-AI/corely/pull/677), [#678](https://github.com/Corely-AI/corely/pull/678) and [#679](https://github.com/Corely-AI/corely/pull/679) in `663-vietnamese-accounting-pilot`. The integration PR targets `development`.

## Integrated invoice workflow

The invoice detail retains the sales posting trace and electronic-invoice status. Preparing an accepted e-invoice for replacement records the decision, cancels the invoice and reverses the sale in one transaction on the approved accounting date. A closed-period rejection rolls back the preparation. The original authority reference and XML remain available.

## Accounting user manual

**Guides → Accounting** covers [setup and the chart](../../docs-site/accounting/set-up-accounting.mdx), [posting a journal](../../docs-site/accounting/post-a-journal-entry.mdx) and [trial balance and drill-down](../../docs-site/accounting/run-a-trial-balance.mdx). The guides are available in all ten Backoffice languages, with localized screenshots in English, German, and Vietnamese. Each guide uses the same synthetic owner contribution. The Backoffice **Docs** link follows the current Accounting route and app language. Expenses and invoice settlement are linked from the journal guide.

## Epic review follow-up

- Journal confirmation binds to the draft revision shown to the accountant. Reopening checks the specific period close under review. Vietnamese reports read one database snapshot and identify approved opening imports and their reversals separately from regular postings.
- Supplier bills retain their reviewed amount basis and classification through draft, posting, and payment. The wide-money switch gates new out-of-range values. Previously saved wide values remain readable and unchanged values can be retained during a pause.
- The invoice records its amount scale when it is issued for the pilot. Replacement preparation checks provider availability, and a definitively rejected replacement can be reversed while retaining its issuance record. The original authority proof remains available. [MISA sandbox workflow](668-vietnam-einvoice-misa.md)
- Cash-basis EÜR counts the portion of net sales actually collected during the period. Allocations use cumulative receipts so installments across years add up to the original net. Tax profile reads select the latest applicable revision, and tax snapshots can retain wide totals through additive storage.

## Verification

- The API and Backoffice production builds and the architecture check passed. API and Backoffice TypeScript checks passed. The full Nest application compiled its dependency graph in the DI smoke suite.
- A fresh Docker PostgreSQL 16 applied all 22 migrations. The five integration-workspace suites passed 16 tests, and the standalone worker, provider and report suites passed 17 including four repeated report calculations. The combined replacement test rejects the closed date without saving a partial decision, then verifies one reversal and intact e-invoice proof after concurrent retries.
- Chromium ran the real Backoffice on synthetic HTTP responses in English, Vietnamese and German. Desktop checks covered setup, chart, balanced draft, posting, closed trial balance and tracing the account to a journal. The 390 × 844 phone checks covered the contextual Docs link, the open-period message and denied journal creation. The guide images are committed under [Accounting screenshots](../../docs-site/images/accounting). [Phone Docs link](663-assets/accounting-guide-mobile.png)

- The local Mintlify preview served all nine guide pages, their 18 images, and the linked workflows. The Windows Mintlify link scanner flags localized routes that resolve in the preview.

Live MISA sandbox acceptance and the pilot accountant’s month-end reconciliation remain pending.
