# #987 Customer Helpdesk queue

## Tracking and outcome

- [Issue #987](https://github.com/Corely-AI/corely/issues/987) belongs to [epic #986](https://github.com/Corely-AI/corely/issues/986). It has no implementation prerequisites.
- Branch `987-customer-helpdesk-queue` targets `development`. The initial base was `d08e056ad47ded752b00a9107b33153579ac2e30`. The refresh integrates `efe7385a8f51f5af995486e057bb5f27db5d978a`, including the receiving-address and scheduled-agent PRs. [PR #1003](https://github.com/Corely-AI/corely/pull/1003)
- Workspace owners and admins can opt into a separate customer queue and designate reviewers. An authorized operator can log and work a conversation manually.
- Email intake, outbound replies and AI proposals are delivered by later issues. This change has no live configuration actions.

## Reuse and plan

The Issues owner reuses the Helpdesk repository, ticket lifecycle, private Documents adapter, audit, response-target events, and transactional outbox. The customer queue has its own authorization, workspace setting, and contact projection. The existing IT and generic Issues routes retain their contracts. See the [Helpdesk guide](../backend/helpdesk.md#customer-support-queue) for permissions, storage, and rollback.

## Verification

| Command or manual check                                                                                                      | Result and limits                                                                                                                                                                                                                                                                                                  |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm install --frozen-lockfile --prefer-offline`                                                                            | Installed dependencies in the isolated ticket worktree.                                                                                                                                                                                                                                                            |
| `pnpm prisma:generate` and `pnpm --filter @corely/contracts build`                                                           | Passed on the customer support schema.                                                                                                                                                                                                                                                                             |
| `pnpm prisma:migrate`                                                                                                        | Applied all 41 migrations to a clean isolated PostgreSQL 16 Docker database. A second isolated database ran the verified base migrations, received a synthetic legacy IT ticket, and then applied the customer migration. The existing ticket retained its IT scope.                                               |
| `pnpm --filter @corely/api typecheck`, `pnpm --filter @corely/web typecheck`, `pnpm --filter @corely/web-features typecheck` | Passed.                                                                                                                                                                                                                                                                                                            |
| Targeted Vitest Helpdesk and AI draft unit tests                                                                             | 40 passed across six rule, intake, queue, attachments, first-response target, and IT draft files.                                                                                                                                                                                                                  |
| `vitest run --workspace ./vitest.workspace.int.ts support-tickets.int.test.ts`                                               | Nine passed against isolated Docker PostgreSQL. Covers customer and IT isolation, private attachment access, distinct workspace settings, grant revocation, competing edits, retry and audit privacy.                                                                                                              |
| Local Docker API and Backoffice builds                                                                                       | Passed. The API was rebuilt in its container after the report projection typecheck correction.                                                                                                                                                                                                                     |
| `pnpm --dir apps/e2e exec playwright test --config playwright.helpdesk.config.ts customer-support.e2e.spec.ts`               | One passed against the isolated Docker API, production Backoffice preview and PostgreSQL. Covers default-off settings, explicit opt-in and reviewer designation, manual intake, assignment, priority, search, private notes, stale-edit recovery by keyboard, lifecycle, cross-workspace scope and revoked grants. |

## Workspace navigation follow-up

The existing Docker build reproduced a visible customer sidebar link in a disabled workspace. The Backoffice now uses the customer access query to filter its sidebar and command palette. Both Helpdesk browser tests passed in the rebuilt Docker preview. The customer flow reached the settings through Workspace Settings and verified the sidebar entry disappears after disabling the queue and returns after re-enabling it. The IT browser flow passed with synthetic data. Its optional GCS upload retry was skipped because a storage emulator was absent. The AppSidebar unit suite passed all 21 tests.

## Development refresh

The refreshed Backoffice workspace settings showed both the receiving-address card and customer queue settings in the same admin workspace. The customer journey passed using `HELPDESK_E2E_WEB_ORIGIN`, and the existing IT journey passed using `HELPDESK_E2E_WEB_URL`, against the rebuilt Docker API and Backoffice preview. The PostgreSQL Helpdesk and receiving-route suites passed 11 tests across two disposable databases.

## UI/UX evidence

The Playwright captures use the local production Backoffice preview, English, synthetic data and the Europe/Berlin timezone. They show the customer operator and workspace administrator.

- [Desktop customer queue](./987-customer-helpdesk-queue-assets/customer-queue-desktop.jpg), 1440 × 900. Search returned the logged question with its channel, age, status, priority, next action, and first-response target.
- [Phone stale-note recovery](./987-customer-helpdesk-queue-assets/customer-stale-note-phone.jpg), 390 × 844. A competing edit prompted the operator to retry while retaining the typed note. Keyboard submission, retry, and absence of horizontal overflow were verified.
- [Disabled customer support settings](./987-customer-helpdesk-queue-assets/customer-settings-disabled-desktop.jpg), 1440 × 900. The saved setting hides the customer queue from the sidebar, with settings and IT navigation available to the workspace administrator.

## Impact and remaining work

The customer queue is disabled by default. A pre-#987 application build cannot safely distinguish stored customer records from internal IT records while Helpdesk is active. The guide documents the rollback boundary. Customer email handling is a later-ticket dependency and remains outside this branch.
