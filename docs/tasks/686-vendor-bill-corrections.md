# 686 Correcting posted vendor bills on a statutory ledger

## Tracking and outcome

[Issue #686](https://github.com/Corely-AI/corely/issues/686) follows up [#683](683-german-accounting-profile.md). On a statutory (German SKR03) ledger, a team can correct any posted vendor bill in Purchasing, including bills with payments, from the backoffice vendor-bill screen.

## Current implementation

- **Payment reversal.** `POST /purchasing/vendor-bills/:id/payments/:paymentId/reverse` takes `reason` (1–300 characters), an optional `reversalDate` (default: today) and an idempotency key. `ReverseBillPaymentUseCase` reverses the payment's `BillPayment` journal with the Purchasing managed-source context inside `withPurchasingLedgerTransaction`. The reversal journal, the payment's reversal fields, the bill balance and status, the audit entry `purchasing.bill.payment.reversed` and the replay result commit together. A reversal refused in a closed month leaves nothing behind.
- **Accounting guard unchanged.** Accounting still refuses to reverse a `BillPayment` or `VendorBill` journal directly (`managed-ledger-source.ts`); Purchasing is the only path.
- **Bill state.** A reversed payment stays on the bill with `reversedAt`, `reversalJournalEntryId` and `reversalReason`, but no longer counts as paid. The bill returns to `PARTIALLY_PAID` or `POSTED`, and a new payment can be recorded.
- **Void after reversal.** Once no active payment remains, `POST /purchasing/vendor-bills/:id/void` with a `reason` reverses the bill journal and voids the bill. Its posting date must be on or after every payment reversal date. A retry preserves the original void timestamp and audit entry, and the same idempotency key replays the original response.
- **Persistence.** Migration `20261205213000_bill_payment_reversal` adds three nullable columns to `commerce.BillPayment`. Existing rows are unaffected.
- **Backoffice.** The vendor-bill detail read returns `correctionByReversal` for posted bills on a statutory ledger owned by the workspace. The screen then offers _Reverse payment_ per active payment and, once none remains, _Correct bill_. Both open a confirm dialog with a reversal date and a required reason. Reversed payments show a badge, the reason and a link to the reversal journal. Copy exists in all ten web locales.

## Not included

- Partial payment reversal, supplier credit notes and refunds.
- Corrections for Vietnamese pilot (whole-đồng VND) bills, which keep their own posting path. The reverse endpoint refuses them and ledgers without a statutory profile.

## Verification

- Unit tests cover the aggregate rules: balance and status after each reversal, refusals, voiding only after every payment is reversed, and paying again after a reversal.
- The PostgreSQL integration test `german-purchasing-ledger.int.test.ts` covers the Accounting refusal, a closed-period refusal and a failed audit write that both leave no journal behind, idempotent replay, the restored balance, and voiding the bill afterwards. The Vietnamese posting and VAT-review integration suites still pass on the same database.
- A focused Playwright run (`apps/e2e/tests/focused-ux/vendor-bill-correction.spec.ts`) used synthetic API responses in English and German (1440 px) and Vietnamese (390 px). It checks the request payloads and the screen after each step.

## UI review

[Paid bill (en)](686-assets/paid-bill-en.png) · [Reverse payment (de)](686-assets/reverse-payment-dialog-de.png) · [Reverse payment (vi, phone)](686-assets/reverse-payment-dialog-vi.png) · [Payment reversed (en)](686-assets/payment-reversed-en.png) · [Payment reversed (vi, phone)](686-assets/payment-reversed-vi.png) · [Correct bill (en)](686-assets/correct-bill-dialog-en.png) · [Bill voided (de)](686-assets/bill-voided-de.png)

In German both the voided bill and a reversed payment read _Storniert_, which matches the accounting term for both.
