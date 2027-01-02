# 1081 Tutor can add students from the Corely CLI

## Tracking and outcome

- Issue: [#1081](https://github.com/Corely-AI/corely/issues/1081). Depends on
  [#1080](https://github.com/Corely-AI/corely/issues/1080).
- Branch and intended PR base: `1081-cli-students`, cut from `1080-classes-cli-commands` at
  `41f56df2e` because #1080 is not merged. Retarget to `development` once #1080 is merged.
- PR: [#1083](https://github.com/Corely-AI/corely/pull/1083) (Draft), based on
  [#1082](https://github.com/Corely-AI/corely/pull/1082).
- Goal: a signed-in tutor adds, finds and updates students from the CLI, so a class can be
  filled without opening Backoffice.
- Scope exclusions: other customer roles, archiving, lifecycle status, guardians, the primary
  payer, storage changes and billing. See the issue.

## Reuse and plan

- Owner: the `party` module. A student is a Party customer with the `STUDENT` role. The existing
  use cases (`createCustomer`, `listCustomers`, `getCustomerById`, `updateCustomer`) and
  permissions are unchanged. The contracts gain the student input schemas.
- API: `StudentsHttpController` serves `/customers/students` (list, create, get, update). It
  fixes the role to `STUDENT` and accepts a CLI session through `CliSessionGuard`. The list route
  moved there from `CustomersHttpController` and now also takes `q`. The controller is
  registered first so `customers/:id` does not read `students` as an ID.
- The other customer routes are untouched and still take a web sign-in only. Opting the whole
  customers controller in to CLI sessions would have left only the proxy between a CLI token and
  every customer record, so the student routes got their own controller.
- CLI: `corely classes students list|get|create|update` in the `classes-commands.ts` route table.
  A route may now name an API prefix other than its group's (`base`), the only change to the
  shared runner.
- Ingress: the proxy forwards the list and create routes on `/customers/students` and the get
  and update routes on `/customers/students/<id>`. Any other path below `/sso/cli/customers`
  returns 404.
- Person only: create and update use `CreateStudentInputSchema` and `UpdateStudentPatchSchema`,
  which refuse organization fields. `CreateCustomerUseCase` skips the customer creation policy for
  the student role, so the route could otherwise add a company customer past that policy.
- Retry keys: `students create` is marked as deduplicated because `CreateCustomerUseCase` reads
  the key. The use case saves the student and the retry result in one transaction, so a repeat with
  the same key is safe. `students update` is sent once.

Observed and left unchanged:

- A student also gets the `CUSTOMER` role, as in Backoffice (`CreateCustomerUseCase`).
- `POST /customers` with `role: "STUDENT"`, which the Backoffice student form uses, still accepts
  organization fields and skips the creation policy. It takes a web sign-in only.
- `UpsertEnrollmentUseCase` still stores the student and payer IDs without checking them.

## Verification

Checked on the branch with Node 22.21.1 and Docker 29.9.2 on Windows.

| Command or manual check                                                                                                         | Result and limits                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm exec tsx --test "apps/cli/src/*.test.ts"`                                                                                 | 92 passed, 1 of them new (student commands). The route-table check now covers the student routes.                                                                                                                                                                                                                     |
| `pnpm exec vitest run --config vitest.config.ts src/app/corely-sso-ingress.spec.ts` in `apps/web`                               | 19 passed. The two classes cases now include 4 forwarded student routes and 16 refused customer routes.                                                                                                                                                                                                               |
| `pnpm exec vitest run --config vitest.config.ts src/modules/party/__tests__/students-cli-access.int.test.ts` in `services/api`  | 1 passed against a PostgreSQL container: ingress required, student created with a retry, fixed role, list and search, update, organization fields refused on create and update for CLI and web sign-ins, non-students refused, other customer routes refuse a CLI token, enrolment, workspace isolation, permissions. |
| `pnpm exec vitest run --config vitest.config.ts src/modules/classes/__tests__/classes-cli-access.int.test.ts` in `services/api` | 1 passed.                                                                                                                                                                                                                                                                                                             |
| `pnpm exec vitest run --config vitest.config.ts src/modules/party --exclude "**/*.int.test.ts"` in `services/api`               | 14 passed in 4 files.                                                                                                                                                                                                                                                                                                 |
| `pnpm --filter corely-cli typecheck`                                                                                            | Passed.                                                                                                                                                                                                                                                                                                               |
| `pnpm --filter @corely/api typecheck`                                                                                           | Passed.                                                                                                                                                                                                                                                                                                               |
| `pnpm --filter @corely/web typecheck`                                                                                           | Passed.                                                                                                                                                                                                                                                                                                               |
| `pnpm exec eslint` on the changed source files                                                                                  | No errors. 13 `no-explicit-any` warnings, all in lines of `customers.controller.ts` and `party.module.ts` that this change did not touch.                                                                                                                                                                             |
| `pnpm arch:check`                                                                                                               | Passed.                                                                                                                                                                                                                                                                                                               |
| `pnpm exec prettier --check` on the changed files                                                                               | Passed.                                                                                                                                                                                                                                                                                                               |

Not run: the full unit and integration suites, E2E, and a signed-in run against a deployed
instance.

## UI/UX evidence

Not applicable. No interface changed. Backoffice lists students through the
customers list with the student role, which is untouched; the integration test reads a CLI-created student
through it.

## Impact and remaining work

- No contract, storage or migration change.
- `GET /customers/students` keeps its path, permission and response. No caller in the repository
  uses it.
- The commands work against an installation only after the proxy and API changes are deployed.
- The CLI package version is not bumped; publishing is release work.
