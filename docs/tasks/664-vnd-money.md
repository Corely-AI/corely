# 664 Whole-đồng amounts in Accounting and Invoices

## Tracking and outcome

- [Issue #664](https://github.com/Corely-AI/corely/issues/664) is the first implementation issue for [the Vietnamese accounting pilot](https://github.com/Corely-AI/corely/issues/663).
- Branch `664-vnd-money` targets `development` from `d7f9410de901149e1724297543a9bf128cffd6ae`.
- Invoice and journal `*Cents` fields represent integer minor units. One VND minor unit is one đồng. Existing two-decimal currency values keep their original scale.
- The Vietnam tax rules and statutory e-invoice integration are tracked in [#667](https://github.com/Corely-AI/corely/issues/667) and [#668](https://github.com/Corely-AI/corely/issues/668).

## Storage and compatibility

The checked-in Prisma migration adds nullable `DECIMAL(16, 0)` columns for journal amounts, invoice prices, payments and credits. The original columns and amounts are preserved, with no table backfill. Adapters read both storage forms. VND invoice amounts support up to `Number.MAX_SAFE_INTEGER` minor units after the deployment enables expanded writes. Existing invoice currencies retain their command limits.

## Verification

| Check                                                                                                                                                            | Result                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm prisma:generate`                                                                                                                                           | Generated the Prisma client successfully.                                                                                                                                                                                                                |
| `pnpm --filter @corely/data exec prisma migrate deploy` in isolated Docker PostgreSQL 16                                                                         | Applied the checked-in migrations to two fresh databases. An upgrade fixture retained the physical storage identity of all four populated tables, preserved existing integers, accepted legacy writes, and read the expanded value `2500000001` exactly. |
| `pnpm --filter @corely/contracts exec vitest run src/__tests__/money-amount.spec.ts`                                                                             | Both shared money tests passed.                                                                                                                                                                                                                          |
| `pnpm --filter @corely/contracts typecheck`                                                                                                                      | Passed.                                                                                                                                                                                                                                                  |
| `pnpm arch:check`                                                                                                                                                | Passed.                                                                                                                                                                                                                                                  |
| Invoice tax snapshot and payment integration in isolated PostgreSQL 16                                                                                           | Exercised 12,345 VND and 2,500,000,001 VND through draft, issuance with a tax fixture, payment, reload and the Vietnamese PDF view model. Existing EUR cases ran in the same suite.                                                                      |
| `pnpm --filter @corely/api exec vitest run src/modules/accounting/domain/journal-entry-money.spec.ts src/modules/accounting/__tests__/journal-money.int.test.ts` | Seven tests passed with `ACCOUNTING_TEST_DATABASE_URL` set to a migrated, disposable PostgreSQL 16 database. Covered VND and EUR posting, trial balance, general ledger, and out-of-range validation.                                                    |
| `pnpm --filter @corely/api exec vitest run src/modules/tax/application/services/__tests__/tax-engine.service.test.ts`                                            | Eleven tests passed. Real VND issuance requires a Vietnam tax configuration.                                                                                                                                                                             |

## UI review

The Backoffice journal list displayed 2,500,000,001 VND and EUR 123.45 from synthetic journal responses in Vietnamese. [Journal list](664-assets/journal-vnd-eur-desktop.png)

The focused Invoice surface was exercised against synthetic responses. On a 1440 × 980 desktop in Vietnamese, fractional VND input produced a validation error, the draft submitted exactly 2,500,000,001 VND, and the invoice list displayed VND alongside EUR. On a 390 × 844 phone viewport, the payment dialog sent exactly 12,345 VND. [Draft](664-assets/invoice-vnd-draft-desktop.png) · [Validation](664-assets/invoice-vnd-invalid-desktop.png) · [Invoice list](664-assets/invoice-vnd-eur-list-desktop.png) · [Mobile payment](664-assets/invoice-vnd-payment-mobile.png)

## Pilot rollout and recovery

Before enabling VND in a pilot, reconcile any VND records previously entered through direct Accounting API calls against their source documents. The migration keeps stored values verbatim, so any historical scale corrections require evidence and a reviewed accounting adjustment.

Pilot activation also depends on the trusted Accounting scope, legal-entity binding and permissions in [#665](https://github.com/Corely-AI/corely/issues/665) and [#666](https://github.com/Corely-AI/corely/issues/666). The existing Accounting controller derives scope from the request and its authentication guard needs to be enforced before pilot use.

Deploy the additive migration and then upgrade all API and worker readers before setting `CORELY_ENABLE_WIDE_MONEY=true`. Until the first expanded write, finance writes with the flag off stay within the original storage range and old readers see the same data. The migration fails quickly if the schema locks cannot be acquired. Verify the dual-format readers with synthetic transactions before accepting larger amounts.

After the first expanded write, retain the additive migration and the expanded values. Disable the flag to stop new wide source amounts. Compatible builds can still edit an unchanged wide draft, preserve recorded settlements, and reverse a posted wide journal by copying its stored amounts exactly. Roll back only to a compatible API and worker build that reads both storage forms. If a compatible build is unavailable, pause affected finance workflows while restoring one, then verify the wide records against their invoice and journal sources before resuming. Legacy readers see the placeholder `0` for an expanded value, so they can be used again only if reconciliation independently establishes that no expanded values exist. A column drop or conversion to `Int` would lose valid posted amounts.

## Review follow-up

- Reapplying the migration to four populated tables in disposable PostgreSQL 16 preserved their physical storage and exact legacy values. New legacy writes and wide invoice prices and credits still worked. A negative wide credit was rejected.
- After disabling expanded writes, existing wide settlements remain readable and ordinary in-range payments and credits still work. New wide source amounts are rejected without advancing the invoice revision.
- A VND draft can retain already stored wide lines while expanded writes are paused, including when the editor resubmits those lines under new IDs. Saving with an additional wide line still rolls back.
- Reversals copy the original currency even for historical mismatches. Number allocation and journal writes roll back together. Ledger reports sum exact minor units and the numeric trial balance asks for a shorter date range if a gross total exceeds its representation limit.
- Legacy tax filing sources use the filing currency and save snapshots, filing metadata, and the recalculation event together. A failed recalculation leaves the previous filing intact.
- Legacy tax filing snapshots write in bounded batches within that transaction. A 2,501-document PostgreSQL case verified that an existing snapshot retains its ID, version, and breakdown after refresh.
- The journal-number migration builds the per-ledger unique index concurrently before retiring the global index with a short lock timeout. The upgrade fixture kept both populated rows and their physical table identity. Two ledgers could then use the same formatted number, while a duplicate within one ledger still failed.
