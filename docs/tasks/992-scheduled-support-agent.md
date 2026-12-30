# #992 Scheduled support agent authorization

## Tracking and outcome

- [#992](https://github.com/Corely-AI/corely/issues/992) · [Epic #986](https://github.com/Corely-AI/corely/issues/986). No prerequisite tickets. Support capability implementations follow in [#993](https://github.com/Corely-AI/corely/issues/993).
- Branch `992-scheduled-support-agent` targets `development`, starting at `d08e056ad47ded752b00a9107b33153579ac2e30`.
- A workspace manager can authorize a named runner for registered support operations, renew it within its authorization period, or revoke it. The runner obtains scoped, one-use execution credentials without a signed-in manager session.

## Reuse and design

- Identity owns grants in tenant- and environment-scoped extension storage, using the existing workspace authorization, PostgreSQL advisory lock, unit of work, audit port and CLI capability registry. The existing grant representation and 60-minute interactive limit require no migration.
- Scheduled support uses an independent default-off switch and registry audience. Grants last 1–30 days. Execution credentials expire in at most two minutes and bind to the agent, tenant, workspace, run and action. Consumption commits before business execution so a command rollback cannot make a credential reusable.
- The registry accepts only the three shared support operation IDs for this grant type. The domain owner registers them for the scheduled audience and supplies current app and permission checks for each operation. This ticket uses a synthetic operation to verify the boundary.
- The [CLI authorization guide](../backend/corely-cli.md#scheduled-support-agents) covers registration, command syntax, renewal, expiry, rotation, revocation and disabling the feature.

## Verification

| Check                                                                                                                                                              | Result                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `pnpm prisma:migrate` and `pnpm prisma:generate`                                                                                                                   | Passed against disposable local Docker PostgreSQL 16. Applied the 40 existing migrations.                                     |
| API Vitest `cli-scheduled-support.int.test.ts`, `cli-agent-grants.int.test.ts`, `sso-security.spec.ts` with `SSO_TEST_DATABASE_URL` set to the disposable instance | Passed 23 tests for scheduled and interactive authorization, including fake time and a synthetic capability.                  |
| `pnpm exec tsx --test apps/cli/src/agent-commands.test.ts`                                                                                                         | Passed 3 tests for separate runner credentials, supported operations and the existing interactive path.                       |
| `pnpm --filter corely-cli typecheck` and `pnpm --filter corely-cli build`                                                                                          | Passed. The built CLI returned sanitized `USAGE` for a missing run UUID and `OPERATION_UNAVAILABLE` for `support.reply.send`. |
| Web Vitest `corely-sso-ingress.spec.ts`                                                                                                                            | Passed 17 tests, including scheduled CLI route forwarding with trusted headers and no response caching.                       |
| `pnpm arch:check`, targeted ESLint and targeted Prettier                                                                                                           | Passed.                                                                                                                       |

The Docker-backed HTTP suite exercised two daily runs after manager logout,
concurrent replay, operation failure and replay, wrong tenant, workspace, action
and run, renewal, revoked and expired credentials, loss of manager authority,
the owner's app and permission checks and audit redaction. Default-off testing
keeps interactive discovery and its 60-minute lifetime available.

`docker build --file Dockerfile.api --tag corely-support-992-api:local .` passed.
Against the migrated test database, the full API returned `200` from `/health`.
Credential exchange returned `404` with the default-off setting and `401` for
an unregistered identity with the flag enabled. The smoke used synthetic sender
configuration and exercised only local health and credential endpoints.

## UI/UX evidence

No customer-facing UI changes. CLI usage diagnostics and synthetic HTTP checks
cover the new authorization entry points.

## Rollout

The scheduled feature flag defaults to off. Keep it off until the support
operations are registered and validated. Managers can still list and revoke
scheduled grants when the feature is disabled and CLI sign-in is available.
Pilot activation is outside this ticket.
