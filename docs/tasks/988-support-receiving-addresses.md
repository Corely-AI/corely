# #988 Workspace support receiving addresses

## Tracking and outcome

- [#988](https://github.com/Corely-AI/corely/issues/988) is an independent email pilot ticket under
  [epic #986](https://github.com/Corely-AI/corely/issues/986).
- Branch `988-support-receiving-addresses` starts from `development` at `d08e056ad`.
- Workspace administrators can enable, copy, test, pause and rotate a receiving address in
  **Settings → Workspace → Email forwarding**. Each address uses `inbound.corely.one`.
- The [setup and rollback runbook](../backend/support-email-setup.md) records the dedicated provider
  setup, how to copy only the pilot recipient, what the signed test establishes and which delivery
  checks remain for the release.

## Implementation

Issues owns support email settings and historical address registrations in ExtKv. The opaque
identifier locates one registration by primary key. Before accepting its workspace, Issues checks
the current workspace and tenant, Helpdesk entitlement, matching current address and enabled
setting. Multiple distinct receiving subdomain recipients fail closed. Workspace admin access uses
the Workspaces policy. Settings changes, probe completion and audit writes commit together.

The signed Resend callback consumes an unexpired synthetic setup subject once for the current route.
It returns a retryable failure for ordinary mail addressed to an enabled route until #989 adds
message intake. The #989 integration uses the same callback and resolves the recipient again in
its receipt transaction. #988 adds no database migration and performs no live configuration.

## Verification

| Check                                                                            | Result and boundary                                                                                                                                                                                                              |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm prisma:generate` and `pnpm prisma:migrate`                                 | Passed against a dedicated Docker PostgreSQL 17 database named `corely_988_test`.                                                                                                                                                |
| `pnpm exec vitest run --workspace vitest.workspace.int.ts support-email-routing` | Two PostgreSQL integration tests passed for admin checks, conflicting identifiers and recipients, pause and rotation, forged signatures, replays and timeouts. Set `SUPPORT_EMAIL_TEST_DATABASE_URL` to the disposable database. |
| `docker build -t corely-support-988-api:local -f Dockerfile.api .`               | Built successfully. The verification runtime was rebuilt from the same dependency layers with the final API sources and booted against the disposable database.                                                                  |
| `pnpm arch:check`                                                                | Passed.                                                                                                                                                                                                                          |

## UI evidence

Targeted ESLint on changed application code and the Playwright configuration passed. The repository
excludes test specs from ESLint.

Use the Helpdesk Playwright config with `API_URL`, `DATABASE_URL`, and `HELPDESK_E2E_WEB_ORIGIN`
pointing to the isolated local services. Set `SUPPORT_EMAIL_E2E_SECRET_BASE64` to a synthetic key
and configure the API with the corresponding `whsec_` prefixed key. No external provider is called.

```sh
pnpm --dir apps/e2e exec playwright test --config playwright.helpdesk.config.ts support-email-settings
```

Two Chromium tests passed against Docker Backoffice, API and PostgreSQL. The Backoffice reused a
dependency image with the same lockfile and ran the current sources. Inspected the English Workspace
Settings flow at 1440 × 1000 and 390 × 844. The pending-test evidence uses 390 × 1100 to show the
full card. Verified keyboard opening and dismissal of the rotation dialog, copy, a signed setup
callback, pause/resume, a denied member request, and recovery from a simulated save failure. The
narrow receiving address and test subject wrap within their fields.

- [Desktop setup confirmed](988-assets/desktop-verified.png)
- [Phone failed update and recovery](988-assets/phone-update-recovery.png)
- [Narrow pending setup test](988-assets/phone-pending-test.png)

## Release checks

Live activation, normal pilot mail delivery, Zoho and finance regression checks, original-sender
preservation and spam handling remain under [#996](https://github.com/Corely-AI/corely/issues/996).
