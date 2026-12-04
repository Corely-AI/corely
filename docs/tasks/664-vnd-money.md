# 664 Whole-đồng amounts in Accounting and Invoices

## Tracking and outcome

- [Issue #664](https://github.com/Corely-AI/corely/issues/664) is the first implementation issue for [the Vietnamese accounting pilot](https://github.com/Corely-AI/corely/issues/663).
- Branch `664-vnd-money` targets `development` from `d7f9410de901149e1724297543a9bf128cffd6ae`.
- Invoice and journal `*Cents` fields represent integer minor units. One VND minor unit is one đồng. Existing two-decimal currency values keep their original scale.
- The Vietnam tax rules and statutory e-invoice integration are tracked in [#667](https://github.com/Corely-AI/corely/issues/667) and [#668](https://github.com/Corely-AI/corely/issues/668).

## Storage and compatibility

The checked-in Prisma migration widens journal amounts, invoice prices, payments and credits to `DECIMAL(16, 0)`. It preserves existing integers. Adapters keep database decimals out of number-based wire contracts and reject values outside the supported exact range. VND invoice amounts support up to `Number.MAX_SAFE_INTEGER` minor units. Existing invoice currencies retain their command limits.

## Verification

| Check                                                                                                                                                            | Result                                                                                                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm prisma:generate`                                                                                                                                           | Generated the Prisma client successfully.                                                                                                                                                                                                   |
| `pnpm prisma:migrate` against isolated Docker PostgreSQL 16                                                                                                      | Applied the prior migrations, seeded representative EUR rows, applied the new migration and verified the stored values. Reads returned exactly `2500000001` after testing widened journal, invoice line, invoice payment and credit writes. |
| `pnpm --filter @corely/contracts exec vitest run src/__tests__/money-amount.spec.ts`                                                                             | Both shared money tests passed.                                                                                                                                                                                                             |
| `pnpm --filter @corely/contracts typecheck`                                                                                                                      | Passed.                                                                                                                                                                                                                                     |
| `pnpm arch:check`                                                                                                                                                | Passed.                                                                                                                                                                                                                                     |
| Invoice tax snapshot and payment integration in isolated PostgreSQL 16                                                                                           | Exercised 12,345 VND and 2,500,000,001 VND through draft, issuance with a tax fixture, payment, reload and the Vietnamese PDF view model. Existing EUR cases ran in the same suite.                                                         |
| `pnpm --filter @corely/api exec vitest run src/modules/accounting/domain/journal-entry-money.spec.ts src/modules/accounting/__tests__/journal-money.int.test.ts` | Seven tests passed with `ACCOUNTING_TEST_DATABASE_URL` set to a migrated, disposable PostgreSQL 16 database. Covered VND and EUR posting, trial balance, general ledger, and out-of-range validation.                                       |
| `pnpm --filter @corely/api exec vitest run src/modules/tax/application/services/__tests__/tax-engine.service.test.ts`                                            | Eleven tests passed. Real VND issuance requires a Vietnam tax configuration.                                                                                                                                                                |

## UI review

The Backoffice journal list displayed 2,500,000,001 VND and EUR 123.45 from synthetic journal responses in Vietnamese. [Journal list](664-assets/journal-vnd-eur-desktop.png)

The focused Invoice surface was exercised against synthetic responses. On a 1440 × 980 desktop in Vietnamese, fractional VND input produced a validation error, the draft submitted exactly 2,500,000,001 VND, and the invoice list displayed VND alongside EUR. On a 390 × 844 phone viewport, the payment dialog sent exactly 12,345 VND. [Draft](664-assets/invoice-vnd-draft-desktop.png) · [Validation](664-assets/invoice-vnd-invalid-desktop.png) · [Invoice list](664-assets/invoice-vnd-eur-list-desktop.png) · [Mobile payment](664-assets/invoice-vnd-payment-mobile.png)

## Pilot rollout and recovery

Before enabling VND in a pilot, reconcile any VND records previously entered through direct Accounting API calls against their source documents. The migration keeps stored values verbatim, so any historical scale corrections require evidence and a reviewed accounting adjustment.

Pilot activation also depends on the trusted Accounting scope, legal-entity binding and permissions in [#665](https://github.com/Corely-AI/corely/issues/665) and [#666](https://github.com/Corely-AI/corely/issues/666). The existing Accounting controller derives scope from the request and its authentication guard needs to be enforced before pilot use.

For a write pause, keep the widened database and the VND-aware application version serving reads. Isolate the pilot deployment, block invoice and Accounting mutations at its ingress, and pause its finance workers while preserving invoice history and report reads. Verify the pause and the read paths with a synthetic record before using it operationally. Resume from the existing rows after reconciling pending commands. Downcasting a column would lose support for amounts already stored above the former range.
