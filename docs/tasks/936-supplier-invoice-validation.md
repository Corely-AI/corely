# 936 Supplier invoice validation

## Tracking and outcome

- [Issue #936](https://github.com/Corely-AI/corely/issues/936), part of [finance epic #944](https://github.com/Corely-AI/corely/issues/944).
- Branch `936-supplier-invoice-validation` targets `development`. The current base includes [recurring purchase orders #950](https://github.com/Corely-AI/corely/issues/950).
- [Pull request #981](https://github.com/Corely-AI/corely/pull/981)
- Suppliers see actionable errors beside the affected inputs. Submission focuses the first marked field. Suppliers can submit VND invoices above 20 million VND and can leave the original attachment blank.

## Implementation

The public Backoffice route uses validation paths from the Purchasing contracts and the API's Problem Details responses. The server validates the full invoice amount using the linked purchase order's currency. Supplier payloads retain the existing scale of 100. The vendor bill repository uses the existing whole-dong and expanded-column storage paths.

For composed requests, the database accepts a completed submission with its fingerprint even when no original is attached. Original files that are supplied go through the existing content checks. See [supplier invoice requests](../backend/supplier-invoice-requests.md) for deployment order and the wide-money rollout prerequisite.

The form prefills editable billing details from the latest submission before link issuance for the same tenant, workspace, supplier, and current invitation recipient. Bank details use the latest eligible submission in the new order's currency. A new recipient receives the supplier profile defaults. Invoice-specific fields and original files stay with their own bill.

## Verification

| Check                                                                                                                                                                                                  | Result                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @corely/data exec prisma migrate deploy` against disposable Docker PostgreSQL                                                                                                           | Optional-original migration applied.                                                                                                                              |
| `pnpm exec vitest run src/modules/purchasing/__tests__/supplier-invoice-request.int.test.ts src/modules/purchasing/application/validate-vendor-bill-original.spec.ts` from the API workspace in Docker | 17 passed. Covered editable prefills, recipient isolation, link issuance cutoff, currency-specific bank details, exact 10 MiB uploads, and invoice amount limits. |
| `pnpm arch:check`                                                                                                                                                                                      | Passed.                                                                                                                                                           |

## UI/UX evidence

The local Docker Backoffice served `/supplier/invoice-request` with synthetic review and submit responses. The browser checks covered the first-error focus, accessible field descriptions, amount formatting, service period, bank transfer guidance, and removing a rejected file before succeeding without it.

- [Bank details and keyboard focus](./936-assets/bank-errors-en-desktop.png) on English desktop, 1440 × 900.
- [Price and service-period errors](./936-assets/price-and-service-errors-de-mobile.png) and [optional upload rejection](./936-assets/original-error-de-mobile.png) on German mobile, 390 × 844.
- [Saved payment details](./936-assets/saved-bank-details-en-desktop.png) on English desktop, 1440 × 900. The browser test edits the billing address and local account number before submitting the new invoice.
- [Billing prefill for a different currency](./936-assets/billing-prefill-other-currency-de-mobile.png) on German mobile, 390 × 844. Prior billing details are visible and the bank fields are blank.
