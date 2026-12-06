# 340 Import Clockify working time with transparent corrections

## Tracking and outcome

- Issue and parent/dependencies: [#340](https://github.com/Corely-AI/corely/issues/340) (TIME-02),
  epic #291. Stacked on TIME-01 [#687](https://github.com/Corely-AI/corely/pull/687)
  (branch `339-time-recording-decision`), which records the binding
  [decision](339-time-recording-decision.md).
- Branch and intended PR base: `340-time-import-corrections` → `291-corely-time`.
- Goal: managers connect Clockify and link staff explicitly; Sync now imports entries idempotently
  with revisions, removals and freshness; employees see their own time with flags and request
  corrections; reviewers approve or reject with append-only history.
- Scope exclusions: period review, sign-off and export (TIME-03 #341), automatic staff matching,
  writing to Clockify, a scheduled runner (see below), payroll or labour-law calculations.

## Reuse and plan

Canonical description: [Working time](../backend/working-time.md).

- Integrations owns the Clockify credential (`IntegrationConnection`, encrypted secret). A new
  public `WorkspaceIntegrationConnections` service exposes latest/save/status/secret per
  workspace; the only schema change is the additive `CLOCKIFY` enum value.
- People owns staff identity; Time uses `StaffOperationsLookup` from `people/public`.
- Time stores records, corrections, links, source state and replays in `ext.kv` (module `time`).
- Permissions extend the identity catalog; the manifest reuses menus and entitlements
  (`app.time.enabled`, default off); audit and outbox use the existing ports.
- Web screens follow the CRUD loading/empty/error states with all 10 locale catalogs.

Interpretations made where the decision left room:

- Workspace time zone = tenant time zone (workspaces have none); fallback UTC.
- A record's work date is the local date of its start; overlapping intervals are flagged but
  both counted. `breakOutsideWork` flags a break outside every effective REGULAR interval
  for the same staff member, including gaps during a night shift.
- `reviewRequired` clears only when a newer correction based on the latest revision is approved.
- Unknown or unmappable Clockify entries, and ids over 150 characters, are counted as unsupported
  and skipped, but still count as seen (never marked removed). Incomplete reads remove nothing.
- Relinking a staff member re-attributes records on the next sync, so relinking or unlinking is
  refused while pending or approved corrections exist on that link's records.
- Connection writes use Integrations within the Time transaction. The generic Integrations
  endpoints refuse `clockify` connections. Provider requests resolve credentials and connection
  configuration from the same stored version.
- Month views without `?month=` use the current month in the workspace time zone.
- No scheduled runner: Clockify's free plan has a low hourly request limit, and a cross-tenant job
  needs its own enumeration and backoff policy. Sync is manual for now.

## Verification

Checked on 5 December 2026, Node 24, on top of `9b49c13c9`. Database checks used a disposable
container `corely-time-340-pg` (port 55491, database `time_test_340`), removed afterwards.

| Command or manual check                                                | Result and limits                                                                                                                                      |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `prisma migrate deploy` on the disposable database                     | Passed; migration contains only `ALTER TYPE ... ADD VALUE 'CLOCKIFY'`.                                                                                 |
| `vitest run src/modules/time/__tests__/` with `TIME_TEST_DATABASE_URL` | 6 files, 38 tests passed (stable over repeated runs).                                                                                                  |
| `tsc -p services/api/tsconfig.json --noEmit`                           | Passed.                                                                                                                                                |
| `apps/web`: `tsc --noEmit`, `tsc -p tsconfig.node.json --noEmit`       | Passed.                                                                                                                                                |
| ESLint on Time API, contracts, web module and e2e files                | No errors or warnings in new files.                                                                                                                    |
| `vitest run src/modules/working-time` (apps/web)                       | 3 tests passed.                                                                                                                                        |
| `pnpm arch:check`                                                      | Passed.                                                                                                                                                |
| `pnpm locales:check`                                                   | Fails identically on base and branch (pre-existing missing keys); no `workingTime`/`nav.time*` rows.                                                   |
| `playwright test --config playwright.time.config.ts`                   | 2 journeys passed against the built web app (`VITE_API_BASE_URL=/api`) and a synthetic API stand-in.                                                   |
| `pnpm --filter @corely/api time:clockify-proof` without credentials    | Exits 1 with a validation message before any network call. Not run against a live account.                                                             |
| Platform/identity/integrations/people specs and AppModule DI smoke     | DI smoke passed; 4 failures in entitlement/menu int tests are identical on the unchanged base.                                                         |
| `pnpm test:unit`                                                       | 2009 passed, 7 skipped, 5 failed: only the known Node 24 baseline failures in `guest-only.spec.tsx` (2) and `workspace-session-provider.spec.tsx` (3). |

Review follow-up (6 December 2026, new commit on the same branch, fresh disposable container
`corely-time-340-pg`, removed afterwards) for the ten findings of the independent PR review:
bounded reads/evaluation, unsupported ids, paging end and incomplete reads, night-shift breaks,
relink with corrections, generic Integrations writes, API-key replay, id length cap, secrets
export and the browser-time-zone month default.

| Command                                                                | Result                                                                                                                                               |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vitest run src/modules/time/__tests__/` with `TIME_TEST_DATABASE_URL` | 7 files, 51 tests passed (new `time-source-safety.int.test.ts` and new domain/client cases).                                                         |
| `vitest run src/modules/integrations` (services/api)                   | 4 files, 14 tests passed, including new `owned-connection-kinds.spec.ts`.                                                                            |
| `tsc --noEmit` for `services/api` and `apps/web`                       | Passed. `apps/e2e` has pre-existing TS6307 file-list errors outside `tests/time`.                                                                    |
| ESLint and Prettier on changed files; `pnpm arch:check`                | No errors (only pre-existing non-null-assertion warnings in Integrations use cases); Prettier clean; architecture check passed.                      |
| `apps/web` `vitest run src/modules/working-time`; Playwright time      | 3 tests passed; 2 journeys passed (the first now opens `/time/me` without a month and sees the API's month). Screenshots unchanged, not regenerated. |

The repository's Prisma schema shows unrelated drift against migrations (accounting tables and
index renames); `migrate dev --create-only` picked it up, so the migration was trimmed by hand.

## UI/UX evidence

Built Backoffice in Chromium with synthetic data only (stand-in Time API and Clockify users;
no real account). Desktop 1280 × 720, mobile 390 × 844, English. Mobile views were checked for
horizontal overflow.

- [My time, desktop](340-assets/my-time-desktop.png) and
  [correction dialog](340-assets/my-time-correction-dialog-desktop.png)
- [My time after approval, mobile](340-assets/my-time-mobile.png),
  [empty](340-assets/my-time-empty-mobile.png) and [error](340-assets/my-time-error-mobile.png)
- [Time review with pending inbox, desktop](340-assets/time-review-desktop.png),
  [staff detail](340-assets/time-staff-detail-desktop.png),
  [mobile after decision](340-assets/time-review-mobile.png) and
  [access denied](340-assets/time-review-denied-mobile.png)
- [Time sources, not connected](340-assets/time-sources-empty-desktop.png),
  [connected and synced](340-assets/time-sources-desktop.png),
  [explicit links](340-assets/time-sources-links-desktop.png) and
  [partial sync, mobile](340-assets/time-sources-partial-mobile.png)

The shell's navigation in these screenshots comes from the shared invoice fixture, so Time menu
entries are not shown there; the manifest menus are covered by the API manifest.

## PR #692 review follow-up

Unchanged correction endpoints retain the original Clockify instants, including seconds and
the offset during a repeated hour. Nonexistent wall times are rejected. The synthetic browser
journey exercised the employee and reviewer flows at desktop and mobile widths.
[Correction dialog, English desktop](340-assets/review-correction-dialog-desktop.png).

## Impact and remaining work

- Additive enum migration; Time is disabled by default per tenant. Rollback: disable the app;
  keep the `ext.kv` rows under module `time` so re-enabling retains staff links, corrections and
  review decisions. Clockify sync can only restore current provider entries. Record the tenant's
  prior People app state before enabling Time. Disabling Time leaves People enabled; have the
  Platform operator verify whether People is still required by the tenant or other apps.
- Outbox events `time.correction.decided` and `time.records.synced` have no consumer yet; like
  `people.absence.changed`, the poller records them as unhandled until TIME-03 adds handlers.
- Open: live Clockify proof (see [TIME-01](339-time-recording-decision.md#live-provider-proof-open)),
  scheduled sync policy, German/Vietnamese visual review, TIME-03 period review and export.
