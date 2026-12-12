# 338 — Open-shift claims and manager-reviewed swaps through Requests (SHIFT-04)

## Tracking and outcome

- Issue and parent:
  [#338](https://github.com/Corely-AI/corely/issues/338), the last child of epic
  [EP-SHIFTS / #290](https://github.com/Corely-AI/corely/issues/290).
- Stacking: the branch starts from SHIFT-03
  ([#694](https://github.com/Corely-AI/corely/pull/694)) and merges in SHIFT-02
  ([#693](https://github.com/Corely-AI/corely/pull/693)). Both build on SHIFT-01
  ([#689](https://github.com/Corely-AI/corely/pull/689)). Until those merge, the
  PR diff also shows their commits.
- Branch and intended PR base: `338-shift-claims-swaps` →
  `290-shifts-coverage-rosters` (epic branch).
- PR: [#695](https://github.com/Corely-AI/corely/pull/695) (Draft).
- Acceptance criteria (issue #338):
  - Staff can claim published open shifts and request swaps as Requests with no
    private reason: done (`SHIFT_CLAIM`, `SHIFT_SWAP`; drafts hold references
    only).
  - Managers review through the existing Requests review UI: done (shift
    summary, approve, return, reject, retry).
  - Approval rechecks the shift state, publication version and SHIFT-02
    conflicts inside the transaction, then publishes once: done
    (`ShiftChangeRequestsService.applyApproved`, reusing SHIFT-03
    `publishInTransaction` and its notifications).
  - Competing claims serialize and exactly one wins. The loser fails with
    `REJECTED_BY_SHIFTS` and keeps its history: done (DB race tests).
  - Idempotent per request id and version: done (Shifts replay key).
  - No pilot or customer evidence was collected. Demand remains unvalidated.
- Integration piece: the SHIFT-03 publish confirmation now shows SHIFT-02
  coverage gaps and shifts with blocking conflicts as a non-blocking warning.
  This closes the gap stated in #694.
- Scope exclusions: counterpart consent, payroll, employment decisions,
  AI allocation, time tracking, Prisma schema changes and migrations.

## Promotion gate

EP-SHIFTS is a conditional P2 epic. It proceeds under the bounded maintainer
exception in
[P2 promotion criteria](../products/corely/p2-promotion-criteria.md#ep-shifts--290),
which covers SHIFT-01 to SHIFT-04. Demand is **not validated**. Shifts stays
`defaultEnabled: false`.

## Reuse and plan

- Requests owns request records, routing (approval policies per kind), review
  history, audit and the two-phase apply hand-off already used for absences.
  It gains a `REQUEST_SHIFT_CHANGES` port, which `ShiftChangeRequestsService`
  implements from `shifts/public`. Requests never reads Shifts storage.
- Shifts reuses `assignShift`, `isEligible`, `ShiftConflictService` (SHIFT-02)
  and `publishInTransaction` plus the publication notifier (SHIFT-03).
- People is read only through the existing Shifts staff directory and conflict
  lookups.
- Storage: `ext.kv` only (Requests records and Shifts replays). No migration.
- Web: My shifts (`packages/web-features`) and the Requests module (`apps/web`).
  No new route.
- To keep files under 500 lines, the Requests use case moved its helpers, review
  flow and routing flow into `request-support.ts`, `request-core.ts`,
  `request-review-flow.ts` and `request-routing-flow.ts`. Its constructor keeps
  the same parameters plus an optional Shifts port.
- Canonical design:
  [Shifts module, SHIFT-04 section](../backend/shifts.md#shift-04-open-shift-claims-and-manager-reviewed-swaps).

## Merge of SHIFT-02 into SHIFT-03

Merge commit `390d0c0d9`. The conflicts were all additive, and both sides were
kept:

- contracts and web-features `index.ts` exports;
- `people.module.ts`, `people/public`, `shifts/public` and `shifts.module.ts`,
  where the duplicate `StaffOperationsLookup` import became one import;
- `roster-detail.tsx`;
- `shift-rosters-page.tsx`, which keeps both clients;
- `docs/backend/shifts.md`, with SHIFT-02 before SHIFT-03;
- the `docs/README.md` Shifts line.

`roster-detail.tsx` then exceeded 500 lines. The publication history and the
template picker moved to their own components.

The SHIFT-03 publication test fixture now passes `acknowledgeWarnings: true` when
adding assigned shifts, because SHIFT-02 rules apply on the merged branch.

## Verification

Checked on `338-shift-claims-swaps` with macOS and Node/pnpm from the repository
lockfile. Database tests ran only against disposable databases in a local Docker
PostgreSQL container (`shifts-338-pg`): `shifts_test_338`, `people_test_338`,
`openbuk_test_338` and `corely_309_test_338`. Migrations were applied with
`prisma migrate deploy`. `DATABASE_URL` pointed at the same local databases only
so that Nest modules load. No remote database was used.

| Command or check                                                                    | Result and limits                                                                                                                                                                                             |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vitest run src/modules/shifts src/modules/background/runtime/modules/shifts` (API) | 16 files, 96 passed. This includes the new domain tests (5) and DB integration tests for claims (4: HTTP reads, submit rejections, the approval race through Requests, the direct applier race) and swaps (4) |
| `vitest run src/modules/requests` (API)                                             | 2 files, 11 passed: the existing Requests integration suite (9) and the new support tests (2)                                                                                                                 |
| `vitest run src/modules/people src/modules/operations` (API)                        | 14 files passed, 1 skipped; 88 tests passed, 6 skipped                                                                                                                                                        |
| `vitest run src/modules/booking` (API)                                              | 11 files passed, 1 skipped; 39 tests passed, 3 skipped. The skipped import test needs a separately named database                                                                                             |
| `vitest run src/modules/shifts` (`packages/web-features`)                           | 7 files, 48 passed, including the new claim/swap suite (6) and the coverage warning test                                                                                                                      |
| `vitest run src/modules/operational-requests` (`apps/web`)                          | 1 file, 7 passed                                                                                                                                                                                              |
| `pnpm test:unit` (`DATABASE_URL` on the local database)                             | 431 files: 2096 passed, 7 skipped, 5 failed. The 5 failures are the known `undici` baseline: `guest-only.spec.tsx` (2) and `workspace-session-provider.spec.tsx` (3)                                          |
| `pnpm build:api`                                                                    | Passed                                                                                                                                                                                                        |
| `pnpm -r --no-bail --filter '!@corely/e2e' typecheck`                               | 51 packages passed. `packages/data` fails with the known baseline TS2375 in `prisma-idempotency.adapter.ts`; that file is untouched                                                                           |
| `pnpm arch:check`                                                                   | Passed                                                                                                                                                                                                        |
| `eslint --quiet` on the 85 changed TS/TSX files                                     | 0 errors                                                                                                                                                                                                      |
| `prettier --check` on the 116 changed files                                         | Passed                                                                                                                                                                                                        |
| Rendered flow (Playwright, Vite dev server, mocked API)                             | See UI/UX evidence                                                                                                                                                                                            |

## UI/UX evidence

Captured with Playwright against the `apps/web` Vite dev server. All `/api`
responses were synthetic route mocks: synthetic staff and workspace, no backend,
external hosts blocked. Permissions were admin-equivalent, and the browser time
zone was `Europe/Berlin`.

Desktop, EN, 1440 × 960:

- [My shifts after a claim](./assets/338/desktop-en-my-shifts-claim.png):
  **Request swap** on own upcoming shifts. Open shifts appear with a soft
  warning, and the sent claim links to its request.
- [Swap dialog](./assets/338/desktop-en-swap-dialog.png): colleague and optional
  shift in return.
- [Request review](./assets/338/desktop-en-request-review.png) and the
  [approve confirmation](./assets/338/desktop-en-approve-confirmation.png), which
  says the change is published at once.
- [Refused application](./assets/338/desktop-en-request-refused.png):
  republished-roster notice, Shifts reason and the retry without a time zone.
- [Publish confirmation with the coverage warning](./assets/338/desktop-en-publish-coverage-warning.png).

Phone, 390 × 844, DE and VI:

- My shifts after a claim:
  [DE](./assets/338/phone-de-my-shifts-claim.png),
  [VI](./assets/338/phone-vi-my-shifts-claim.png).
- Swap dialog:
  [DE](./assets/338/phone-de-swap-dialog.png),
  [VI](./assets/338/phone-vi-swap-dialog.png).
- Request review:
  [DE](./assets/338/phone-de-request-review.png),
  [VI](./assets/338/phone-vi-request-review.png).

The capture asserts that no screen overflows horizontally.

Component tests cover these states instead of screenshots: refusal copy, no
reviewer configured, a draft that was created but not submitted, retries with a
stable key, hand-over without a return shift, the UI without the Requests
client, the absence time-zone step and the Shifts-unavailable summary.

Keyboard-only and screen-reader passes were not performed.

## Impact and remaining work

- Compatibility: additive.
  - New routes `GET /shifts/me/open-shifts` and `GET /shifts/me/swap-options`.
  - New Requests kinds.
  - `application.failure` gains `REJECTED_BY_SHIFTS` with an optional
    `shiftsReason`.
  - `POST /operational-requests/:id/apply` accepts a body without `timezone` for
    shift kinds.
  - Request responses gain an optional `shiftChange`.
  - No migration. Before reverting to a build without shift request support, stop
    writes of shift requests and back up their records. Archive and remove every
    stored `SHIFT_CLAIM` and `SHIFT_SWAP` record through the Requests persistence
    owner, or convert the complete records to a format accepted by the rollback
    build. Verify that no stored record retains either kind and that the previous
    build can read Requests before resuming traffic. Withdrawal preserves the kind.
- Translations: staff copy covers all ten Corely locales. EN, DE and VI were
  reviewed. ES, FR, IT, PL, PT-PT, RU and TR are machine-drafted. Requests copy
  exists only in EN, DE and VI, as before.
- Known gaps:
  - No in-app counterpart consent. The manager's review is the control.
  - Requests made against an older publication are refused, not rebased.
  - Swap options do not show colleagues' availability. Approval rechecks it.
  - The Requests detail still shows the generic Attachments card for shift
    kinds.
- Open: pilot demand and adoption evidence for the whole epic.
