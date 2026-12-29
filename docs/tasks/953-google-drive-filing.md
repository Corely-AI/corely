# 953 Google Drive filing

## Tracking and outcome

- [Issue #953](https://github.com/Corely-AI/corely/issues/953) in [Finance Inbox #944](https://github.com/Corely-AI/corely/issues/944).
- Branch `953-google-drive-filing` targets `development`.
- [Draft PR #970](https://github.com/Corely-AI/corely/pull/970).
- Workspace admins can connect, validate a selected folder and preview file names. Authorized record users can file approved originals, optionally add a generated bill summary, and see filing history and recovery actions.

## Reuse and plan

Integrations owns Google connections and workspace destinations. Purchasing, Expenses and Expense Claims expose scoped reads of eligible revisions and private originals. Jobs use the existing transactional outbox with a stable per-document key and a reserved Drive file ID. See [Google Drive filing](../backend/google-drive-filing.md) for user workflows, installation settings and rollback.

## Verification

Fixture workspaces, credentials, documents and provider responses are synthetic. Google OAuth, Google Picker and live Drive operations require a future provider acceptance run. The browser test intercepts the consent URL.

| Check                                                                                                                      | Result                                                                                                                                                                                                                  |
| -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm exec vitest run --workspace ./vitest.workspace.ts --maxWorkers 1 --minWorkers 1 google-drive-filing.spec.ts`         | Six cases passed, covering isolated destinations, identical names, naming validation and the year boundary, concurrent retries, corrections, disconnection, moved files, destination changes and exact multipart bytes. |
| `pnpm exec vitest run --workspace ./vitest.workspace.int.ts --maxWorkers 1 --minWorkers 1 google-drive-filing.int.test.ts` | Two cases passed against migrated Docker PostgreSQL using `GOOGLE_DRIVE_TEST_DATABASE_URL` and fake Google responses, covering workspace-scoped consent, authorization, consent replay and concurrent filing replay.    |
| `pnpm exec vitest run --workspace ./vitest.workspace.int.ts --maxWorkers 1 --minWorkers 1 di-smoke.int.test.ts`            | Ten application dependency-injection tests passed.                                                                                                                                                                      |
| `pnpm --filter @corely/web build`                                                                                          | Production Backoffice bundle built with `VITE_API_BASE_URL=/api`, using the existing bundle-size warnings.                                                                                                              |
| `pnpm --filter @corely/e2e exec playwright test -c playwright.google-drive-filing.config.ts`                               | Two scenarios passed in Edge against the Backoffice served by local Docker Nginx. Use `GOOGLE_DRIVE_TEST_BASE_URL` to point the tests at that server.                                                                   |
| `pnpm arch:check`                                                                                                          | Passed.                                                                                                                                                                                                                 |

Prisma generated the client and applied the checked-in migrations to disposable Docker PostgreSQL.

## UI/UX evidence

Workspace settings and approved vendor bill detail use the Backoffice's existing layout. Edge tests use English and reduced motion.

- Workspace settings as a synthetic administrator at 390 × 844. [Shared folder and naming preview](./953-assets/mobile-folder-preview.png) and [reconnected account](./953-assets/mobile-reconnected.png).
- Approved vendor bill detail as a synthetic finance user at 1440 × 900. [Original and summary preview](./953-assets/desktop-source-preview.png) and [filed original link](./953-assets/desktop-filed.png).

## Impact and remaining work

The migration adds a Google Drive connection kind to the existing integration enum. Workspace destination and job state use scoped extension storage. The integration starts disabled and leaves manual exports and approval paths available. No provider data or production environment was changed.
