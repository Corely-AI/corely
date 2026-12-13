# 341 Review working-time periods and export approved time

## Tracking and outcome

- Issue and parent/dependencies: [#341](https://github.com/Corely-AI/corely/issues/341) (TIME-03),
  epic #291. Hard prerequisite TIME-02 [#690](https://github.com/Corely-AI/corely/pull/690)
  (branch `340-time-import-corrections`), which follows the
  [TIME-01 decision](339-time-recording-decision.md).
- Branch and intended PR base: `341-time-period-export` → `340-time-import-corrections`.
- Goal: reviewers approve or return a staff member's month with explicit pending-correction and
  flag handling; an external payroll process receives approved time as immutable, traceable
  batches; corrections after approval or export produce explicit adjustments instead of silent
  replacement.
- Scope exclusions: payroll, wage, overtime or statutory calculations; automatic approval;
  compliance claims; sending exports to a payroll provider; a scheduled sync.

## Reuse and plan

Canonical description: [Working time](../backend/working-time.md#review-periods).

- Time (TIME-02) owns records and corrections. Period evaluation reuses its effective-record
  derivation, flag evaluation and bounded month reads (`time-month-records.ts`, shared with the
  month views), so a period, its snapshot and the month view always agree.
- Storage stays in `ext.kv` (module `time`): new buckets `periods:<month>`, `snapshots`,
  `exports:<month>`, `export-lines:<month>`, `export-index`, `export-snapshots`. No schema change
  or migration.
- The workspace writer lock, idempotency replays, `AuditPort`, `OutboxPort`, the permission
  catalog and the app manifest are reused. Two new danger permissions: `time.periods.review`,
  `time.export`; one new menu `nav.timeExports`.
- Contracts in `packages/contracts/src/time` (`time-period.schema.ts`, `time-export.schema.ts`).
- Web: a period card on the reviewer's staff month, a period notice on My time, status badges in
  the overview and the new `/time/exports` screen, all with loading, empty and error states in the
  10 locale catalogs.

Interpretations made where the ticket left room:

- A period is one staff member's calendar month in the workspace time zone; only records whose
  work date (local date of start) lies in the month count.
- Blockers: pending corrections in the month, running timers, invalid intervals and
  `reviewRequired` records. Voided or source-removed records never block or warn. Overlaps and breaks outside work are warnings that the reviewer must
  acknowledge one by one; acknowledgements are stored in the snapshot.
- Approval requires the period version and the content hash the reviewer saw; reviewers cannot
  approve or return their own month. A return needs a note, visible only to the employee and
  reviewers.
- After an approved correction or a sync that changes an approved month, the period becomes
  `changedAfterApproval` in the same transaction. Only months a change can affect (old/new starts
  of changed records and of their approved corrections, ±2 days) are re-evaluated. Corrections
  remain allowed on approved months.
- The content hash covers only export-relevant content (intervals, counted seconds, exclusions,
  day totals, time zone); provider provenance such as a changed description does not reopen. A
  reopen after a workspace time-zone change is recorded as `timeZoneChanged`.
- Months can be approved before they end; later changes reopen them. Period history keeps the
  first event plus the latest 499. Own-period detection also covers archived own profiles.
- Export lines are per staff member and day. A re-approved period that was exported produces
  signed per-day deltas against the last exported snapshot, referencing the earlier batch and line.
- A re-approval without per-day changes since the last export is not exported (no zero-line
  adjustment batches); the overview lists it as already exported with the covering batch.
- A batch takes its time zone from its snapshots; periods approved in different zones are
  exported separately (`Time:ExportMixedTimeZones`).
- CSV schema v1: seconds are authoritative; minutes and decimal hours are derived and rounded per
  row. Free text is protected against spreadsheet formulas. At most 50 periods per batch; lines
  are stored in chunks, so batch size is not bound by the 1 MiB extension-storage value limit.

## Verification

Checked on 6 December 2026, Node 24, after merging the TIME-02 review fixes (`8967a6f14`), and
again after the PR review fixes. Database checks used a fresh disposable container
`corely-time-341-pg` (database `time_test_341`) each time, removed afterwards.

| Command or manual check                                                    | Result and limits                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vitest run src/modules/time` with `TIME_TEST_DATABASE_URL` (services/api) | 11 files, 84 tests passed, twice. New: period state machine, export lines and CSV golden files, period/export integration (permissions, isolation, replay, concurrent exports, correction after export, bounded month evaluation). Review fixes: voided/removed records never block, hash ignores provenance, `timeZoneChanged`, history cap, affected months; chunked >1 MiB batch, unchanged re-approval, mixed time zones, archived own profile, description-only edit, only affected months loaded; each new integration test was checked to fail with its fix reverted. |
| `vitest run src/modules/integrations` (services/api)                       | Passed together with the Time suite (15 files, 98 tests).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `tsc --noEmit` for `services/api`; `apps/web` app and node configs         | Passed (`@corely/testkit` built locally first).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ESLint and Prettier on changed files; `pnpm arch:check`                    | No errors (non-null-assertion warnings only in test fixtures and pre-existing Integrations use cases); Prettier clean; architecture check passed.                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `pnpm locales:check`                                                       | Same output on base and branch (pre-existing missing keys); no `workingTime` or `nav.timeExports` rows.                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `apps/web` `vitest run src/modules/working-time`                           | 3 tests passed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `playwright test --config playwright.time.config.ts`                       | 4 journeys passed (2 new; the export journey also covers an unchanged re-approval) against the built web app (`VITE_API_BASE_URL=/api`) and a synthetic API stand-in.                                                                                                                                                                                                                                                                                                                                                                                                        |
| `pnpm test:unit`                                                           | 2036 passed, 7 skipped, 5 failed: only the known Node 24 baseline failures in `guest-only.spec.tsx` (2) and `workspace-session-provider.spec.tsx` (3).                                                                                                                                                                                                                                                                                                                                                                                                                       |

## UI/UX evidence

Built Backoffice in Chromium with synthetic data only (stand-in Time API; no real account).
Desktop 1280 × 720, mobile 390 × 844, English and German. Mobile views were checked for
horizontal overflow.

- Period review: [blocked by a running timer](341-assets/time-period-blocked-desktop.png),
  [approved after acknowledging flags](341-assets/time-period-approved-desktop.png) and
  [changed after approval and export](341-assets/time-period-changed-desktop.png)
- My time: [returned with the reviewer's note](341-assets/my-time-returned-desktop.png) and
  [approved, mobile](341-assets/my-time-approved-mobile.png)
- Time exports: [ready and not ready](341-assets/time-exports-ready-desktop.png),
  [conflict when a period is no longer ready](341-assets/time-exports-conflict-desktop.png),
  [first batch with lines](341-assets/time-exports-batch-desktop.png),
  [adjustment batch](341-assets/time-exports-adjustment-desktop.png),
  [re-approved without changes, already exported](341-assets/time-exports-unchanged-desktop.png),
  [mobile](341-assets/time-exports-mobile.png),
  [access denied, mobile](341-assets/time-exports-denied-mobile.png) and
  [German](341-assets/time-exports-de-desktop.png)

The shell's navigation in these screenshots comes from the shared invoice fixture, so Time menu
entries are not shown there; the manifest menus are covered by the API manifest. Screenshots show
the viewport of the scrolled shell, not the full page.

## PR #692 review follow-up

Approval controls and the displayed records now come from the same month evaluation. Warning
acknowledgements reset when the reviewed snapshot changes. The export dialog holds the selected
snapshot IDs until confirmation, and stale selections are blocked when the overview refreshes.

- Time API unit and integration run: 91 tests passed across 11 files, with checked-in migrations
  applied to the disposable Docker database `time_test_pr692`.
- Integration resolver, owned connections and web time formatting: 9 tests passed.
- Time Playwright suite: four tests passed against a production web build and synthetic API.
  The public-web default collection excluded the dedicated Time tests.
- Browser evidence: [approval, English desktop](341-assets/review-period-approved-desktop.png),
  [export conflict, English desktop](341-assets/review-exports-conflict-desktop.png), and
  [export history, English mobile](341-assets/review-exports-mobile.png).
  Existing suite coverage also exercised German exports. Live Clockify and recipient delivery
  were outside these checks.

## Impact and remaining work

- No migration. Time stays disabled by default per tenant. For a reversible rollback, disable
  Time and retain its period, snapshot, batch, line and index values. Those values establish the
  baseline for adjustment exports after re-enabling. If this history has been lost, restore it
  from backup and reconcile delivered batches with the recipient before resuming exports.
  While Time is disabled, existing CSVs cannot be re-downloaded through Time. Before disabling it
  or force-disabling People, verify outstanding batches have been downloaded and placed in
  authorized custody for reconciliation.
- Outbox events `time.period.approved|returned|reopened` and `time.export.created` are
  acknowledged but have no consumer yet (see
  [Outbox events](../backend/working-time.md#outbox-events)).
- Open: validation of CSV schema v1 with a payroll specialist or the receiving system, German and
  Vietnamese visual review by native speakers, live Clockify proof (TIME-01), scheduled sync.
