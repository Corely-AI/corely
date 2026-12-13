# Shifts: versioned roster model

[SHIFT-01 / #335](https://github.com/Corely-AI/corely/issues/335) under
[EP-SHIFTS / #290](https://github.com/Corely-AI/corely/issues/290) adds the
`shifts` domain module (product app "Corely Shifts", runtime `appId` `shifts`).
It plans roster periods, shift templates and planned shifts, and publishes
immutable roster versions. Implementation proceeds under a bounded maintainer
exception recorded in [P2 promotion criteria](../products/corely/p2-promotion-criteria.md#ep-shifts--290);
customer demand is **not validated** and the app ships `defaultEnabled: false`.

Planned shifts are **not** customer bookings, **not** actual worked time and
**not** POS register shifts. Configured times and limits are planning rules,
not labor-law compliance. No payroll, autonomous allocation or AI is involved.

## Ownership and references

| Concern                             | Owner                                                                              | How Shifts uses it                                                                                     |
| ----------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Roster periods, templates, versions | Shifts, `ext.kv` (moduleId `shifts`)                                               | Owned here                                                                                             |
| Staff profiles and archival         | People (`people/public` `StaffOperationsLookup`)                                   | Stores `staffId` references only; validates existence/archival inside the write transaction; no copies |
| Working patterns, absences          | People (`people/public` `StaffShiftAvailabilityLookup`)                            | SHIFT-02 reads neutral windows and `{startAt, endAt, sourceId}` absence blocks only; no reason or kind |
| Reservations, resources, occupancy  | Booking                                                                            | Not touched; booking policy is SHIFT-03                                                                |
| Permissions, app enablement         | Identity (`GetWorkspacePermissionsUseCase`), Platform (`TenantEntitlementService`) | Server-side authorization on every request                                                             |
| Audit, outbox                       | `AUDIT_PORT`, `OUTBOX_PORT` (`@corely/kernel`)                                     | Written in the same transaction as state                                                               |

No Prisma schema, table or migration is added. Storage follows the
[persistence strategy](../architecture/DATABASE_PERSISTENCE_STRATEGY.md) for
small modules.

## Storage (`ext.kv`, moduleId `shifts`)

| Scope                         | Key                                | Value                                                                 |
| ----------------------------- | ---------------------------------- | --------------------------------------------------------------------- |
| `workspace:<id>:periods`      | period id                          | `RosterPeriod` (working draft plus publication pointer)               |
| `workspace:<id>:publications` | `<periodId>:<version padded to 6>` | immutable `RosterPublication`; inserted with `create`, never upserted |
| `workspace:<id>:templates`    | template id                        | `ShiftTemplate`                                                       |
| `workspace:<id>:replays`      | sha256(userId, Idempotency-Key)    | `{ fingerprint, reference }`                                          |
| `workspace:<id>:settings`     | `workspace`                        | Reserved for SHIFT-03 booking policy; not written in SHIFT-01         |

`tenantId` is the trusted request tenant. Every write runs in one Prisma
transaction that first takes
`pg_advisory_xact_lock(hashtextextended(JSON["shifts", tenantId, workspaceId], 0))`.
Writes that validate staff references also take the People workspace lock
(ordering: Shifts, then People) so staff archival cannot interleave.

Limits: a period covers 1–31 civil days; ≤ 500 shifts per period; ≤ 50 template
entries (headcount 1–20 each); ≤ 200 publications per period; a shift lasts more
than 0 and at most 24 hours of real elapsed time. `SHIFTS_LIMITS` in contracts also
reserves ≤ 200 coverage requirements per period for SHIFT-02.

## Civil time and intervals

- A period has one IANA timezone (validated with `Intl`), fixed at creation.
- A shift has a civil `date` (the day it starts), `startTime` and `endTime`
  (`HH:mm`). `endTime <= startTime` ends on the next civil day. Equal times are valid
  when the interval is at most 24 hours of elapsed time. A shift must start inside the
  period and may end on the following day.
- The server derives `startsAt`/`endsAt` (UTC ISO) from the period timezone.
  Nonexistent local times (DST gap, e.g. 02:30 on 29 March 2026 in
  `Europe/Berlin`) are rejected. Ambiguous times (DST fold) use the **first**
  occurrence. Durations are real elapsed time, so a 22:00–06:00 shift is 7 h on
  the spring-forward night and 9 h on the fall-back night.
- Templates are timezone-neutral weekly lines (`dayOfWeek` 0 = Sunday … 6).
  Applying one adds `headcount` **open** shifts (`staffId: null`) for every
  matching civil day of the period in the period's timezone; existing shifts are
  kept. A template time that does not exist on a DST day rejects the whole
  application.

## Lifecycle and versions

- `DRAFT` → first publish → `PUBLISHED`; `ARCHIVED` from either state.
- `version` is the optimistic-concurrency version of the working draft. Every
  command sends the expected `version`; a mismatch returns `409`
  (`Shifts:STALE_VERSION`, "reload"). Publishing also advances `version`.
- Shift changes and template application set `hasUnpublishedChanges: true`;
  renaming does not (the name is not part of a publication).
- `POST /shifts/periods/:id/publish {version}` stores publication `n + 1` with
  `sourceDraftVersion`, `publishedByUserId` and the sorted shift snapshot, sets
  `status: PUBLISHED`, `publishedVersion`, `publishedAt` and
  `hasUnpublishedChanges: false`. Publishing with no unpublished changes returns
  `409`. Publishing re-validates every assigned staff reference.
- Publications are insert-only; editing, republishing or archiving never changes
  earlier versions. Archived periods reject every change and publish, while
  their history stays readable.

## Commands, idempotency and errors

All commands require an `Idempotency-Key` (or `X-Idempotency-Key`) matching
`^[\w-]{1,160}$`. The same user, workspace and key with the same payload returns
the referenced aggregate without re-executing; a different payload returns `409`
(`Shifts:IDEMPOTENCY_KEY_REUSED`). State, audit, outbox and replay rows commit or
roll back together, so a failed command can be retried with the same key.

| Status | Meaning                                                                                                                                  |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | Invalid input or rule: interval, DST gap, outside period, limits, unknown/cross-workspace staff (`Shifts:STAFF_UNKNOWN`), archived staff |
| 403    | Missing workspace context, Shifts or People app disabled, or missing permission                                                          |
| 404    | Period, shift, template or publication not in this workspace                                                                             |
| 409    | Stale version or template version, reused key, archived period/template, nothing to publish                                              |

Unknown and other-workspace staff return the same error; no existence is leaked.

## HTTP API (prefix `/shifts`, `Cache-Control: private, no-store`)

| Method and path                                                                   | Permission     |
| --------------------------------------------------------------------------------- | -------------- |
| `GET /periods?status=ACTIVE\|DRAFT\|PUBLISHED\|ARCHIVED\|ALL&page&pageSize`       | read           |
| `POST /periods` `{name, timezone, startDate, endDate}`                            | read + manage  |
| `GET /periods/:periodId`                                                          | read           |
| `PATCH /periods/:periodId` `{version, name}`                                      | read + manage  |
| `POST /periods/:periodId/archive` `{version}`                                     | read + manage  |
| `POST /periods/:periodId/shifts` `{version, shift}`                               | read + manage  |
| `PATCH /periods/:periodId/shifts/:shiftId` `{version, shift}`                     | read + manage  |
| `POST /periods/:periodId/shifts/:shiftId/remove` `{version}`                      | read + manage  |
| `POST /periods/:periodId/apply-template` `{version, templateId, templateVersion}` | read + manage  |
| `POST /periods/:periodId/publish` `{version}`                                     | read + publish |
| `GET /periods/:periodId/publications`                                             | read           |
| `GET /periods/:periodId/publications/:version`                                    | read           |
| `GET /templates?archived=active\|archived\|all`                                   | read           |
| `POST /templates` `{name, entries}`                                               | read + manage  |
| `GET /templates/:templateId`                                                      | read           |
| `PATCH /templates/:templateId` `{version, name, entries}`                         | read + manage  |
| `POST /templates/:templateId/archive` `{version}`                                 | read + manage  |
| `GET /staff` (neutral `{id, displayName, archived}` options)                      | read           |

Period responses include `access: {canManage, canPublish}` as UI hints only.

## Permissions and app enablement

| Key                     | Meaning                                                 | Default grants                      |
| ----------------------- | ------------------------------------------------------- | ----------------------------------- |
| `shifts.roster.read`    | Full rosters, history, templates, neutral staff options | Owner/Admin only (marked sensitive) |
| `shifts.roster.manage`  | Periods, shifts, templates, template application        | Owner/Admin only                    |
| `shifts.roster.publish` | Publish versions                                        | Owner/Admin only                    |
| `shifts.self.read`      | Own published schedule (endpoint arrives in SHIFT-03)   | Staff and read-only roles           |

Full rosters show every person's planned shifts, so `shifts.roster.read` is
marked sensitive in the identity catalog and is not granted automatically to
Staff/Read-only roles. The manifest depends on `people`; Platform refuses to
disable People while Shifts is enabled, and Shifts also checks both apps at
request time. Menu visibility is not authorization.

## Audit and events

Audit actions (metadata carries workspace, versions and record ids only):
`shifts.period.created`, `shifts.period.renamed`, `shifts.period.archived`,
`shifts.shift.changed` (`change: added|updated|removed`, shift id, date, staff
reference), `shifts.template.created|updated|archived|applied`,
`shifts.roster.published`.

Before the downstream publication handler is enabled, the poller marks publication events
terminally failed. Enabling the handler later will only process new events. Use the immutable
publication history as the source for any explicitly planned backfill of earlier versions.

Disablement denies commands that authorize after the change. A publication that already passed
its entitlement check can still finish. For a strict cutoff, stop new planning writes and wait
for in-flight publications to finish before disabling the app.

Outbox: `shifts.roster.published` with `{ workspaceId, periodId, version }`
(`ShiftsRosterPublishedEventSchema`). SHIFT-01 registers **no handler**; until
SHIFT-03 adds one, the API outbox poller marks these events as failed with an
unknown-event-type error, like other handler-less events (for example
`people.availability.changed`).

## Web

`/shifts/rosters` (list) and `/shifts/rosters/:periodId` (detail) in
`packages/web-features/src/modules/shifts`, routed from
`apps/web/src/app/router/app-shell-shifts-routes.tsx` on the platform surface; menu
"Rosters" in the Team section (`nav.shiftRosters`). Detail groups draft shifts by
civil day, offers an add/edit dialog, removal and archive confirmation, template
application, publish and publication history. Copy is in
`locales/shifts-copy.json` (EN/DE/VI reviewed by the author; other catalog
locales are first drafts for native review).

## Extension points for later tickets

- Contracts: `packages/contracts/src/shifts/*.schema.ts` (`common`, `roster`,
  `publication`, `template`, `staff`). Extend `RosterPeriodSchema` for coverage
  requirements and `ShiftsRosterPublishedEventSchema` (passthrough) for change
  summaries.
- Domain: `domain/shift-interval.ts` (`zonedInstant`, `deriveShiftInterval`,
  `intervalsOverlap`, civil-day helpers), `domain/roster-period.ts`,
  `domain/shift-template.ts`, `ShiftsRuleViolation`.
- Application: `ShiftsAccessService` / `RosterPermissionSets`,
  `ShiftsCommandRunner` (idempotency, locking, replay, rule mapping),
  `ShiftsStaffService.assertAssignable`, `SHIFTS_REPOSITORY` port and
  `SHIFTS_STAFF_DIRECTORY` port; all exported from `shifts/public`.

## SHIFT-02: coverage requirements, assignment and conflicts

[SHIFT-02 / #336](https://github.com/Corely-AI/corely/issues/336) adds deterministic
coverage gaps and conflict-checked assignment. Nothing is assigned automatically and
no AI is involved: **AI explanation of gaps or conflicts is not implemented.**

### Stored on the roster period

`RosterPeriod` gains `coverageRequirements` and `eligibility` (both default to `[]`,
so periods written by SHIFT-01 still parse). No new `ext.kv` scope or table.

- A coverage requirement is `{id, date, startTime, endTime, label, required}` with
  server-derived `startsAt`/`endsAt` (same civil-time rules as shifts, overnight
  allowed). Limits in `SHIFTS_COVERAGE_LIMITS`: ≤ 200 requirements per period,
  `required` 1–50.
- Eligibility is an optional per-label allow list `{label, staffIds}` (≤ 200 labels,
  ≤ 200 staff per label, labels unique case-insensitively). A label without an entry
  can be staffed by any active person.
- Editing requirements or eligibility advances `version` but does not set
  `hasUnpublishedChanges`; they are not part of a publication.

### Conflict rules

`evaluateShiftConflicts` (`domain/shift-conflicts.ts`) is a pure function over a
shift, the other shifts of the same person, eligibility and People availability
facts. Every conflict carries `{code, severity, message, source, startsAt, endsAt}`;
`source` is `{type, id, periodId}` with type `shifts.shift`, `shifts.eligibility`,
`people.absence`, `people.working-pattern` or `people.staff`.

| Code                      | Severity | Rule                                                                           |
| ------------------------- | -------- | ------------------------------------------------------------------------------ |
| `ARCHIVED_STAFF`          | Blocking | Staff archived, unknown or outside the workspace                               |
| `NOT_ELIGIBLE`            | Blocking | The label has an eligibility entry that does not list the person               |
| `OVERLAP`                 | Blocking | Overlaps another shift of the person in this or another non-archived roster    |
| `APPROVED_ABSENCE`        | Blocking | Overlaps an approved People absence; only the People `sourceId` is cited       |
| `PATTERN_NOT_EFFECTIVE`   | Warning  | A working pattern is configured but no plan is in effect for part of the shift |
| `OUTSIDE_WORKING_PATTERN` | Warning  | Part of the shift lies outside the effective pattern's working windows         |

Intervals are UTC instants derived from the period timezone, so overnight shifts and
DST nights (a 22:00–06:00 shift is 7 h on 28 March 2026 and 9 h on 24 October 2026
in `Europe/Berlin`) are compared by real elapsed time. Shifts touching end-to-start
do not overlap. People without any configured pattern get no pattern warnings.

Blocking conflicts cannot be overridden. Warnings require
`acknowledgeWarnings: true`; the acknowledged codes are written to the audit record.
The same check runs on the SHIFT-01 add/update shift commands whenever the staff,
time or label of a staffed shift changes (top-level `acknowledgeWarnings` in the body).

### Coverage

`evaluateRosterCoverage` matches a shift to a requirement when the labels match
(case-insensitive) and the shift spans the whole requirement interval. Per
requirement it reports `assigned`, `blocked` (assigned with a blocking conflict,
not counted), `open` (unstaffed matching shifts), `gap`, `surplus` and
`COVERED | UNDERSTAFFED`, plus all conflicts of assigned shifts and totals.
`method` is always `"deterministic-rules"`.

### People lookup and privacy

People exposes `StaffShiftAvailabilityLookup.forStaff(scope, staffId, ranges)` in
`people/public`. It returns `patternConfigured`, merged `workingWindows`,
`effectiveWindows` and `unavailableBlocks: {startAt, endAt, sourceId}[]` built from
approved absence revisions only. It never returns absence reason, kind, notes or
pending/declined requests; Shifts responses therefore cannot expose them. Ranges
are limited to 600 per call and 62 days each; Shifts splits longer spans into
31-day chunks.

Performance limit: working windows are resolved minute by minute (about 3.6 µs per
minute), so evaluating a period with 500 fully staffed 8-hour shifts costs roughly
one second. Acceptable for the period limits; revisit before raising them.

### Commands and endpoints

All commands use `ShiftsCommandRunner` (Idempotency-Key, Shifts lock then People
lock, re-authorization inside the transaction, audit in the same transaction).

| Method and path                                                                            | Permission    |
| ------------------------------------------------------------------------------------------ | ------------- |
| `GET /periods/:periodId/coverage`                                                          | read          |
| `GET /periods/:periodId/shifts/:shiftId/candidates`                                        | read + manage |
| `PATCH /periods/:periodId/coverage-requirements` `{version, requirements}`                 | read + manage |
| `PATCH /periods/:periodId/eligibility` `{version, eligibility}`                            | read + manage |
| `POST /periods/:periodId/shifts/:shiftId/assign` `{version, staffId, acknowledgeWarnings}` | read + manage |
| `POST /periods/:periodId/shifts/:shiftId/unassign` `{version}`                             | read + manage |

Candidates list active staff (plus the current assignee) with their conflicts,
ordered assignable, warnings only, blocked, then by name.

| Status | Code                             | Meaning                                                                   |
| ------ | -------------------------------- | ------------------------------------------------------------------------- |
| 400    | `Shifts:COVERAGE_INVALID`        | Requirement outside the period, duplicate id, invalid interval            |
| 400    | `Shifts:STAFF_UNKNOWN`           | Unknown or other-workspace staff in an assignment or eligibility list     |
| 409    | `Shifts:STALE_VERSION`           | Expected version is stale; the client reloads and re-checks               |
| 409    | `Shifts:ASSIGNMENT_BLOCKED`      | Blocking conflicts; `data.conflicts` lists them                           |
| 409    | `Shifts:WARNINGS_UNACKNOWLEDGED` | Warnings without `acknowledgeWarnings: true`; `data.conflicts` lists them |

Audit actions: `shifts.shift.assigned`, `shifts.shift.unassigned` (shift id, staff
id, previous staff id, acknowledged warning codes),
`shifts.coverage.requirements-updated`, `shifts.coverage.eligibility-updated`.
No outbox event is added.

### Web

The roster detail page shows a coverage panel (totals, per-requirement status,
conflicts to resolve, open shifts with Assign), a requirements editor, an
eligibility editor and an assign dialog that disables blocked candidates, asks for
warning acknowledgement and offers "Reload and re-check" on a stale version. Copy is
in `locales/coverage-copy.json` (EN/DE/VI by the author; other locales are drafts
for native review).

### Extension points for SHIFT-04

- `evaluateShiftConflicts`, `assignmentDecision`, `hasBlockingConflict`,
  `isEligible` and `BLOCKING_SHIFT_CONFLICTS` from `shifts/public` decide whether a
  claim or swap is allowed.
- `ShiftConflictService` gathers the inputs (`otherPeriodShifts`, `staffFacts`) and
  `assertAssignment(scope, period, shift, staffId, acknowledgeWarnings, tx)` raises
  the 409 errors above inside a command transaction.
- `assignShift` / `unassignShift` (`domain/shift-assignment.ts`) apply the change
  to a period.

## SHIFT-03: publication changes, notifications, self-schedule and booking policy

[SHIFT-03 / #337](https://github.com/Corely-AI/corely/issues/337) builds on the
roster model above. It adds no table, schema or migration. Where it supersedes a
SHIFT-01 note above, this section wins: the `settings` scope is now written,
`shifts.self.read` has an endpoint, and `shifts.roster.published` has a handler.

### Change summary on publish

Publishing compares the new snapshot with the previous publication of the same
period (`domain/publication-diff.ts`). Shifts are matched by id. A shift is
**changed** when its date, times, instants, label or note differ. A reassignment
counts as **removed** for the old staff member and **added** for the new one.
The result is stored on the immutable publication as `changeSummary`
(`{previousVersion, staff[{staffId, added, removed, changed}], openShifts, totals}`,
shift ids only). Publications written before SHIFT-03 have no `changeSummary`.
The audit entry adds `previousVersion`, `affectedStaffCount` and the totals.

The outbox payload keeps `{workspaceId, periodId, version}` and adds
`affectedStaffIds`. `GET /periods/:id/publish-preview` returns the same summary
for the current draft against the latest publication without writing anything.

The publish confirmation also reads SHIFT-02 coverage (`GET /periods/:id/coverage`)
when the user may see it and shows gaps and shifts with blocking conflicts as a
warning. The warning does not block publishing, and the server does not enforce
coverage on publish.

### Notifications (`shifts.roster.published` handler)

`ShiftsRosterPublishedHandler` (background outbox runtime) calls
`ShiftsPublicationNotifier.deliver`. Under the Shifts workspace lock it:

1. Skips the event without recording a delivery while Shifts or People is disabled.
   The skipped event is not sent again on re-enablement; the next publication of
   the period includes the withheld changes.
2. Skips the event when the period is missing or archived, when the event
   version is older than the period's latest publication (late or replayed
   events), or when that version was already delivered.
3. Diffs the latest publication against the **last delivered** version
   (`deliveries` ledger, below), not against `version - 1`. If two versions are
   published before the handler runs, staff get one notification that covers
   both changes.
4. Notifies each affected staff member whose People profile is not archived, has
   a linked account, still has `shifts.self.read` and has not opted out. It uses
   the Notifications `PublishNotificationUseCase` in the same transaction.
5. Records the delivered version.

The Notifications dedupe key
`shifts.roster.published:<periodId>:<version>:<staffId>` enforces "at most once"
for each (period, version, staff member), including across retries. The text is
English. `data` carries `{periodId, version, added, changed, removed}` so a client
can localize it, and the link is `/shifts/me`. The Notifications platform has no
per-type preference store, so Shifts keeps its own per-user choice
(`publicationNotifications`, default on).

### Booking policy

`bookingConstraint` is a workspace setting (`GET`/`PATCH /shifts/settings`,
`shifts.roster.read` + `shifts.roster.publish`, optimistic `version`,
`Idempotency-Key`, audit `shifts.settings.updated` with previous and new values).

| Value              | Effect on staff-linked Booking resources                                                                                                     |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `NONE` (default)   | Unchanged: People availability only. Shifts is not consulted for the result.                                                                 |
| `PUBLISHED_SHIFTS` | Reservable only inside the staff member's shifts in the **latest publication** of non-archived periods, intersected with People availability |

Policy decisions:

- Draft changes never affect Booking. Only the latest publication of each period
  counts, and archived periods count as no shifts.
- Under `PUBLISHED_SHIFTS`, a date with no published shift for that staff member
  is not reservable, including dates no published period covers.
- The policy applies only while Shifts (and People) are enabled for the tenant.
  Tenants without Shifts never depend on its settings. With Shifts enabled, a
  failed settings read fails the availability read or booking write rather than
  offering slots under an unknown policy, including for `NONE` workspaces.
  Resources no staff profile links to keep existing Booking behavior. A resource
  linked to an archived profile or to more than one profile gets no reservable
  time under this policy.
- Existing bookings are never cancelled or moved. Bookings that fall outside the
  published shifts appear as **booking exceptions** for managers to review.
- Booking re-reads the windows inside its own write transaction, so a booking that
  races a publish is checked against whatever was committed. A booking committed
  just before a publish can end up outside the new shifts; it then shows up as an
  exception.

Integration: Booking owns `BOOKING_STAFF_SCHEDULE` (a port) and composes it with
People windows in `BookingStaffWindows` (OpenBuk slot calculation) and
`BookingStaffConstraintAdapter` (booking, hold and move writes). Shifts provides
the implementation, `ShiftsPublishedSchedule.bookingWindows`, which returns
`null` when the policy is `NONE` or Shifts is disabled. Booking then behaves
exactly as before. Confirming an active hold rechecks the published windows. If a
later publication no longer covers the hold, Booking refuses with
`Booking:StaffUnavailable` before it consumes the hold. The hold stays `ACTIVE`
with its original expiry and keeps reserving the slot. If coverage returns
before the hold expires, the same hold can be confirmed. Otherwise it expires
normally. Shifts reads Booking only through Booking's public
`StaffBookingAdapter` facts. Neither module reads the other's tables.
`BookingModule` imports `ShiftsModule`, and Shifts imports neither Booking nor
Notifications modules, so no Nest import cycle exists.

`GET /periods/:id/booking-exceptions` (`shifts.roster.read`) evaluates live and
upcoming bookings and holds of staff-linked resources from now to the end of the
period against the latest publication. It returns
`{periodId, publishedVersion, bookingConstraint, evaluatedAt, items, truncated}`
(at most 200 items: staff, booking or hold id, kind, interval; no customer data).
`publishedVersion` always names the publication that was evaluated, even when
another one commits during the read. Exceptions are listed under either policy. The response names the policy so the
UI can say that `NONE` does not enforce them.

### Staff self-schedule

`GET /shifts/me?from&to` (`shifts.self.read`) resolves the caller's staff profile
through People `StaffOperationsLookup.forAccount`. It returns only the caller's own
shifts from the latest publication of each non-archived period overlapping the
range. The default range is 28 days from today (UTC), and the maximum is 62 days.
Each shift is marked `ADDED` or `CHANGED` against the previous publication, and
removed shifts are listed separately. Unlinked accounts get `linked: false`.
`GET`/`PATCH /shifts/me/preferences` read and update the caller's notification
choice. No other person's shifts, names or open shifts are exposed.

### Additional storage (`ext.kv`, moduleId `shifts`)

| Scope                        | Key         | Value                                                  |
| ---------------------------- | ----------- | ------------------------------------------------------ |
| `workspace:<id>:settings`    | `workspace` | `ShiftsSettings` (`version`, `bookingConstraint`, ...) |
| `workspace:<id>:preferences` | user id     | `MyShiftsPreferences`                                  |
| `workspace:<id>:deliveries`  | period id   | `{ version }` last notified publication                |

### Web

- Roster detail: **Publish version** opens a confirmation that shows the change
  summary per staff member and for open shifts. If the preview fails, the user
  can still publish. A Booking panel shows the policy (editable with publish
  permission, read-only otherwise) and the booking exceptions.
- `/shifts/me`: mobile-first own schedule ("My shifts", `nav.myShifts`, requires
  `shifts.self.read`), grouped by day with New/Changed markers, removed shifts,
  version and freshness, paging by 14 days and the notification choice.
- Copy: `locales/shifts-publication-copy.json`.

### Reuse for later tickets

`shifts/public` exports `RosterPublicationsUseCase.publishInTransaction` (publish
inside an existing transaction, for example after an approved swap),
`ShiftsPublicationNotifier`, `publicationNotificationKey`,
`ShiftsPublishedSchedule`, `currentShiftsSettings` and the diff helpers.

## SHIFT-04: open-shift claims and manager-reviewed swaps

[SHIFT-04 / #338](https://github.com/Corely-AI/corely/issues/338) lets staff ask
for roster changes through Requests. Requests owns the request record, routing,
review history and audit of the request. Shifts owns every roster rule and the
roster write. Neither reads the other's storage. It adds no table, schema or
migration.

### Request kinds and drafts

`SHIFT_CLAIM` and `SHIFT_SWAP` are Requests kinds
(`packages/contracts/src/shifts/shift-requests.schema.ts`). Drafts carry only
references, never a reason or personnel detail:

| Kind          | Draft fields                                                                                          |
| ------------- | ----------------------------------------------------------------------------------------------------- |
| `SHIFT_CLAIM` | `periodId`, `shiftId`, `publicationVersion`                                                           |
| `SHIFT_SWAP`  | the same, plus `counterpartStaffId` and optional `counterpartShiftId` (an exchange; null = hand over) |

`publicationVersion` is the published roster the requester saw.

- **Claim:** the shift must be open in that publication.
- **Swap:** the shift must be the requester's own. With `counterpartShiftId`, the
  counterpart's shift must be theirs; the requester takes it in return.
- **Both:** every new assignee must be eligible for the position, and shifts that
  already started cannot be requested.

### Proposing (staff)

| Endpoint                                       | Permission         | Returns                                                                                                                                                |
| ---------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /shifts/me/open-shifts?from&to`           | `shifts.self.read` | Open shifts of latest publications that the caller is eligible for, not started and free of blocking conflicts for the caller; soft ones as `warnings` |
| `GET /shifts/me/swap-options?periodId&shiftId` | `shifts.self.read` | Active, eligible colleagues for one of the caller's upcoming published shifts, with their shifts in the same period that the caller is eligible for    |

The range rules match `GET /shifts/me`: 28 days by default, at most 62.
Swap options show colleagues' published shifts in the same period. They never
show absences or working patterns. Those are checked when the manager approves.
A shift that is not the caller's upcoming published shift returns 404.

Staff create and submit the request through the existing
`/operational-requests` endpoints. On create, save and submit, Requests calls
`ShiftChangeRequestsService.validateProposal`. It requires `shifts.self.read` and
rejects with 409 `Shifts:SHIFT_UNAVAILABLE`, `Shifts:ROSTER_CHANGED` or
`Shifts:ASSIGNMENT_BLOCKED`. Routing uses the Requests approval policy per kind.
Without a configured reviewer, submit fails with `REQUEST_REVIEWER_UNAVAILABLE`.
A resubmission after **Return** is checked again. If the roster was republished
meanwhile, the requester starts a new request.

### Approval applies the change

Approving a shift request applies it in the **same transaction** as the decision.
`RequestReviewFlow` calls the Shifts public port `REQUEST_SHIFT_CHANGES`
(`ShiftChangeRequestsService.applyApproved`). The reviewer needs
`shifts.roster.read`, `shifts.roster.manage` and `shifts.roster.publish`.

Lock order: Requests workspace lock, then the Shifts workspace lock, then any
People lock taken by the conflict lookups. The applier:

1. Takes the Shifts lock and checks the replay key
   `["shift-request", requestId, requestVersion]`. A replay returns the earlier
   result without publishing again.
2. Refuses the change when the period is archived (`SHIFT_UNAVAILABLE`), when the
   latest publication is not the requested one (`ROSTER_CHANGED`), or when the
   working draft has unpublished edits (`UNPUBLISHED_DRAFT_CHANGES`). Publishing
   would otherwise release changes nobody reviewed.
3. Rechecks the proposal against the working draft: open or assigned state,
   eligibility, not started.
4. Applies the assignments and runs the SHIFT-02 rules on the changed roster
   (`ShiftConflictService.assertAssignment`). Blocking conflicts refuse the change
   (`ASSIGNMENT_BLOCKED`). The approval acknowledges soft warnings, and the audit
   records them.
5. Publishes through `RosterPublicationsUseCase.publishInTransaction`. The change
   summary, `shifts.roster.published` event and staff notifications follow
   SHIFT-03, so each affected person is notified once per version.
6. Writes audit `shifts.request.applied`
   (`{requestId, requestVersion, kind, shiftIds, publishedVersion, acceptedWarnings}`).

Competing approvals serialize on the Shifts lock. For two claims of one open
shift, exactly one finds it open. The other is refused.

A refusal rolls the decision back. Requests then records the approval with
`application: {status: "FAILED", failure: "REJECTED_BY_SHIFTS", shiftsReason}` in
a second transaction, so the review history is kept. 403 maps to
`NOT_PERMITTED`. Other failures are `TEMPORARILY_UNAVAILABLE`. The reviewer can
retry (`POST /operational-requests/:id/apply` without a time zone). A retry
succeeds only if the refusal no longer applies. For example, a claim whose
shift was taken stays refused.

The request detail includes `shiftChange`, which Shifts describes. It holds the
roster name and time zone, the requested and current publication versions, the
affected shifts, and the requester and counterpart display names. It is
`{state: "unavailable"}` when Shifts is disabled or the period is gone.

### Decisions and limits

- **No in-app counterpart consent.** The issue does not require it. The manager's
  review is the control, and the counterpart learns about the change through the
  publication notification. Add consent if pilots ask for it.
- **Stale requests are not rebased.** A republished roster refuses older requests
  instead of applying them to a roster the requester did not see.
- **No private data.** Drafts, audits and refusals carry no reason, absence detail
  or employment decision. Reviewer notes stay in the Requests history only.

### Web

- `/shifts/me` gains **Open shifts you can take** and **Request swap** (colleague
  plus optional return shift). Both create and submit a request with an
  `Idempotency-Key` that stays the same for each proposal. A draft that was
  created but not submitted links to the request.
  Copy: `locales/shift-requests-copy.json` (10 locales, machine-drafted).
- Requests detail: a read-only shift summary and a republished-roster notice.
  Approval explains that the change is published immediately. A refusal shows the
  Shifts reason, and the retry needs no time zone. The Requests template picker
  does not offer shift kinds.
- Publish confirmation (SHIFT-03) now also shows SHIFT-02 coverage gaps and
  shifts with blocking conflicts as a non-blocking warning.

## End-to-end check

`apps/e2e/tests/shifts` runs a manager and two staff accounts against the built
Backoffice, a running API and a disposable PostgreSQL database. It covers
publishing, competing claims, a swap, the staff schedule on a phone viewport and
denied roster access. Build `apps/web` with `VITE_API_BASE_URL=/api`, start the API
with `TEST_HARNESS_SECRET`, set `API_URL` and `DATABASE_URL`, then run
`pnpm --filter @corely/e2e exec playwright test --config playwright.shifts.config.ts`.
