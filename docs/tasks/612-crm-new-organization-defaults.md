# 612 Enable Customers and CRM for new organizations

## Tracking and outcome

- [Issue #612](https://github.com/Corely-AI/corely/issues/612) under [epic #611](https://github.com/Corely-AI/corely/issues/611).
- Branch `612-crm-new-organization-defaults` targets `development` at `5ca14c07`.
- Self-service signup and host tenant creation use the same CRM provisioning path. The existing app installer installs Customers through the CRM manifest dependency and records the installation audit in the creation transaction.
- The new organization gets an explicit CRM entitlement. Legacy reconciliation follows the existing defaults. App enablement and the actor's workspace and permissions still control access.

## Verification

| Check                                        | Result                                                                                                                                                                                                                |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Targeted Identity and Platform Vitest suites | 30 passed, including signup, host provisioning, legacy CRM policy, app launch, and host app management. PostgreSQL ran in Docker.                                                                                     |
| API build and typecheck                      | `pnpm --filter @corely/api build` and `pnpm --filter @corely/api typecheck` passed.                                                                                                                                   |
| Prisma migrations                            | All eight existing migrations applied to fresh disposable PostgreSQL databases.                                                                                                                                       |
| Chromium                                     | Four Backoffice scenarios passed using the patched API bundle in a Docker runtime image and disposable PostgreSQL. The scenarios cover new signup, a legacy organization, CRM navigation, and completing a follow-up. |
| Architecture                                 | `node scripts/architecture-check.mjs` reported the same 53 findings on the base and candidate.                                                                                                                        |

Run the browser checks against disposable services with `BASE_URL`, `API_URL`, and `TEST_HARNESS_SECRET` set for that stack.

```sh
pnpm --dir apps/e2e exec playwright test --config playwright.config.ts tests/auth.spec.ts tests/customers.spec.ts tests/crm.spec.ts --project=chromium --grep 'opens Customers and CRM|older organization|schedules and completes|opens CRM from nav' --workers=1
```

## UI/UX evidence

- [Apps and keyboard focus at 1440 × 1000](./612-assets/apps-desktop.png)
- [Apps at 390 × 844](./612-assets/apps-mobile.png)
- [CRM Deals empty state at 1440 × 1000](./612-assets/deals-desktop.png)

Inspected the English Backoffice as a synthetic organization owner. Verified both cards, keyboard activation of CRM, mobile scrolling and Customers launch, and CRM's empty state. The browser test for a legacy organization verified Customers and a denied CRM deep link.

## Rollout dependency

Include the [CRM sequence execution access change](https://github.com/Corely-AI/corely/pull/632)
in the rollout that enables CRM for new organizations. Verify that disabling CRM leaves pending
steps idle and reactivation lets authorized tenant-scoped jobs recover them. First-step
scheduling can fail after enrollment is saved. Configure and verify the
[tenant-scoped due-work batch](../scheduling.md#crm-sequence-model) for organizations using
scheduled sequences so due steps can recover from a missed delivery.

## Upgrade and rollback

Backoffice typecheck reports the existing `knowledge.procedures` contract mismatch in Operational
Requests. The draft uses targeted checks while the repository-wide pre-push checks remain blocked
by that baseline error.

The change uses the existing schema, routes, and installation records. The [Customers and CRM guide](../backend/customers-and-crm.md) describes administrative disablement, legacy access, and rollback. Later CRM capabilities are tracked in the initiative backlog.
