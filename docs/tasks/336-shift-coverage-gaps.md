# 336 — Assign shifts and expose deterministic coverage gaps (SHIFT-02)

## Tracking and outcome

- Issue and parent/dependencies:
  [#336](https://github.com/Corely-AI/corely/issues/336), parent epic
  [EP-SHIFTS / #290](https://github.com/Corely-AI/corely/issues/290). Builds on
  SHIFT-01 ([#335](https://github.com/Corely-AI/corely/issues/335), PR
  [#689](https://github.com/Corely-AI/corely/pull/689)) and People availability
  (PEOPLE-03, [#307](https://github.com/Corely-AI/corely/issues/307)). SHIFT-04
  (#338) reuses the conflict engine.
- Branch and intended PR base: `336-shift-coverage-gaps`, branched from
  `335-shift-roster-model` and stacked on PR #689, → `290-shifts-coverage-rosters`.
- PR: [#693](https://github.com/Corely-AI/corely/pull/693) (Draft).
- Goal: managers see where staffing is insufficient before publishing a roster.
- Acceptance criteria and status:
  - Assignments and open shifts against configurable coverage requirements, staff
    eligibility and availability: implemented (requirements and per-label
    eligibility on the roster period; assign/unassign; candidates list).
  - Overlap, approved absence, overnight and effective-date conflicts explained with
    source references: implemented (`source: {type, id, periodId}` on every
    conflict).
  - Deterministic coverage summaries; AI cannot allocate: implemented as
    `method: "deterministic-rules"`. **AI explanation is not implemented.**
  - No private absence reasons for anyone; only managers assign; stale saves require
    revalidation: implemented and tested.
- Scope exclusions: AI explanation, automatic or suggested allocation, ranking of
  staff, publication notification and booking policy (SHIFT-03), claims and swaps
  (SHIFT-04), payroll, time tracking, labor-law rules, Prisma schema changes and
  migrations, Booking behavior.

## Promotion gate

Unchanged from SHIFT-01: EP-SHIFTS is a conditional P2 epic implemented under the
bounded maintainer exception in
[P2 promotion criteria](../products/corely/p2-promotion-criteria.md#ep-shifts--290).
Demand is **not validated**; the app stays `defaultEnabled: false`.

## Reuse and plan

- Availability: People owns working patterns and absences. A new narrow public
  lookup, `StaffShiftAvailabilityLookup` (`people/public`), returns neutral working
  windows, effective windows and approved absence blocks as
  `{startAt, endAt, sourceId}` only. Shifts reads it through the
  `SHIFTS_STAFF_AVAILABILITY` port; no People tables are read directly and no
  absence reason, kind, notes or pending request leaves People.
- Staff existence/archival: existing `StaffOperationsLookup` via
  `ShiftsStaffService`.
- Storage: no new tables, no migration. Requirements and eligibility are fields of
  the existing roster period record in `ext.kv` (default `[]`, so SHIFT-01 records
  still parse).
- Commands: existing `ShiftsCommandRunner` (idempotency, Shifts then People lock,
  re-authorization inside the transaction), `AUDIT_PORT` in the same transaction.
  No outbox event is added.
- Web: extends the SHIFT-01 roster detail in
  `packages/web-features/src/modules/shifts` with shared `@corely/ui` primitives.
- Canonical design, rules, endpoints and error codes:
  [Shifts module, SHIFT-02 section](../backend/shifts.md#shift-02-coverage-requirements-assignment-and-conflicts).

## Verification

Checked on `336-shift-coverage-gaps`, macOS, Node/pnpm from the repository lockfile.
Database tests ran only against a disposable local Docker PostgreSQL 16 database
named `shifts_test_336` (port 55436) with migrations applied by
`prisma migrate deploy`; the Shifts fixture refuses any database not named
`shifts_test_*`. No remote database was used.

| Command or manual check                                                                                                        | Result and limits                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SHIFTS_TEST_DATABASE_URL=…/shifts_test_336 pnpm --filter @corely/api exec vitest run src/modules/shifts` + People lookup spec | 9 files, 62 tests. Conflict engine (9: overlap, touching, overnight, DST spring/fall, approved absence, effective dates, archived, eligibility, ordering), coverage and settings (9), People lookup (4), PostgreSQL coverage/assignment (6: permissions, absence privacy, warning acknowledgement and audit, stale and replay, end-to-end gaps, tenant/workspace isolation) plus the SHIFT-01 suites. See the flake note below |
| `pnpm --filter @corely/web-features exec vitest run src/modules/shifts`                                                        | 3 files, 27 tests passed (list 7, detail 10, coverage 10)                                                                                                                                                                                                                                                                                                                                                                      |
| `DATABASE_URL=…/shifts_test_336 pnpm test:unit`                                                                                | 421 files: 2050 passed, 7 skipped, 5 failed. The failures are the known baseline `apps/web` `guest-only.spec.tsx` (2) and `web-shared-session` `workspace-session-provider.spec.tsx` (3)                                                                                                                                                                                                                                       |
| `pnpm -r --no-bail --filter '!@corely/e2e' typecheck` (after `pnpm build:api`)                                                 | 51 packages pass; only `packages/data` `prisma-idempotency.adapter.ts` fails (TS2375, baseline; file unchanged here)                                                                                                                                                                                                                                                                                                           |
| `pnpm build:api`                                                                                                               | Passed                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `pnpm arch:check`                                                                                                              | Passed                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `eslint --quiet` on the 42 changed TS/TSX files                                                                                | 0 errors                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `prettier --check --ignore-unknown` on all changed files                                                                       | Passed                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `pnpm locales:check`                                                                                                           | Fails at the baseline of 6664 errors; none reference `coverage-copy`                                                                                                                                                                                                                                                                                                                                                           |
| Rendered flow (Playwright, Vite dev server, mocked API)                                                                        | See UI/UX evidence                                                                                                                                                                                                                                                                                                                                                                                                             |

Flake note: in one of six full runs of the Shifts API suite against a freshly
migrated database, the SHIFT-01 test `roster-access.int.test.ts` "separates read,
manage and publish permissions" received 404 instead of 403 for a publisher adding
an unstaffed shift. That path does not reach the SHIFT-02 conflict check. The file
passed on three isolated reruns and the full suite passed on four further runs. The
cause was not identified.

## UI/UX evidence

Captured with Playwright against the `apps/web` Vite dev server. All `/api`
responses were synthetic route mocks (synthetic staff, no backend, external hosts
blocked). Admin-equivalent permissions, `Europe/Berlin` browser timezone.

- [Coverage panel, EN desktop](./assets/336/desktop-en-coverage-panel.png): totals,
  per-requirement status, conflicts to resolve with neutral explanations, open
  shifts with Assign.
- [Roster detail with coverage, EN desktop](./assets/336/desktop-en-detail.png).
- [Assign dialog with a warning, EN desktop](./assets/336/desktop-en-assign-warning.png):
  blocked candidates disabled, warning acknowledgement required.
- [Stale version, EN desktop](./assets/336/desktop-en-assign-stale.png): "Reload and
  re-check".
- [Requirements editor](./assets/336/desktop-en-requirements.png) and
  [eligibility editor](./assets/336/desktop-en-eligibility.png), EN desktop.
- Mobile 390 × 844, no horizontal overflow (asserted):
  [DE coverage panel](./assets/336/mobile-de-coverage-panel.png),
  [DE assign dialog](./assets/336/mobile-de-assign-warning.png),
  [VI coverage panel](./assets/336/mobile-vi-coverage-panel.png),
  [VI assign dialog](./assets/336/mobile-vi-assign-warning.png).

Read-only access, blocked save after re-check, warning acknowledgement in the shift
editor and the retry state when coverage cannot be loaded are covered by component
tests, not screenshots. Keyboard-only and screen-reader passes were not performed.

## Impact and remaining work

- Compatibility: additive routes under `/shifts/periods/:periodId` and additive
  contract fields with defaults. Behavior change: the SHIFT-01 add/update shift
  commands now return 409 `Shifts:ASSIGNMENT_BLOCKED` or
  `Shifts:WARNINGS_UNACKNOWLEDGED` when a staffed shift conflicts; clients pass
  `acknowledgeWarnings: true` to accept warnings. Rollback is reverting the commit;
  stored requirements and eligibility are then ignored by SHIFT-01 parsing.
- Performance: working windows are resolved minute by minute; a period with 500
  fully staffed 8-hour shifts takes about one second to evaluate. Revisit before
  raising period limits.
- Translations: coverage copy is reviewed in EN/DE/VI; ES, FR, IT, PL, PT-PT, RU and
  TR are machine-drafted for native review.
- Open: AI explanation of gaps (deliberately not built), pilot demand evidence,
  SHIFT-03 publication/notification/booking policy, SHIFT-04 claims and swaps.
