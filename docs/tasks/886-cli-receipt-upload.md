# 886 Upload expense receipts from the Corely CLI

## Tracking and outcome

- [Issue #886](https://github.com/Corely-AI/corely/issues/886) follows CLI sign-in in [#469](https://github.com/Corely-AI/corely/issues/469) and the receipt inbox in [#516](https://github.com/Corely-AI/corely/issues/516).
- Branch `886-cli-receipt-upload` targets `development` at `065de33b3`.
- A signed-in CLI user can add a PDF, JPEG or PNG receipt to their own receipt inbox and list that inbox.
- Out of scope: completing or submitting a draft from the CLI, receipt reading, bulk folder upload, Backoffice changes, npm publication and deployment.

## Reuse and plan

Expenses already owns receipt drafts. `ExpenseReceiptEmail` gains an `upload` method next to email intake. It reuses the draft store in extension storage, the private original storage behind `ExpenseReceiptDocumentsPort`, the file-signature checks shared with email intake, and the existing audit port. No table, migration or new record type is added.

- `POST /expense-receipts` takes base64 JSON (`UploadExpenseReceiptSchema` in `packages/contracts`). The draft is assigned to the uploader, so it follows the existing claimant visibility, completion and submission rules. Upload requires `expenses.read` and `expenses.write` and does not depend on the email forwarding setting.
- The draft ID derives from the tenant, workspace, user, upload key and file hash. A retry with the same key and file returns the existing draft. Each attempt stages its original under its own attempt ID. A failed or superseded attempt removes only its own copy, after checking that no document registered it, so it cannot remove the original of an overlapping retry.
- `ExpenseReceiptEmailController` opts into `CliSessionGuard`, as the CRM controllers do. The `app.corely.one` ingress forwards only `/sso/cli/expense-receipts`, so settings, assignment, editing and submission stay unreachable from the CLI.
- Direct uploads are limited to 2 MiB because they travel as base64 JSON through the ingress. The API checks the decoded size. Vercel documents a 4 MB request body limit for Routing Middleware, and a 2 MiB file encodes to about 2.8 MB. Email intake keeps its 10 MiB limit. Uploads use the 55-second ingress timeout and a 60-second CLI timeout.
- CLI: `corely expenses receipts upload <file>` and `corely expenses receipts list`, version 0.3.0.

## Verification

Checked on `065de33b3` plus this change, Windows 11, Node 22.21.1, Docker 29.9.2.

| Command or manual check                                                                                                    | Result and limits                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm exec vitest run --workspace ./vitest.workspace.int.ts expense-receipt-upload expenses-access` after `pnpm build:api` | 14 passed with disposable Docker PostgreSQL: 8 new upload tests and the 6 existing expense access tests. The upload tests cover the private original, claimant-only visibility, audit entry, retry, permissions, foreign workspace, rejected files, the exact size limit, an overlapping retry beside a failed attempt, cleanup after a failed write and CLI session access. |
| `pnpm exec tsx --test apps/cli/src/expense-receipt-commands.test.ts` with the four existing CLI test files                 | 49 passed, 5 of them new.                                                                                                                                                                                                                                                                                                                                                    |
| `pnpm exec vitest run --workspace ./vitest.workspace.ts corely-sso-ingress`                                                | 11 passed, 1 of them new.                                                                                                                                                                                                                                                                                                                                                    |
| `pnpm --filter @corely/api typecheck`, `pnpm --filter @corely/contracts typecheck`, `pnpm --filter corely-cli typecheck`   | Passed.                                                                                                                                                                                                                                                                                                                                                                      |
| `pnpm arch:check`, ESLint and Prettier on the changed files                                                                | Passed. ESLint ignores the test files.                                                                                                                                                                                                                                                                                                                                       |
| `pnpm --filter corely-cli build`, then `node apps/cli/dist/index.mjs`                                                      | Reports version 0.3.0 and lists the receipt commands in `--help`. A missing `--workspace` and an unsupported `--data` flag return exit code 2 with a JSON usage error.                                                                                                                                                                                                       |
| Upload against a deployed instance                                                                                         | Not run. `app.corely.one` does not have this API or ingress route yet.                                                                                                                                                                                                                                                                                                       |
| `expense-receipt-email.int.test.ts`                                                                                        | Not run. It needs a prepared `EXPENSE_RECEIPT_TEST_DATABASE_URL` database and skips without one. Email intake code is unchanged.                                                                                                                                                                                                                                             |
| Web app typecheck and full `pnpm lint` / `pnpm test:unit`                                                                  | Not run. The ingress change is covered by its spec.                                                                                                                                                                                                                                                                                                                          |

## UI/UX evidence

Not applicable to Backoffice: no screen changes. Uploaded drafts appear in the existing **Expenses → Emailed receipts** inbox, whose label still refers to email.

## Impact and remaining work

- Deploy the API and the `apps/web` ingress before publishing CLI 0.3.0. Against an older instance the command fails with a request error and stores nothing.
- No configuration or data changes. Rollback is a redeploy of the previous API and ingress. Drafts already uploaded stay in the inbox.
- The 2 MiB limit follows the documented 4 MB body limit of the ingress host. It was not exercised on the production host. Upload a file close to 2 MiB during release.
