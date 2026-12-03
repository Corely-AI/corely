# 622 — CRM CSV import

## Implementation steps

1. Reuse Documents for private source/error artifacts, extension storage for job/row state, and
   the API-hosted outbox runtime for preview and execution. Inspect existing parsing helpers;
   add bounded UTF-8 CSV parsing where no reusable reader exists.
2. Select People, Companies, Leads or Deals, map columns and explicit number/date formats,
   validate relationships, and preview deterministic skip/update/create actions and row errors.
3. Require current authorization and confirmed preview before execution. Use owner commands
   and per-row transactional replay keys. Preserve prospect classification and partial progress.
4. Verify malformed/oversized input, duplicate policy, stale matches, tenant and workspace
   isolation, revoked grants, restart/retry behavior, retention and a complete browser import.

## Delivery

Branch 622-crm-csv-import. Temporary base 621-crm-identity-merge (#644). Parent #611;
recorded prerequisites #615 and #621. Retarget and repeat checks after prerequisites integrate.

## Reuse map

Party owns identities, roles, alias groups and company links. CRM owns Leads and Deals.
Documents owns private upload registration and storage access. Existing OpenBuk import accepts
typed booking rows and owns booking semantics; the shared CSV helper writes exports only.
No reusable CSV reader was found in the inspected API/shared packages. No separate worker,
import domain schema or parallel identity records are introduced.

## Behavior and limits

See [CRM CSV imports](../backend/crm-imports.md). Sources are limited to 1 MB / 1,000 data
records / 50 columns. Each user has at most five active jobs per workspace and five previews per
job. Private artifacts and row details expire after 24 hours. Historical job rollover retains active
jobs. Related records use existing IDs; Party custom fields are supported. Lead/Deal custom-field
metadata is a later custom-fields concern. No schema migration is required.

Current authority is checked before reads and each row. Owner updates, audit/outbox and replay
state commit together. Unexpected storage/database errors retry; validation conflicts become row
errors. Cancellation retains committed rows. Changed preview records are revalidated. The import
uses existing tenant-owned sales records while jobs/artifacts retain actor/workspace scope.

## Fresh validation (2026-12-03)

- Contracts, Domain, Data, Storage and API builds passed. API typecheck passed. Scoped lint:
  zero errors (existing and ignored-test warnings remain).
- PostgreSQL suites: 17 cases passed together across imports, import records/access, identity
  merge and notes/timeline. The final access suite then passed four cases after adding the history
  rollover/active-cap regression; 18 distinct PostgreSQL cases are covered in total.
- Seven pure checks passed: UTF-8/CSV syntax and bounds, explicit decimal/date conversion,
  canonical digest ordering, and safe CSV formula escaping.
- Chromium real-API journey passed in local Docker: private upload, malformed-header error,
  UTF-8 mapping, preview without writes, duplicate policy, explicit gated confirmation, retained
  successful rows and escaped error download; skeleton/reduced motion, keyboard select/Escape,
  mobile fit, light/dark, and error/retry were exercised. The final run passed in 59.6 seconds;
  German and Vietnamese mobile list labels and overflow checks passed in the same journey.
- Web Features typecheck remains blocked by five pre-existing Cash/People test errors.
  Architecture check reports the same 53 existing findings. No repository-wide green claim.

The local API, Backoffice, PostgreSQL and GCS emulator were task-owned. No remote migrations,
provider messages, merge or deployment were performed. The API booted with the outbox handler
registration. Browser preview/apply was driven through the same API-hosted import runner using
an exact tenant/workspace/job test driver; scheduler/lease delivery is not proved by that driver.

Reproduce the PostgreSQL checks with the API Vitest configuration, serial workers, and disposable
Docker databases. Run the browser spec `apps/e2e/tests/crm-csv-import.spec.ts` with the existing
E2E fixtures and configured BASE_URL, API_URL and TEST_HARNESS_SECRET. For this isolated stack,
build `src/modules/crm/testkit/build-import-driver.mjs` from services/api and set
CRM_IMPORT_TEST_CONTAINER=corely-crm-617-api. The driver requires NODE_ENV=test, its explicit
enablement flag and the exact local disposable database name; it never handles unrelated jobs.

## Deal amount boundary follow-up

Deal amounts are bounded to the existing PostgreSQL integer cents range during preview. A row
above 2,147,483,647 cents becomes a validation error, while valid rows can complete as a partial
job; it does not enter a permanent persistence retry. Generic custom money retains its wider
safe-integer range. Three pure conversion tests and all three fresh PostgreSQL record/rollback
scenarios passed, including a mixed maximum/overflow file. Contracts/Data builds passed after
branch-specific Prisma generation. This backend validation does not change the import interface.

## UI/UX evidence

Routes: /crm/imports, /crm/imports/new and /crm/imports/:id; synthetic authorized CRM manager.
Corely shared CRUD layout, Select, Checkbox, Dialog, buttons, tables, badges and skeletons.
Foreground text keeps error/status labels readable over semantic background colors. Preview
counts distinguish planned actions from applied changes. The sidebar reuses the FileText icon.

- [Mapping, dark desktop](./622-assets/import-mapping-dark-desktop.png)
- [Confirmation, dark phone](./622-assets/import-confirm-dark-mobile.png)
- [Partial result, light phone](./622-assets/import-partial-light-390.png)
- [Partial result, dark desktop](./622-assets/import-partial-dark-1440.png)
- [German list, dark phone](./622-assets/import-list-de-mobile.png)
- [Vietnamese list, dark phone](./622-assets/import-list-vi-mobile.png)

Desktop 1440 × 900 and phone 390 × 844; no document horizontal overflow. Row tables scroll within
their own bounded container. English flow and the German/Vietnamese mobile list captures were
visually inspected. The phone list keeps Open visible, shows destination under the filename, and
omits the date column; its three visible skeleton columns match the loaded rows. No full
accessibility, large-workspace or multi-instance job
readiness claim. The ticket stays Draft pending required CI and prerequisite integration.
