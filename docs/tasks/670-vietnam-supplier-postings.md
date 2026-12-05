# 670 Vietnamese supplier postings and payments

[Issue #670](https://github.com/Corely-AI/corely/issues/670) depends on [journal and period controls #666](https://github.com/Corely-AI/corely/issues/666) and [reviewed Vietnamese VAT #667](https://github.com/Corely-AI/corely/issues/667). The Draft compares against their temporary combined branch. The integration target is `development` after both dependencies merge.

## Posting and settlement

The verified Vietnamese VND workspace creates new pilot bills in whole đồng. For emailed intake, the first edit of an empty bill can set the same currency basis. Vendor Bills preserve their declared gross and original evidence. Until posting, Purchasing stores the accountant's deductible and non-deductible amounts with the bill and VAT profile.

A reviewed bill credits trade payables (331) for the gross and debits management expense (6422) plus eligible input VAT (1331). Non-deductible tax stays in the expense. A later cash or bank payment debits trade payables and credits cash (1111) or bank (1121). The posting references the original bill and freezes the tax review used for the journal. Both paths use the Accounting period lock and record source, journal, payment and audit data in one database transaction.

The migration adds nullable exact-amount columns and retains the original integer columns. Existing rows preserve their value and display basis. A historical VND bill needs a separately reviewed conversion to join whole-đồng pilot posting. The migration bounds lock acquisition to two seconds and applies compatibility constraints to new writes without scanning existing rows.

Deploy the additive migration and compatible readers before enabling `CORELY_ENABLE_WIDE_MONEY=true`. While the switch is off, the existing integer range remains writable. Once enabled, larger values use the exact column and zero in the legacy column. Keep compatible readers deployed for workspaces with wide amounts.

Pausing larger writes preserves previously stored draft amounts and lets accountants record in-range payments on posted wide bills. Derived paid and due amounts keep their full precision within the previously stored bill total. Newly authored wide lines and new wide payments still require the switch.

The focused PostgreSQL suite reproduced the paused-payment failure before the fix and passed afterward. It verifies retry, journaling and exact paid and due balances on a 5,000,000,001 ₫ bill, along with rollback for a newly authored wide payment or replacement line while larger writes are paused.

On a disposable PostgreSQL database, the upgrade preserved pre-existing bill, line and payment values and all three relation file identifiers. The new compatibility checks rejected writes that combined a nonzero legacy value with an expanded value.

## Browser checks

The Backoffice fixture used synthetic HTTP APIs at 1440 × 980 and 390 × 844 in Vietnamese. It checked the original document, an exact 2,500,000,001 ₫ input, the frozen VAT split, a partial payment and same-key retry after a closed-period conflict. It also checked the linked journal, remaining due amount, legacy VND display, and read-only payment access.

- [Posted bill and reviewed VAT](./670-assets/vendor-bill-posted-desktop.png)
- [Exact partial payment](./670-assets/vendor-bill-payment-desktop.png)
- [Partial settlement and remaining due](./670-assets/vendor-bill-partial-desktop.png)
- [Linked payment journal](./670-assets/vendor-bill-payment-journal-desktop.png)
- [Mobile settlement history](./670-assets/vendor-bill-partial-mobile.png)
