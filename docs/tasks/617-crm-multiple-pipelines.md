# 617 — Multiple CRM pipelines

## Tracking

- Issue #617 in epic #611. The broader CRM access audit is tracked by #614.
- Branch `617-crm-multiple-pipelines`, based on `origin/development`.
- CRM's existing Deal and stage history repositories own pipeline membership and transitions. The
  legacy default configuration remains readable under the stable `default` ID.

## Implementation steps

1. Add tenant-scoped pipeline settings and initialize existing deals at version zero in the default
   pipeline. Preserve existing stage identifiers and API routes.
2. Add version checks to stage and outcome commands. Commit deal history, audit and outbox entries
   together with each transition. Use the same pipeline transaction lock for deal creation, stage
   moves and stage settings.
3. Filter the Backoffice list, board and dashboard by pipeline. Provide stage administration behind
   `crm.pipelines.manage` and require a destination when retiring a stage with open deals.
4. Verify permissions, concurrent moves, retries, atomic rollback, the upgrade path and the
   Backoffice flow using synthetic records.

## Verification

- Prisma migration deploy passed on fresh Docker PostgreSQL and on a separate database upgraded
  from the previous migration set. The upgrade preserved an existing deal and its custom stage,
  recorded the default pipeline ID and version zero, and granted pipeline management only to the
  eligible synthetic system administrator.
- API build and typecheck passed. Four targeted unit checks covered outcome transitions, retries,
  sequence cancellation and stage recommendations. Two PostgreSQL integration checks covered
  tenant isolation, permissions, concurrent moves, destination validation and outbox rollback.
- Backoffice and the API ran in local Docker against the disposable PostgreSQL fixture. The
  Chromium test covered pipeline creation, board filtering, creating from a named stage, rejection
  without a destination and relocation after selecting one. The existing dashboard and new-deal
  recovery test verified a custom default stage after retry.
- The package typecheck reports existing errors in Cash Management and People tests. The
  repository architecture check reports the same 53 findings as the base.

## UI evidence

- [Desktop pipeline board](./617-assets/desktop-pipeline-board.png)
- [Mobile stage-retirement conflict](./617-assets/mobile-stage-retirement.png)
