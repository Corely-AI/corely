# Statement matching verification

[Issue #958](https://github.com/Corely-AI/corely/issues/958) adds optional file matching to [Finance Inbox #944](https://github.com/Corely-AI/corely/issues/944).
The [operator guide](../backend/finance-statement-import.md) describes mappings, scoped preview, owner commands, and disabling future imports. Use the existing owner reversal to correct recorded evidence.

The browser scenario uses synthetic statement and owner responses. It verifies the workspace mapping, compares two equally priced records, keeps a currency mismatch ineligible, checks the explicit confirmation, refreshes the recorded state and opens an editable expense with the fee amount and date filled in. It submits neither an expense nor a payment to a live provider.

- Desktop 1440 × 900 [workspace mapping](958-assets/desktop-workspace-mapping.png), [competing matches](958-assets/desktop-competing-matches.png), and [mismatch with owner history](958-assets/desktop-mismatch.png)
- Phone 390 × 844 [recorded and unmatched entries](958-assets/phone-recorded-and-unmatched.png) and [prefilled expense review](958-assets/phone-expense-review.png)

The parser tests use independent CSV and TSV layouts with opposite amount signs. They also cover invalid dates, unsupported currencies, duplicate identifiers, partial credit, amount collisions and similar evidence already recorded.

The packaged API test uses PostgreSQL and two synthetic workspaces with different mappings. It checks anonymous and read-only access, preview without payment writes, an explicitly chosen match, concurrent confirmation by two authorized users, reimport and confirmation replay, an ineligible held source, a future activity date, a separately recorded partial supplier credit, and disabling import while the native top-up remains readable.
