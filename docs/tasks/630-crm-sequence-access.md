# 630 Enforce tenant and app access for CRM sequence jobs

## Tracking and outcome

- [Issue #630](https://github.com/Corely-AI/corely/issues/630) under [CRM access #614](https://github.com/Corely-AI/corely/issues/614).
- Branch `630-crm-sequence-access` targets `development` at `5ca14c07`.
- Both CRM execution routes require configured service authentication. Active scheduled payloads can supply the tenant after authentication. Conflicting header and payload tenants are rejected.
- Both commands check effective CRM enablement. The batch finds due work for one tenant, and the step command scopes reads, claims and updates to that tenant.

## Verification

The three new PostgreSQL scenarios reproduced the access failures on the base. All three passed on the candidate. The existing execute-step replay, enrollment, and inbound reply tests passed in the same run for eight tests total.

```sh
pnpm --filter @corely/api exec vitest run src/modules/crm/__tests__/sequence-execution-access.int.test.ts src/modules/crm/application/use-cases/execute-sequence-step/execute-sequence-step.usecase.test.ts src/modules/crm/application/use-cases/enroll-entity/enroll-entity.usecase.spec.ts src/modules/crm/application/use-cases/process-resend-inbound-email/process-resend-inbound-email.usecase.spec.ts --minWorkers=1 --maxWorkers=1
```

API build and typecheck passed. The patched Docker API returned 401 without service authentication and processed zero rows for an authenticated empty batch. The architecture comparison reported the same 53 findings as the base.

## Operation

Set `WORKER_API_SERVICE_TOKEN` on the API and scheduler before using CRM sequence execution. The [scheduling guide](../scheduling.md#crm-sequence-model) describes scoped batches and reactivation. The change uses existing Prisma tables and response contracts.

Due records remain pending while CRM is disabled. A retry or authorized scoped batch can process them after reactivation. Long-horizon scheduling and email-provider delivery verification remain part of [#626](https://github.com/Corely-AI/corely/issues/626). The scope is backend-only.
