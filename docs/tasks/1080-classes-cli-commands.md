# 1080 Tutor can manage classes from the Corely CLI

## Tracking and outcome

- Issue: [#1080](https://github.com/Corely-AI/corely/issues/1080). No parent or dependency.
- Branch and intended PR base: `1080-classes-cli-commands`, cut from `development` at `404715283`.
- PR: [#1082](https://github.com/Corely-AI/corely/pull/1082) (Draft).
- Goal: a signed-in tutor sets up a program and runs a class from the CLI with the same
  permissions and validation as Backoffice.
- Scope exclusions: billing, applications, delegated agent operations, lesson content, storage
  changes and the portal. See the issue.

## Reuse and plan

- Owner: the `classes` module. Its HTTP routes and contracts are unchanged. The nine teaching
  writes that read a retry key now run through `helpers/keyed-write.ts`.
- CLI: `apps/cli/src/crm-commands.ts` already maps actions onto routes. Its parser, runner and
  help now take a route group, and `classes-commands.ts` adds only a route table. CRM command
  behaviour and messages are unchanged.
- Ingress: `apps/web/backoffice-proxy.js` forwards an exact list of classes paths for each
  method. Any other path below `/sso/cli/classes` returns 404 at the proxy.
- API: the two teaching controllers opt in to `CliSessionGuard`, as the CRM controllers do. Every
  route keeps its path and `RequirePermission`. Billing settings, billing runs, billing plans and
  applications moved to two controllers without that guard, so the API refuses a CLI session on
  them whatever the ingress forwards.
- App enablement: every signed-in classes route, the teacher dashboard included, now needs the
  Classes app to be enabled, for web and CLI callers. It is the same check that decides whether the
  menu shows Classes. The service-token route `/internal/classes` is unchanged.
- Retry keys: only the creates and `attendance set` are marked as deduplicated, matching the use
  cases that read an idempotency key. Other writes are sent once.
- Atomic writes: those nine use cases save their records, audit entry, events and retry result in
  one transaction and lock the key first, so an automatic or manual repeat cannot add a second
  record. They reuse `UnitOfWorkPort` and the idempotency store's `lock`. The port takes an
  optional timeout, because a long session series can need more than Prisma's 5 second default.
- Repeats: the month lock for `sessions create` and `attendance set` is checked only when there is
  no stored result, so a repeat returns the first result after the month is locked. A repeated
  `groups create` with a start or end date no longer fails.
- Session update: the session, its audit entry and attendance filled in by the `AUTO_FULL` setting
  are saved in one transaction. Before, a failure left the session done without attendance, and a
  repeat did not fill it.
- Key scope: the stored action name includes the workspace. Callers choose the key but not the
  action, so no key can match another workspace's result. Results stored under the plain action
  before the deployment are still returned, but only when the record belongs to the caller's
  workspace.

Observed and left unchanged:

- `UpsertEnrollmentUseCase` stores the student and payer IDs without checking that the records
  exist.

Acceptance item on students: `corely crm identities create` always creates a person with the
`CONTACT` role (`crm-identities.controller.ts`). The Students screen and the class group's
student picker list the `STUDENT` role. A person created from the CLI can be enrolled by ID but
does not show up as a student. Adding students from the CLI needs its own change.

## Verification

Checked on the branch with Node 22.21.1 and Docker 29.9.2 on Windows.

| Command or manual check                                                                                                         | Result and limits                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm exec tsx --test "apps/cli/src/*.test.ts"`                                                                                 | 91 passed, 8 of them new in `classes-commands.test.ts`. The existing CRM cases pass unchanged.                                                                                                                                                                          |
| `pnpm exec vitest run --config vitest.config.ts src/app/corely-sso-ingress.spec.ts` in `apps/web`                               | 19 passed, 2 of them new: every forwarded classes route, and billing, applications and unlisted paths refused.                                                                                                                                                          |
| `pnpm exec vitest run --config vitest.config.ts src/modules/classes/__tests__/classes-cli-access.int.test.ts` in `services/api` | 1 passed against a PostgreSQL container: ingress required, program created and retried, one key used in two workspaces, workspace isolation, permissions, 12 web-only routes refused for a CLI session, and every checked route refused while the app is off.           |
| `pnpm exec vitest run --config vitest.config.ts src/modules/classes/__tests__/keyed-writes.int.test.ts` in `services/api`       | 8 passed against a PostgreSQL container: simultaneous requests with one key, a key containing another workspace's identifier, rollback and clean repeat after a failed write, results stored before the scope change for all nine writes, and a series of 731 sessions. |
| `pnpm exec vitest run --config vitest.config.ts src/modules/classes/__tests__ --exclude "**/*.int.test.ts"` in `services/api`   | 26 passed in 12 files.                                                                                                                                                                                                                                                  |
| `pnpm --filter corely-cli typecheck`                                                                                            | Passed.                                                                                                                                                                                                                                                                 |
| `pnpm --filter @corely/api typecheck`                                                                                           | Passed.                                                                                                                                                                                                                                                                 |
| `pnpm --filter @corely/web typecheck`                                                                                           | Passed.                                                                                                                                                                                                                                                                 |
| `pnpm exec eslint` on the changed source files                                                                                  | No errors. The three test files are outside the lint configuration.                                                                                                                                                                                                     |
| `pnpm arch:check`                                                                                                               | Passed.                                                                                                                                                                                                                                                                 |
| `pnpm exec prettier --check` on the changed files                                                                               | Passed.                                                                                                                                                                                                                                                                 |
| `pnpm exec tsx apps/cli/src/index.ts classes --help`                                                                            | Lists every classes action.                                                                                                                                                                                                                                             |

Not run: the full unit and integration suites, E2E, and a signed-in run against a deployed
instance.

## UI/UX evidence

Not applicable. No interface changed; the CLI help text is covered by a test.

## Impact and remaining work

- No contract, storage or migration change. Web callers share the nine
  use cases: a failed create no longer leaves a partial record, and a retry key reused in another
  workspace of the tenant is a new request there. While old and new API versions run side by side,
  an old one does not see results stored by a new one.
- A tenant that uses class routes while the Classes app is not enabled gets 403 after the
  deployment, in Backoffice too. Such a tenant does not see Classes in its menu today. Before
  deploying, look for tenants with rows in the classes tables and no enabled `classes` app, and
  enable it for those that should keep access.
- The E2E test harness now installs the Classes app for its seeded tenant; it only set the override
  before.
- The commands work against an installation only after the proxy and API changes are deployed.
- The CLI package version is not bumped; publishing is release work.
- Follow-up candidates: adding students from the CLI, and drafted attendance and grades from a
  delegated agent for a person to confirm.
