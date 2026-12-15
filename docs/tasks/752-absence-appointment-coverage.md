# 752 · Resolve appointments during a staff absence

## Tracking and outcome

[Issue #752](https://github.com/Corely-AI/corely/issues/752) extends the work in
#307, #327, #318 and #330. The branch `752-absence-appointment-coverage` targets
`development` from `e108d306c`. The linked draft PR carries the review status.

Managers can keep a future single-staff appointment at its original time by
confirming a qualified substitute. They can also review a move or cancel one
appointment. Multi-resource transfers, bulk changes, new messages and changes
to absence approval are outside this scope.

## Reuse and plan

- People supplies an opaque version for each appointment that overlaps an
  approved absence. The version changes with the underlying absence revisions.
- The [agenda](../products/openbuk/booking-availability.md#cover-during-a-staff-absence)
  lists conflicts in the selected day or week. Selecting cover uses the existing
  service roster and slot calculation. The preview reserves nothing.
- Confirmation locks the booking and both resources in a consistent order,
  rechecks the exact preview, replaces the allocation and updates the displayed
  staff name in the same transaction. The original checkout receipt is separate.
  The existing move receipt, audit and outbox handle retries and traceability.
- Moving or cancelling from a flagged appointment also checks the absence
  version. A withdrawn absence invalidates that decision.

## Verification

Checked on 15 December 2026 with Node 22.21.1 and pnpm 10.26.0. Tests used
synthetic records in disposable PostgreSQL 16 databases in Docker, initialized
with the repository migrations. No production services were used.

| Check                                                                                                                                    | Result                                                                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API Vitest, one worker, OpenBuk booking suites, staff window intersection, absence and absence exception suites, workspace authorization | 63 passed, including 4 new coverage tests. Use a disposable `openbuk_test_import_*` database for the import suite and a separate `people_test_*` database for the absence fixture. |
| API Vitest, appointment review integration                                                                                               | 4 passed                                                                                                                                                                           |
| `pnpm exec vitest run apps/web/src/modules/openbuk --maxWorkers=2 --minWorkers=1`                                                        | 23 passed                                                                                                                                                                          |
| Contracts, API and web builds, API and web type checks, `pnpm arch:check`                                                                | Passed. Build contracts before dependent packages on a clean checkout. Vite reported large chunks.                                                                                 |
| E2E TypeScript                                                                                                                           | The new spec passed a strict standalone type check. The package check reported 73 diagnostics in other files, including optional Playwright configuration fields.                  |
| Chromium on the standalone Studio build                                                                                                  | 3 passed with mocked API responses. See below.                                                                                                                                     |

## [PR #753](https://github.com/Corely-AI/corely/pull/753) review follow-up

The original staff assignment is read separately from eligible destinations.
Same-time cover can proceed inside the studio notice window. A pending
cancellation can complete after the start, and an authorized retry returns
the committed result without repeating side effects.

Six of seven new regression cases failed before the fix. All 11 cases in
`openbuk-absence-coverage.int.test.ts` passed afterward. The focused API
Vitest runs passed 82 tests across 19 files, including the coverage suite,
OpenBuk, staff windows, absences, appointment review and workspace authorization.
The tests used disposable Docker PostgreSQL 16 databases. The follow-up
changes only the API and documentation.

## UI/UX evidence

Serve the web build locally in Docker with SPA fallback, setting
`VITE_OPENBUK_APP_URL` to the serving origin and `VITE_API_URL=/api` at
build time. Set `OPENBUK_BASE_URL` to that origin and `OPENBUK_STANDALONE=1`.
Run the [browser spec](../../apps/e2e/tests/openbuk/absence-coverage.e2e.spec.ts)
with `pnpm --dir apps/e2e exec playwright test --config playwright.openbuk.config.ts absence-coverage.e2e.spec.ts`.

The test attaches three screenshots per locale to its Playwright results.
The manager's `/app` schedule showed two pending appointments and an unaffected
third appointment. The preview kept 11:00–11:45 Europe/Berlin. After confirmation,
the first row showed the substitute and the second still needed review.

| Viewport                        | Observations                                                                                                                    |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| English 1440 × 960              | The warning and actions fit on each row. Returning from an empty choice list restored keyboard focus.                           |
| German and Vietnamese 390 × 844 | Actions wrapped within the screen. The current and proposed staff and unchanged time were visible without horizontal scrolling. |

The browser check covers keyboard selection, leaving without applying,
stale responses, denial and successful refresh. It uses synthetic API
responses and local fallback fonts. The embedded shell and an end-to-end
connection to the running API were not visually verified. Screenshots are
generated locally and are not attached to the repository.

## Impact and remaining work

There is no new schema, migration or provider. Roll back the client and API
together if necessary. Completed reassignments remain ordinary Booking
allocations. Full repository checks and native review of translated strings
remain outstanding.
