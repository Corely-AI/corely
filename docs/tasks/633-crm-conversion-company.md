# 633 Preserve the selected company on a converted lead deal

## Tracking and outcome

- [Issue #633](https://github.com/Corely-AI/corely/issues/633) under [lead conversion #616](https://github.com/Corely-AI/corely/issues/616).
- Branch `633-crm-conversion-company` targets `development` at `5ca14c07`.
- The existing conversion accepted an organization and returned it alongside the deal, but the
  deal itself omitted the company association. Conversion now passes the resolved Party ID
  through the Deal use case into the existing company field. The primary Party and its roles
  retain their original meaning.

## Verification

The regression reproduced the missing company association on the base. It checks wrong record
kind, tenant isolation, concurrent replay, persisted deal retrieval and preservation of Party
identity.

Seven targeted tests passed on the candidate. The contracts build, API typecheck and build, and
Docker API health check passed. The architecture comparison reported the same 53 findings as the
base.

```sh
pnpm --filter @corely/api exec vitest run src/modules/crm/__tests__/lead-conversion-company.int.test.ts src/modules/identity/__tests__/connected-customers-crm.int.test.ts src/modules/crm/application/use-cases/mark-deal-won/mark-deal-won.usecase.spec.ts --minWorkers=1 --maxWorkers=1
```

## Compatibility and scope

The existing schema already contains the company relation. The deal response now includes
`companyId` when the saved deal has an organization link. The optional contract field accepts old
responses and stored replay results. This backend slice uses the existing conversion interaction.
The broader conversion wizard and optional opportunity workflow remain tracked under #616.
