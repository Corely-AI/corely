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
| Working patterns, absences          | People                                                                             | Not read in SHIFT-01; coverage/conflicts are SHIFT-02 and must use neutral windows only                |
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
  (`HH:mm`). `endTime <= startTime` ends on the next civil day; equal times are
  rejected. A shift must start on a day inside the period; an overnight shift on
  the last day may end after it.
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

Publishing does **not** warn about coverage gaps yet. Coverage is SHIFT-02, and
the two are wired together when both branches are integrated.

### Notifications (`shifts.roster.published` handler)

`ShiftsRosterPublishedHandler` (background outbox runtime) calls
`ShiftsPublicationNotifier.deliver`. Under the Shifts workspace lock it:

1. Skips the event when the period is missing or archived, when the event
   version is older than the period's latest publication (late or replayed
   events), or when that version was already delivered.
2. Diffs the latest publication against the **last delivered** version
   (`deliveries` ledger, below), not against `version - 1`. If two versions are
   published before the handler runs, staff get one notification that covers
   both changes.
3. Notifies each affected staff member whose People profile is not archived, has
   a linked account, still has `shifts.self.read` and has not opted out. It uses
   the Notifications `PublishNotificationUseCase` in the same transaction.
4. Records the delivered version.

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
exactly as before. Shifts reads Booking only through Booking's public
`StaffBookingAdapter` facts. Neither module reads the other's tables.
`BookingModule` imports `ShiftsModule`, and Shifts imports neither Booking nor
Notifications modules, so no Nest import cycle exists.

`GET /periods/:id/booking-exceptions` (`shifts.roster.read`) evaluates live and
upcoming bookings and holds of staff-linked resources from now to the end of the
period against the latest publication. It returns
`{periodId, publishedVersion, bookingConstraint, evaluatedAt, items, truncated}`
(at most 200 items: staff, booking or hold id, kind, interval; no customer data).
Exceptions are listed under either policy. The response names the policy so the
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
