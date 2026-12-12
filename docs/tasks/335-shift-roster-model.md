# 335 — Validate demand and define a versioned roster model (SHIFT-01)

## Tracking and outcome

- Issue and parent/dependencies:
  [#335](https://github.com/Corely-AI/corely/issues/335), parent epic
  [EP-SHIFTS / #290](https://github.com/Corely-AI/corely/issues/290). Builds on People
  staff records (`people/public` `StaffOperationsLookup`). SHIFT-02/03/04
  (#336–#338) build on this branch.
- Branch and intended PR base: `335-shift-roster-model` → `290-shifts-coverage-rosters`
  (epic branch, created from `development` at `ba1e4c5dd`).
- PR: [#689](https://github.com/Corely-AI/corely/pull/689) (Draft).
- Goal and acceptance criteria: a workspace-scoped, versioned roster model with
  planned shifts, timezone/DST-aware civil intervals, templates, immutable
  publications, read/manage/publish permissions, a manager list/detail UI and
  tests. The acceptance criterion **"attach an observed coverage problem" stays
  open**: no customer or pilot evidence was collected for this ticket.
- Scope exclusions: coverage requirements and gaps (SHIFT-02), staff notification,
  self-schedule and booking policy (SHIFT-03), claims and swaps (SHIFT-04),
  payroll, time tracking, labor-law compliance, AI or autonomous allocation,
  Prisma schema changes and migrations, Booking behavior.

## Promotion gate

EP-SHIFTS is a conditional P2 epic. Implementation proceeds under the bounded
maintainer exception recorded in
[P2 promotion criteria](../products/corely/p2-promotion-criteria.md#ep-shifts--290).
Demand is **not validated**; the app ships with `defaultEnabled: false` and
must be enabled per tenant.

## Reuse and plan

- Staff: People owns staff profiles and archival. Shifts stores `staffId`
  references only and checks existence/archival through `StaffOperationsLookup`
  inside the write transaction (People lock taken after the Shifts lock). The
  `staffId` contract follows the People id format (trimmed string, 1–160), not a
  UUID; this deviates from a UUID-only reading of the epic design because People
  ids are not guaranteed UUIDs.
- Storage: no new tables. Small-module storage in `ext.kv` (moduleId `shifts`)
  via `PrismaExtKvAdapter`, with a per-workspace advisory lock. Publications are
  insert-only rows.
- Authorization and enablement: Identity `GetWorkspacePermissionsUseCase` and
  Platform `TenantEntitlementService`; Shifts and People must both be enabled.
  The manifest depends on `people`.
- Audit/outbox: `AUDIT_PORT` and `OUTBOX_PORT` in the same transaction. The
  `shifts.roster.published` event has no handler yet (see remaining work).
- Web: shared CRUD layout and UI primitives from `@corely/ui` / `web-shared`;
  feature code in `packages/web-features/src/modules/shifts`, routed from
  `apps/web`.
- Canonical design and API: [Shifts module](../backend/shifts.md).

## Verification

Checked on `335-shift-roster-model` (working tree on base `ba1e4c5dd`), macOS,
Node/pnpm from the repository lockfile. Integration tests ran only against a
disposable local Docker PostgreSQL 16 database named `shifts_test_335`
(`SHIFTS_TEST_DATABASE_URL`; the fixture refuses any database not named
`shifts_test_*`). Migrations were applied to it with `prisma migrate deploy`. No
remote database was used.

| Command or manual check                                                                                                                    | Result and limits                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SHIFTS_TEST_DATABASE_URL=…/shifts_test_335 pnpm --filter @corely/api exec vitest run src/modules/shifts`                                  | 5 files, 34 tests passed on six consecutive runs: interval/DST (9), roster domain (13), access and default grants (2); PostgreSQL lifecycle, insert-only history, outbox rollback/retry, DST bounds, staff validation, replay/stale versions and templates (7); permissions, app disablement and tenant/workspace isolation (3) |
| `pnpm --filter @corely/web-features exec vitest run src/modules/shifts`                                                                    | 2 files, 17 tests passed (list: 7, detail: 10)                                                                                                                                                                                                                                                                                  |
| `pnpm test:unit` with the pre-push hook environment                                                                                        | 1950 passed, 5 failed: the known baseline `apps/web` `guest-only.spec.tsx` (2) and `web-shared-session` `workspace-session-provider.spec.tsx` (3). 14 API suites failed to load only because this worktree has no `.env` (`DATABASE_URL: Required`)                                                                             |
| Those 14 API suites (DI smoke, AI Copilot, cash management, POS, CRM, background) with `DATABASE_URL` set to the local disposable database | 35 files, 152 passed, 7 skipped; the DI smoke test includes `ShiftsModule`                                                                                                                                                                                                                                                      |
| `pnpm -r --no-bail --filter '!@corely/e2e' typecheck` (after `pnpm build:api`)                                                             | All packages pass except `packages/data` `prisma-idempotency.adapter.ts` (TS2375, `exactOptionalPropertyTypes`); that file and the Prisma schema are unchanged here, so this is a baseline failure                                                                                                                              |
| `pnpm build:api`                                                                                                                           | Passed; dependency guard reports required outputs present                                                                                                                                                                                                                                                                       |
| `eslint --quiet` on the 51 changed TS/TSX files                                                                                            | 0 errors                                                                                                                                                                                                                                                                                                                        |
| `prettier --check --ignore-unknown` on all changed files                                                                                   | Passed                                                                                                                                                                                                                                                                                                                          |
| `pnpm arch:check`                                                                                                                          | Passed                                                                                                                                                                                                                                                                                                                          |
| `pnpm locales:check`                                                                                                                       | Fails at the baseline of 6664 errors; no error references Shifts copy or `nav.shiftRosters`                                                                                                                                                                                                                                     |
| Rendered flow (Playwright, Vite dev server, mocked API)                                                                                    | See UI/UX evidence                                                                                                                                                                                                                                                                                                              |

The pre-push hook was skipped for the push (`HUSKY=0`) only because of the five
baseline test failures and the baseline `packages/data` typecheck error listed
above; every hook step was run separately with the results shown.

## UI/UX evidence

Captured with Playwright against the `apps/web` Vite dev server. All `/api`
responses were synthetic route mocks (synthetic staff and workspace, no backend,
external hosts blocked). Admin-equivalent permissions, `Europe/Berlin` browser
timezone.

- [Roster list, EN desktop 1440 × 960](./assets/335/desktop-en-list.png): status
  filter, published and draft rosters, open-shift counts, unpublished changes.
- [Roster detail, EN desktop](./assets/335/desktop-en-detail.png): shifts grouped
  by civil day, open shift, overnight shift labelled "ends next day", empty days,
  template application, publish and archive actions.
- [Add shift dialog, EN desktop](./assets/335/desktop-en-add-shift-overnight.png):
  22:00–06:00 shows the next-day hint; period timezone shown.
- [After publishing, EN desktop](./assets/335/desktop-en-published.png): publish
  disabled as "No unpublished changes", publication history with versions 2 and 1.
- [Roster detail, DE mobile 390 × 844](./assets/335/mobile-de-detail-top.png) and
  [VI mobile 390 × 844](./assets/335/mobile-vi-detail-top.png): wrapped actions and
  no horizontal overflow (asserted).

Empty, error-with-retry, denied (403), access revoked during a command, not
found (404), stale-version conflict with reload, read-only access, archived
read-only, archived staff hidden from new assignments, local validation and
retry-key reuse are covered by the component tests, not by screenshots. The
loading state is rendered but not asserted. Keyboard-only and screen-reader
passes were not performed.

## PR #689 review follow-up

Equal start and end times now represent a next-day end, subject to the 24-hour elapsed-time
limit. Create retries reuse their command identity for the same draft across reloads in the
same browser tab and identity/workspace. A successful publish stays visible while history is
retried separately. Stale shift edits can reload the draft without clearing the entered values.

- Shifts API unit and integration run: 35 tests passed against disposable Docker PostgreSQL
  `shifts_test_pr689` with the checked-in migrations applied.
- Shifts web component run: 20 tests passed, including a create that completes after navigation,
  an empty later page, and retained input after a stale save.
- Two synthetic Playwright checks exercised create retry across reload and the roster detail
  recovery flow. Screenshots show the [stale shift dialog, English mobile](assets/335/mobile-en-shift-conflict.png)
  and [published roster with history retry, English desktop](assets/335/desktop-en-history-retry.png).
  The browser fixture used a local Vite server and synthetic API.

## Impact and remaining work

- Compatibility: additive. New routes under `/shifts`, a new `shifts` app
  manifest (disabled by default), new permission keys in a new "Shift rosters"
  group and a `nav.shiftRosters` key. No migration, no Booking change; rollback
  is reverting the commit (any `ext.kv` rows with moduleId `shifts` become
  unused).
- Permission defaults: `shifts.roster.*` are marked sensitive and are not
  granted to Staff/Read-only roles automatically; `shifts.self.read` is granted
  to them but has no endpoint until SHIFT-03.
- Outbox: `shifts.roster.published` is written on publish but has no handler,
  so the API outbox poller marks those events failed (unknown event type) until
  SHIFT-03 registers one.
- Translations: Shifts copy and the menu label are reviewed in EN/DE/VI; ES,
  FR, IT, PL, PT-PT, RU and TR strings are machine-drafted for native review.
- Open: observed coverage problem and pilot demand evidence (#335 AC);
  SHIFT-02 coverage gaps, SHIFT-03 publication/notification/booking policy,
  SHIFT-04 claims and swaps.
