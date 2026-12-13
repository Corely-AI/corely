# 346 — Create the minimal equipment register (ASSET-01)

## Tracking and outcome

- Issue and parent/dependencies:
  [#346](https://github.com/Corely-AI/corely/issues/346), parent epic
  [EP-ASSETS / #293](https://github.com/Corely-AI/corely/issues/293). ASSET-02
  (#347) and ASSET-03 (#348) build on this branch.
- Branch and intended PR base: `346-equipment-register` → `development`
  (created from `development` at `b1a979ae8`).
- PR: Draft, linked from the issue.
- Goal and acceptance criteria: a workspace-scoped register of individually
  identified equipment with asset tag, optional serial number, description,
  location, condition, lifecycle status, warranty dates and private documents.
  Duplicate identifiers and references across workspaces are rejected, archiving
  keeps history, and a hand-typed tag or serial number finds the record without
  a scanner.
- Scope exclusions: custody, handovers and returns (ASSET-02), due-date views,
  reminders, AI assistance and purchase links (ASSET-03), inventory quantities,
  purchase values, depreciation, ledger postings, barcode or QR scanning, Prisma
  schema changes and migrations.

## Promotion gate

EP-ASSETS is a conditional P2 epic and the REL-04 decision (#334) is still
open. Implementation proceeds under the bounded exception recorded in
[P2 promotion criteria](../products/corely/p2-promotion-criteria.md), following
the EP-SHIFTS and EP-TIME precedent. Demand is **not validated**: no customer or
pilot evidence was collected. The app ships with `defaultEnabled: false` and
must be enabled per tenant.

## Reuse and plan

- Storage: no new tables. Small-module storage in `ext.kv` (moduleId `assets`)
  through `PrismaExtKvAdapter`, with a per-workspace advisory lock. Identifier
  claims are separate rows so that a tag or serial number is unique per
  workspace, including against archived equipment.
- Documents: Documents owns files. A new owner-specific port
  (`EQUIPMENT_DOCUMENTS`) follows the private task-attachment pattern: PDF, PNG
  or JPEG up to 1 MB with a signature check, a restricted id prefix so the
  generic document routes refuse it, and download only through the equipment
  route, which re-checks access every time. Generic document ids are not
  accepted, so a reference to another workspace's file cannot be stored.
- Authorization and enablement: Identity `GetWorkspacePermissionsUseCase` and
  Platform `TenantEntitlementService`. `assets.equipment.read` is a default
  grant for Staff and Read-only roles; `assets.equipment.manage` is sensitive.
- Commands: Idempotency-Key replay, optimistic `version`, audit through
  `AUDIT_PORT` in the same transaction (changed field names only, no values).
- Web: shared CRUD layout and `@corely/ui`; feature code in
  `packages/web-features/src/modules/assets`, routed from `apps/web` at
  `/equipment` (`/assets/*` is the Vite static output path).
- Canonical design and API: [Assets module](../backend/assets.md).

## Verification

Checked on `346-equipment-register` (working tree on base `b1a979ae8`), Windows
11, Node 22 and pnpm from the repository lockfile. Integration tests ran only
against a disposable local Docker PostgreSQL database named `assets_test_346`
(`ASSETS_TEST_DATABASE_URL`; the fixture refuses any database not named
`assets_test_*`). Migrations were applied with `prisma migrate deploy`. No
remote database was used.

| Command or manual check                                                                                     | Result and limits                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ASSETS_TEST_DATABASE_URL=…/assets_test_346 pnpm --filter @corely/api exec vitest run src/modules/assets`   | 3 files, 25 tests passed: domain rules (10), access, default grants and manifest (3); PostgreSQL register/list/lookup/history/audit, duplicate tag and serial number including an archived holder, a six-way concurrent registration race (one accepted), replay, key reuse and stale versions, rollback when audit fails, archive/restore, rejected `purchasePrice`/`quantity`, read vs manage vs no permission, workspace and tenant isolation, private documents, app disabled, `ext.kv` only (12) |
| `pnpm --filter @corely/api exec vitest run src/__tests__/di-smoke.int.test.ts`                              | 10 tests passed with `AssetsModule` in the application module                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `pnpm --filter @corely/web-features exec vitest run src/modules/assets`                                     | 2 files, 15 tests passed (list and lookup, detail, documents, conflicts)                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `typecheck` for `@corely/contracts`, `@corely/domain`, `@corely/api`, `@corely/web-features`, `@corely/web` | Passed (after `pnpm build:api` and building the web dependencies)                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `eslint --quiet` on the changed TS/TSX files                                                                | 0 errors, including `apps/e2e/playwright.assets.config.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `prettier --check --ignore-unknown` on all changed files                                                    | Passed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `pnpm arch:check`                                                                                           | Passed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `playwright test -c playwright.assets.config.ts` (apps/e2e)                                                 | 1 test passed against a local API (`NODE_ENV=test`, database `assets_test_e2e`) and the `apps/web` Vite dev server proxying `/api` to it. See UI/UX evidence                                                                                                                                                                                                                                                                                                                                          |
| Pre-push hook: unit tests (473 files), formatting, ESLint, typecheck, API build                             | Passed, with at most four test workers                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `pnpm locales:check`                                                                                        | Not run                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

The PostgreSQL integration tests use a fake storage port for upload, retry,
download and removal. They also revoke a viewer's read grant after a successful
download and verify the same viewer receives 403 on a repeat request. Component
tests exercise the document controls. Browser coverage uses a local stack
without object-storage credentials.

### PR #731 review follow-up (2026-12-13)

- Ran the Assets API suite (28 tests) with migrated Docker PostgreSQL
  (`assets_test_review_731`) and the Assets component suite (21 tests).
  Coverage includes legacy identifier keys, stale edit versions, document
  access revocation and cleanup of a failed upload with identical bytes.
- Ran `playwright test --config playwright.assets.config.ts` in Chrome against
  the built Backoffice and local API (1 test). Both identifier choices opened
  the expected record on desktop and phone.
- API and Backoffice builds, type checks for the API, Backoffice, contracts
  and web features, changed-file ESLint and formatting, and
  `pnpm arch:check` passed. The repository locale check reported existing
  translation gaps, including the seven Assets catalogs that fall back to
  English.

## UI/UX evidence

Captured by the Playwright run above with a real API and database, synthetic
tenant, users and equipment.

- [Register list, EN desktop 1366 × 850](./assets/346/desktop-en-list.png):
  exact lookup, search, filters, status and warranty columns.
- Both choices for an identifier shared by two records, verified in
  [EN desktop](./assets/346/desktop-en-ambiguous-lookup.png) and
  [EN phone, read-only](./assets/346/mobile-en-ambiguous-lookup.png).
- [Duplicate asset tag on create, EN desktop](./assets/346/desktop-en-create-duplicate.png):
  the typed values stay and the message names the tag.
- [Detail with history, EN desktop](./assets/346/desktop-en-detail-history.png):
  condition and location change recorded as old → new.
- [Archived record, EN desktop](./assets/346/desktop-en-archived.png): read-only
  with restore.
- Read-only member on a 390 × 844 phone:
  [list](./assets/346/mobile-en-list-read-only.png) and
  [detail](./assets/346/mobile-en-detail-read-only.png) without register, edit or
  archive actions.
- [DE](./assets/346/mobile-de-detail.png) and
  [VI](./assets/346/mobile-vi-detail.png) detail on a phone; no horizontal
  overflow (asserted).

Loading, empty, error with retry, denied, not found, stale-version reload with
kept input, document limits and local validation are covered by component tests,
not by screenshots. Keyboard-only and screen-reader passes were not performed.

## Impact and remaining work

- Compatibility: additive. New routes under `/assets/equipment`, a new `assets`
  app manifest (disabled by default), a new "Equipment register" permission
  group, a `nav.assetsEquipment` key and one more restricted document prefix. No
  migration. To roll back the feature, disable Assets and revert its routes,
  manifest and UI. Preserve the `equipment-private-` restriction in Documents
  while equipment document rows or storage objects remain. The `ext.kv` rows
  with moduleId `assets` become unused.
- Translations: register copy exists in EN, DE and VI; other locales fall back
  to English. The menu label is machine-drafted in ES, FR, IT, PL, PT-PT, RU and
  TR for native review.
- Open: demand evidence for the epic; custody and returns (#347); follow-up,
  reminders and assistance (#348).
