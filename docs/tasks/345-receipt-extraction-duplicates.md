# 345 Prepare receipt extraction and duplicate-review suggestions

## Tracking and outcome

- Issue and parent/dependencies: [#345](https://github.com/Corely-AI/corely/issues/345) (EXP-04),
  epic [#292](https://github.com/Corely-AI/corely/issues/292). Builds on #344.
- Branch and intended PR base: `345-receipt-extraction-duplicates` → `344-claim-reimbursement-export`.
- Goal: less typing for employees and a useful comparison for reviewers, without handing any
  decision to AI.
- Scope exclusions: automatic submission or approval, fraud scoring, image similarity, tax
  extraction, comparison with business expenses.
- Promotion: REL-04 (#334) is still open. This is the bounded direction recorded in the
  [promotion criteria](../products/corely/p2-promotion-criteria.md#ep-expenses--292), not pilot
  evidence.

## Reuse and plan

Canonical description: [Expense claims, Suggestions](../backend/expense-claims.md#suggestions).

| Existing part                                  | Decision                                                                           |
| ---------------------------------------------- | ---------------------------------------------------------------------------------- |
| AI SDK, `AI_MODEL_*` settings, prompt registry | Reused, as for website page generation. No new setting or provider                 |
| `ai-copilot` app entitlement                   | Reused as the switch for AI features                                               |
| Copilot tools, `expense_create_draft`          | Not used. A receipt reader needs no tools, and that tool creates business expenses |
| Documents                                      | `ExpenseReceiptDocumentsPort` gains `read`, on top of the existing private storage |
| Claim draft update                             | The only way a suggestion reaches a claim                                          |

## Acceptance

| Criterion                                                                       | State                                             |
| ------------------------------------------------------------------------------- | ------------------------------------------------- |
| Original preserved; fields and category with source and uncertainty             | Implemented and tested                            |
| Person confirms before a draft changes; money uses deterministic logic          | Implemented and tested. Claims have no tax fields |
| Duplicates name their records, never delete or declare fraud, respect access    | Implemented and tested                            |
| Receipt text cannot use tools or change bank details; manual entry always works | Implemented and tested                            |

## Verification

Checked on 12 December 2026 with Node 24 and the disposable PostgreSQL 17 container.

| Command or manual check                                                                                   | Result and limits                                                                                                                                                                                                                                                                           |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vitest run src/modules/expenses/__tests__/claims` with `EXPENSE_CLAIM_TEST_DATABASE_URL`                 | Passed. New: printed amounts in several formats, dates whose day, month or year does not match the receipt, ambiguous and unsupported values, instructions on a receipt, ordinary repeats that are not duplicates, access to readings and duplicates, AI off, provider and storage failure. |
| AI SDK adapter with the SDK's mock model                                                                  | Passed. The request contains the file and the instructions only, no tools; answers outside the schema are rejected.                                                                                                                                                                         |
| `tsc --noEmit` for `services/api` and `apps/web`; ESLint and Prettier on changed files; `pnpm arch:check` | Passed.                                                                                                                                                                                                                                                                                     |
| `playwright test --config playwright.expense-claims.config.ts`                                            | 16 journeys passed, 4 of them new, against a production web build and a synthetic API, with automated WCAG 2.1 A/AA and overflow checks.                                                                                                                                                    |
| Reading with a real AI provider                                                                           | **Not done.** The fixtures are prepared model answers, so they test what Corely does with an answer, not how well a model reads receipts.                                                                                                                                                   |

The browser journeys do not call the real API.

## UI/UX evidence

Built Backoffice in Chromium with synthetic data. Desktop 1280 × 720, mobile 390 × 844.

- [Choosing values from a receipt](345-assets/claim-reading-desktop.png)
- [Instructions printed on a receipt, German, mobile](345-assets/claim-reading-untrusted-de-mobile.png)
- [Possible duplicate for a reviewer](345-assets/claim-duplicates-desktop.png)

German and Vietnamese texts have not been reviewed by a native speaker.

## Impact and remaining work

- No migration and no new environment variable.
- Where AI is enabled, receipts can contain personal data that goes to the configured provider.
  Confirm the provider agreement before enabling it for a customer.
- Open: measure accuracy with real receipts and a real provider, a retention period for stored
  readings, and a request limit if usage needs one.
