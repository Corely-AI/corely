# 670 Vietnamese supplier postings and payments

[Issue #670](https://github.com/Corely-AI/corely/issues/670) depends on [journal and period controls #666](https://github.com/Corely-AI/corely/issues/666) and [reviewed Vietnamese VAT #667](https://github.com/Corely-AI/corely/issues/667). The Draft compares against their temporary combined branch. The integration target is `development` after both dependencies merge.

## Posting and settlement

The verified Vietnamese VND workspace creates new pilot bills in whole đồng. An empty emailed draft can record line amounts before its currency is selected. Purchasing retains its pilot eligibility through that update, then confirms whole đồng when VND is selected for the same verified workspace. Vendor Bills preserve their declared gross and original evidence. Until posting, Purchasing stores the accountant's deductible and non-deductible amounts with the bill and VAT profile.

A reviewed bill credits trade payables (331) for the gross and debits management expense (6422) plus eligible input VAT (1331). Non-deductible tax stays in the expense. A later cash or bank payment debits trade payables and credits cash (1111) or bank (1121). The posting references the original bill and freezes the tax review used for the journal. Both paths use the Accounting period lock and record source, journal, payment and audit data in one database transaction.

The migration adds nullable exact-amount columns and retains the original integer columns. Existing rows preserve their value and display basis. A historical VND bill needs a separately reviewed conversion to join whole-đồng pilot posting. The migration bounds lock acquisition to two seconds and applies compatibility constraints to new writes without scanning existing rows.

Deploy the additive migration and upgrade API and Backoffice readers to honor `amountScale` before activating whole-đồng bill creation. This gate applies even while amounts fit the original integer range. Enable `CORELY_ENABLE_WIDE_MONEY=true` only after all bill, payment and journal readers also support the expanded columns. Once enabled, larger values use the exact column and zero in the legacy column. Keep both reader capabilities deployed while any pilot bills exist. Restore the verified ledger before posting or paying a previously established whole-đồng bill if its pilot configuration becomes unavailable.

Pausing larger writes preserves previously stored draft amounts and lets accountants record in-range payments on posted wide bills. Derived paid and due amounts keep their full precision within the previously stored bill total. Newly authored wide lines and new wide payments still require the switch.

The focused PostgreSQL suite reproduced the paused-payment failure before the fix and passed afterward. It verifies retry, journaling and exact paid and due balances on a 5,000,000,001 ₫ bill, along with rollback for a newly authored wide payment or replacement line while larger writes are paused.

On a disposable PostgreSQL database, the upgrade preserved pre-existing bill, line and payment values and all three relation file identifiers. The new compatibility checks rejected writes that combined a nonzero legacy value with an expanded value.

## Browser checks

The Backoffice fixture used synthetic HTTP APIs at 1440 × 980 and 390 × 844 in Vietnamese. It checked the original document, an exact 2,500,000,001 ₫ input, the frozen VAT split, a partial payment and same-key retry after a closed-period conflict. It also checked the linked journal, remaining due amount, legacy VND display, and read-only payment access.

A desktop follow-up verified that a supplier-list refresh clears a missing explicit selection and disables creation until the user selects again. It also saved lines on an emailed draft before selecting VND, checked the exact 100,001 ₫ after currency confirmation, and confirmed that historical VAT evidence opens without edit controls.

- [Posted bill and reviewed VAT](./670-assets/vendor-bill-posted-desktop.png)
- [Exact partial payment](./670-assets/vendor-bill-payment-desktop.png)
- [Partial settlement and remaining due](./670-assets/vendor-bill-partial-desktop.png)
- [Linked payment journal](./670-assets/vendor-bill-payment-journal-desktop.png)
- [Mobile settlement history](./670-assets/vendor-bill-partial-mobile.png)
- [Supplier reselection after refresh](./670-assets/vendor-bill-supplier-reselection.png)
- [Confirmed whole-đồng basis after separate edits](./670-assets/vendor-bill-import-currency-confirmed.png)
