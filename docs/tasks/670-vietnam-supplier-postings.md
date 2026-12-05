# 670 Vietnamese supplier postings and payments

[Issue #670](https://github.com/Corely-AI/corely/issues/670) depends on [journal and period controls #666](https://github.com/Corely-AI/corely/issues/666) and [reviewed Vietnamese VAT #667](https://github.com/Corely-AI/corely/issues/667). The Draft compares against their temporary combined branch. The integration target is `development` after both dependencies merge.

## Posting and settlement

The verified Vietnamese VND workspace creates new pilot bills in whole đồng. An empty emailed draft can record line amounts before its currency is selected. Purchasing retains its pilot eligibility through that update, then confirms whole đồng when VND is selected for the same verified workspace. The form submits the basis shown to the user so a setup change can prompt the user to reload and confirm the amounts. If the amount-basis lookup fails, Retry checks it again without resetting the form.

Supplier portal submissions from approved VND purchase orders in a verified workspace convert to whole đồng only when every unit price converts exactly. A draft with a fractional unit price such as 100.01 VND keeps every unit price and the declared gross on the two-decimal basis. The draft retains the supplier's notes and purchase order link, and Purchasing displays the fractional portion of the gross. Vietnamese pilot VAT review and ledger posting require a confirmed whole-đồng basis. Fractional drafts have no automatic conversion. Until posting, Purchasing stores the accountant's deductible and non-deductible amounts with the bill and VAT profile.

A reviewed bill credits trade payables (331) for the gross and debits management expense (6422) plus eligible input VAT (1331). Non-deductible tax stays in the expense. A later cash or bank payment debits trade payables and credits cash (1111) or bank (1121). The posting references the original bill and freezes the tax review used for the journal. Both paths use the Accounting period lock and record source, journal, payment and audit data in one database transaction.

The migration adds nullable exact-amount columns and retains the original integer columns. Existing rows preserve their value and display basis. After pilot activation, Purchasing replays completed payments on historical VND bills using their original keys. Settle new payments for these bills in the legacy accounting system until a separately reviewed conversion establishes their pilot basis. The migration bounds lock acquisition to two seconds and applies compatibility constraints to new writes without scanning existing rows.

Deploy the additive migration and upgrade API and Backoffice readers to honor `amountScale` before activating whole-đồng bill creation. This gate applies even while amounts fit the original integer range. Enable `CORELY_ENABLE_WIDE_MONEY=true` only after all bill, payment and journal readers also support the expanded columns. Once enabled, larger values use the exact column and zero in the legacy column. Keep both reader capabilities deployed while any pilot bills exist. Restore the verified ledger before posting or paying a previously established whole-đồng bill if its pilot configuration becomes unavailable.

Pausing larger writes preserves unchanged stored amounts, including when confirming the currency on an imported bill. New out-of-range amounts require the switch. This also applies when an in-range payment changes an out-of-range paid or due balance.

The focused PostgreSQL suite checks retry, journaling and exact paid and due balances on a 5,000,000,001 ₫ bill. It also checks that a failed payment audit rolls back the payment and journal together and that pausing larger writes rejects new out-of-range changes without losing existing amounts.

On a disposable PostgreSQL database, the upgrade preserved pre-existing bill, line and payment values and all three relation file identifiers. The new compatibility checks rejected writes that combined a nonzero legacy value with an expanded value.

## Browser checks

The Backoffice fixture used synthetic HTTP APIs at 1440 × 980 and 390 × 844 in Vietnamese. It checked the original document, an exact 2,500,000,001 ₫ input, the frozen VAT split, a partial payment and same-key retry after a closed-period conflict. It also checked the linked journal, remaining due amount, legacy VND display, and read-only payment access.

A desktop follow-up verified that a supplier-list refresh clears a missing explicit selection and disables creation until the user selects again. It also saved lines on an emailed draft before selecting VND, checked the exact 100,001 ₫ after currency confirmation, and confirmed that historical VAT evidence opens without edit controls.

The Vietnamese desktop new-bill form and mobile imported-bill form each recovered from a failed amount-basis lookup after the user pressed Enter on Retry. Both blocked amount entry and saving until the lookup succeeded and kept the form edits.

- [Posted bill and reviewed VAT](./670-assets/vendor-bill-posted-desktop.png)
- [Exact partial payment](./670-assets/vendor-bill-payment-desktop.png)
- [Partial settlement and remaining due](./670-assets/vendor-bill-partial-desktop.png)
- [Linked payment journal](./670-assets/vendor-bill-payment-journal-desktop.png)
- [Mobile settlement history](./670-assets/vendor-bill-partial-mobile.png)
- [Supplier reselection after refresh](./670-assets/vendor-bill-supplier-reselection.png)
- [Confirmed whole-đồng basis after separate edits](./670-assets/vendor-bill-import-currency-confirmed.png)
- [Retry an unsuccessful lookup on a new bill](./663-assets/purchasing-new-bill-basis-retry-vi-desktop.png)
- [Retry an unsuccessful lookup on an imported bill](./663-assets/purchasing-imported-bill-basis-retry-vi-mobile.png)
