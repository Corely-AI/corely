# 863 CRM lead editing in the Corely CLI

## Tracking and outcome

- [Issue #863](https://github.com/Corely-AI/corely/issues/863) follows CLI CRM access in [#775](https://github.com/Corely-AI/corely/issues/775) and npm distribution in [#728](https://github.com/Corely-AI/corely/issues/728).
- Branch `863-crm-cli-lead-editing` targets `development` at `4345f3df0`.
- The CLI can read a lead, edit selected fields, link an existing person or organization, change status, and create and read back a timeline note.

## Reuse and implementation

CRM owns the lead and its edit version. The new field PATCH shares the existing
optimistic version with links and checks the lead's current status in its write.
The persistence adapter writes the supplied fields and increments the version.
The update, audit entry, outbox event and idempotency receipt share a transaction.
Party still resolves the existing person and organization records for linking.
The CLI uses the existing CRM ingress, workspace selection, and status, link,
activity and timeline routes.

## Verification

`pnpm exec vitest run --workspace ./vitest.workspace.int.ts crm-cli-access.int.test.ts crm-search.int.test.ts`
passed all eight tests with disposable Docker PostgreSQL. The tests cover the
synthetic lead workflow, stale writes and retry, foreign workspace and record
access, and CRM permissions. The ingress suite (`corely-sso-ingress.spec.ts`)
passed all ten tests.

| Check                                                                                                                                                            | Result                                                                                                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm exec tsx --test --test-reporter=dot apps/cli/src/crm-commands.test.ts apps/cli/src/crm-import-commands.test.ts apps/cli/src/crm-audience-commands.test.ts` | 43 passed.                                                                                                                                    |
| Contracts build, CLI build, CLI and API typechecks, and `pnpm arch:check`                                                                                        | Passed.                                                                                                                                       |
| Targeted ESLint                                                                                                                                                  | Zero errors. The test files are ignored by ESLint. Existing warnings in `crm-core.providers.ts` remain.                                       |
| Clean tarball installs on Windows and Linux (Docker)                                                                                                             | Both reported version 0.2.0 and displayed the lead help. Windows returned the expected exit code 2 and JSON error for a missing edit payload. |
| `npm publish ./tmp/863/corely-cli-0.2.0.tgz --dry-run`                                                                                                           | Passed. The public registry reported 0.1.0, and `npm whoami` returned HTTP 401.                                                               |

## UI/UX evidence

[Terminal output from the installed tarball](863-assets/cli-lead-help.png) shows
the lead commands, note and timeline help, and a missing-payload error with a
synthetic lead ID. The command help and local usage error require no account.

## Impact and remaining work

The [lead walkthrough](../backend/corely-cli.md#edit-a-lead-and-add-a-timeline-note)
requires CLI 0.2.0 and an instance running the updated API. Deploy the API
before publishing from the reviewed source with an authorized npm publisher.
The existing lead storage covers this change. After publication, install by
package name in a clean environment and run the walkthrough in a test workspace.
