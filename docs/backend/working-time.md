# Working time (Corely Time)

Corely Time imports working time from Clockify, lets employees request transparent, reviewed
corrections, and lets reviewers approve monthly periods and export approved time for an external
payroll process. The decision and record-authority rules come from
[TIME-01](../tasks/339-time-recording-decision.md); this page describes the implementation
delivered by [TIME-02](../tasks/340-time-import-corrections.md) (import and corrections) and
[TIME-03](../tasks/341-time-period-export.md) (period review and export). Time calculates no
wages, overtime or payroll values and makes no statutory-compliance claim.

## Ownership and boundaries

| Concern                           | Owner                                                                                                                       |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Records, corrections, links, sync | `services/api/src/modules/time` (new module, app id `time`)                                                                 |
| Clockify credentials              | Integrations: `IntegrationConnection` kind `CLOCKIFY`, encrypted secret, via `integrations/public`                          |
| Staff identity and account link   | People: `StaffOperationsLookup` (`people/public`)                                                                           |
| Permissions, entitlement, audit   | Identity permission catalog, platform entitlements, `AuditPort`, `OutboxPort`                                               |
| Wire schemas                      | `packages/contracts/src/time`                                                                                               |
| Screens                           | `apps/web/src/modules/working-time` (`/time/me`, `/time/review`, `/time/review/:staffId`, `/time/sources`, `/time/exports`) |

The module does not read other modules' tables. Time data uses extension storage only; the one
schema change is the additive `CLOCKIFY` value on `platform.IntegrationKind`
(`20261205210736_integration_kind_clockify`).

Clockify connections are written only through Time sources (with `time.sources.manage` and Time's
audit). The generic Integrations create/update endpoints reject kind `clockify` with a validation
error, and `integrations/public` exports only the narrow `WorkspaceIntegrationConnections`
service, not the secrets service.

## Storage (`ext.kv`)

Module id `time`, scope `workspace:<workspaceId>:<bucket>`, tenant-scoped rows. Values are
validated with the contract schemas on read and write.

| Bucket                 | Key                          | Value                                                                                                      |
| ---------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `records`              | `clockify:<providerEntryId>` | `TimeRecord`: provider ids, staff id, first/last seen, `removedAtSource`, append-only `revisions` (≤ 200)  |
| `corrections`          | correction id (UUID)         | `TimeCorrection`: kind, proposed/original interval, `basedOnRevision`, reason, status, decision, `version` |
| `links`                | staff id                     | `TimeStaffLink`: Clockify user id and name, linked by/at                                                   |
| `source`               | `clockify`                   | Freshness: last attempt/success, last error, partial flag, window, last result, sync lease                 |
| `commands`             | SHA-256 of `time`/user/key   | Idempotency replay: request fingerprint and result                                                         |
| `periods:<month>`      | staff id                     | `TimePeriod`: status, version, latest approval version, history (first event plus the latest 499)          |
| `snapshots`            | `<staffId>:<month>:v<n>`     | `TimePeriodSnapshot`: immutable approved content, SHA-256 hash, acknowledged warnings, approver            |
| `exports:<month>`      | batch id (UUID)              | `TimeExportBatch` header: periods, totals, per-month `sequence`, number of line chunks (lines empty)       |
| `export-lines:<month>` | `<batchId>:<nnnn>`           | Immutable batch lines in chunks of at most 256 KiB each                                                    |
| `export-index`         | batch id                     | `{ month }`, to find a batch by id                                                                         |
| `export-snapshots`     | snapshot id                  | `{ batchId, month }`; insert-only, so a snapshot can be in only one batch                                  |

New approvals index each counted record in a `snapshot-record:<sha256>` bucket, keyed by snapshot ID.
Export planning reads the matching staff periods and checks their latest effective export balances.
For older snapshots without lookup rows, PostgreSQL returns matching period identities from the stored
snapshot content, including chunked snapshots.

Every write runs in one transaction holding `pg_advisory_xact_lock` for
`["time", tenantId, workspaceId]`, so commands and sync apply serially per workspace.

Record values also carry `indexStartAt` (start of the latest source revision, stripped on read).
Reads are bounded by a JSON-path range on it instead of loading the whole history: month views
and the overview read records starting in the month ±2 days plus records targeted by
non-rejected corrections whose original or proposed start falls in that range; sync reads the
provider user's records in the window plus stored records for the fetched ids (entries moved
into the window). Period and export buckets are scoped per month, so period lists, the export
overview and export history read one month only; the batch covering a snapshot is a key lookup in
`export-snapshots`. The adapter uses Prisma `extKv` directly because the `@corely/data`
`ExtKvPort` `list`/`delete` take neither a transaction context nor JSON-path filters, and every
Time write must share the locked transaction.

## API

All routes require authentication and `X-Workspace-Id`, return `Cache-Control: private, no-store`
and delegate to application use cases. Writes require `X-Idempotency-Key`; a replay with the same
key and body returns the stored result, a different body returns `409`. Replaying a review-period
command returns the current period view with no additional state transition.

| Route                                        | Permission                                  | Purpose                                                                  |
| -------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------ |
| `GET /time/me?month=YYYY-MM`                 | `time.self.read`                            | Own month: days, flags, original vs effective, corrections               |
| `POST /time/me/corrections`                  | `time.self.correct`                         | Request `adjust`, `add` or `void` with a required reason                 |
| `GET /time/staff?month=`                     | `time.records.read`                         | Monthly staff overview and pending counts                                |
| `GET /time/staff/:staffId?month=`            | `time.records.read`                         | One staff member's month                                                 |
| `GET /time/corrections`                      | `time.corrections.review`                   | Pending inbox, excluding the caller's own requests                       |
| `POST /time/corrections/:id/decision`        | `time.corrections.review`                   | Approve or reject with optional note and expected version                |
| `GET /time/sources`                          | `time.sources.manage`                       | Connection (secret-free), freshness, last sync, links                    |
| `PUT /time/sources/clockify`                 | `time.sources.manage`                       | Save connection; API key write-only                                      |
| `POST /time/sources/clockify/test`           | `time.sources.manage`                       | Read users once; invalid key marks the connection invalid                |
| `GET /time/sources/clockify/users`           | `time.sources.manage`                       | Clockify users for explicit linking                                      |
| `PUT /time/sources/links/:staffId`           | `time.sources.manage`                       | Link or unlink one staff member (no automatic matching)                  |
| `POST /time/sources/clockify/sync`           | `time.sources.manage`                       | Sync now (default: previous and current month)                           |
| `GET /time/me/period?month=`                 | `time.self.read`                            | Own period state, blockers and return note                               |
| `GET /time/periods?month=`                   | `time.records.read`                         | Stored period states of a month (overview badges)                        |
| `GET /time/periods/:staffId/:month`          | `time.records.read`                         | Period view; `canReview` needs `time.periods.review`                     |
| `POST /time/periods/:staffId/:month/approve` | `time.records.read` + `time.periods.review` | Approve with expected `version`, `contentHash` and acknowledged warnings |
| `POST /time/periods/:staffId/:month/return`  | `time.records.read` + `time.periods.review` | Return with expected `version` and a required note                       |
| `GET /time/exports?month=`                   | `time.export`                               | Ready snapshots, staff not ready and the batch history                   |
| `POST /time/exports`                         | `time.export`                               | Create a batch from reviewed snapshot ids (at most 50)                   |
| `GET /time/exports/:batchId/csv`             | `time.export`                               | CSV schema v1 rendered from the stored batch (audited)                   |

Without `month`, month routes answer for the current month in the workspace time zone and return
it as `month`; the web screens send no month until the user navigates and display the returned
month, so a browser in another time zone does not pick a different month.

A replay of `PUT /time/sources/clockify` with the same key but a different API key returns `409`:
the fingerprint holds a SHA-256 digest of the user id and API key, never the key.

`PUT /time/sources/links/:staffId` returns `409` when it would change or remove a link while that
staff member has pending or approved corrections on records of the linked Clockify user (the
next sync would otherwise re-attribute those records and silently drop the corrections). Reject
the pending requests first; re-saving the same Clockify user is allowed.

Every request also requires the `time` and `people` apps to be enabled for the tenant. The
manifest (`time.manifest.ts`) declares menus `nav.timeSelf`, `nav.timeReview`, `nav.timeSources`
and `nav.timeExports` in the team section and the entitlement `app.time.enabled`, default **off**.
Menus and route guards are not authorization; the backend checks every request.

## Permissions and privacy

`time.self.read` and `time.self.correct` are staff self-service grants (Staff receives them by
default). `time.records.read`, `time.corrections.review`, `time.sources.manage`,
`time.periods.review` and `time.export` are danger grants and are never given to Staff or
Read-only automatically. Reviewers cannot decide their own requests or approve or return their own
period. Correction reasons, decision notes and period return notes are returned only to the
employee concerned and to reviewers; they never appear in overview counts, audit metadata, outbox
payloads or exports.

## Sync

1. A short transaction checks permissions and takes a 10-minute workspace lease; a second sync
   while the lease is live returns `409`.
2. Provider reads run outside the database transaction: users are not re-listed; each linked staff
   member's entries are read for the window with `page`/`page-size`. Paging stops on
   `Last-Page: true` or an empty page (a short page alone is not the end, because Clockify may
   cap the page size). Window bounds are sent as `YYYY-MM-DDTHH:mm:ssZ` without milliseconds.
   Reaching the page cap ends the read as incomplete instead of failing it.
3. A second transaction re-checks the lease and applies `importUserEntries` per staff member:
   changed entries append a revision, entries missing from a completely read window are marked
   `removedAtSource` (and restored if they reappear). Only changed, restored or re-attributed
   records are written, so `lastSeenAt` is the time a record was last written by a sync, not the
   last time it was read; freshness of the window comes from the source state
   (`lastSuccessfulSyncAt`).
4. Source state, audit `time.sync.finished` and, only when something changed, outbox
   `time.records.synced` are written in the same transaction.

`401/403` mark the connection invalid and discard that read. `429`, timeouts and malformed pages
stop the run as `partial`; staff already read are applied, the rest are reported as skipped.
Unknown entry types, unmappable entries and ids longer than 150 characters (so
`clockify:<id>` fits the 160-character record id) are counted as unsupported and never imported.
Entries returned as unsupported still count as seen: their stored records are not marked
removed. An incomplete read (page cap, or an unsupported entry without a usable id) marks
nothing removed and makes the sync `partial`. Re-running the same window is idempotent
(`unchanged` only, nothing rewritten).

**Not implemented:** a scheduled runner. Clockify's free plan allows few API requests per hour and
a cross-tenant job would need its own connection enumeration and backoff policy; sync is manual
("Sync now") until a follow-up ticket decides that policy.

## Corrections and derived values

- Request: `adjust` and `void` target a record; `add` creates a manual interval. Intervals must
  end after they start and last at most 24 hours. One pending correction per record.
- Decide: reviewer approves or rejects with the expected `version`; the target is revalidated.
  Audit `time.correction.requested|approved|rejected`; outbox `time.correction.decided`.
- History is append-only: source revisions and corrections are never overwritten.
- Effective value = latest source revision with approved corrections applied in decision order.
  If Clockify changes the entry after an approved correction, the correction stays applied and
  the record is flagged `reviewRequired` until a newer correction based on the latest revision is
  approved. A `reviewRequired` record blocks period approval (see below).

Flags are computed deterministically from effective values in the workspace time zone:
`running`, `invalid`, `overlapping`, `breakOutsideWork`, `crossesMidnight`, `removedAtSource`,
`reviewRequired`, `voided`. A record belongs to the local date of its start. Overlapping
intervals are flagged but both still count; overlaps are found per staff member with a sweep
over start-sorted intervals.

`breakOutsideWork` flags a break unless it falls entirely within one effective REGULAR interval
for the same staff member. A break in a gap between intervals is flagged regardless of whether the
shift crosses midnight.
Workspaces have no own time zone yet, so the tenant time zone is used (fallback UTC).

## Review periods

A period is one staff member's calendar month in the workspace time zone. A period without a
stored row is `open` with version 0. Evaluation reuses the month views: the same bounded reads
(the month ±2 days plus records that corrections move into it), effective records and flags, and
only records whose work date lies in the month count. Long source intervals that intersect the
window also inform overlap checks. The snapshot stores the full canonical
content (per record: source revision and hash, applied correction ids, effective interval, counted
seconds, exclusion reason; per day: totals and record ids). The `contentHash` (SHA-256) covers only
what an export depends on: month, time zone, per record its id, work date, type, effective
interval, counted seconds and exclusion, and per day the worked and break totals. Provider
provenance (revision numbers and hashes, for example a changed Clockify description) and applied
correction ids therefore never reopen a period on their own.

| From                                       | Command or event                                         | To                     |
| ------------------------------------------ | -------------------------------------------------------- | ---------------------- |
| `open`, `returned`, `changedAfterApproval` | approve                                                  | `approved`             |
| `open`, `changedAfterApproval`             | return (note required)                                   | `returned`             |
| `approved`                                 | approved correction or provider sync changes the content | `changedAfterApproval` |

- **Blockers** prevent approval: a pending correction in the month, a running timer, an invalid
  interval, a `reviewRequired` record. Records that no longer count (voided by a correction or
  removed at the source) never produce blockers or warnings, whatever their flags, so they cannot
  make a month permanently unapprovable.
- **Warnings** (`overlapping`, `breakOutsideWork`) must each be acknowledged explicitly; the
  acknowledged warnings are stored in the snapshot.
- Approve and return carry the expected period `version`; approve also carries the `contentHash`
  evaluated alongside the displayed staff records. A change to the hashed content between review
  and approval returns `409` (`Time:PeriodContentChanged`). Description-only edits leave the hash unchanged. Other problem codes: `Time:PeriodStale`,
  `Time:PeriodAlreadyApproved`, `Time:PeriodNotReturnable`, `Time:PeriodBlocked` (with the
  blocking record and correction ids), `Time:PeriodWarningsNotAcknowledged`; `403 Time:OwnPeriod`.
- Approval creates an immutable snapshot (`approvalVersion` 1, 2, …). Oversized snapshots use
  transactionally stored chunks and retain the same canonical content and hash.
- After an approved correction or a sync, in the same locked transaction, only the months a
  change can affect are re-evaluated: per affected staff member (including the previous owner of
  a re-attributed record), the months containing the old and new start of each changed record and
  the original and proposed starts of its approved corrections, each widened by the ±2-day
  evaluation margin. Corrections are loaded once per staff member. An approved period among them
  reopens as `changedAfterApproval` if its content hash changed, a source revision requires
  review, or it gained an overlap or out-of-work break warning absent from its approval snapshot.
  Reopening appends a history event with the applicable reason. Export creation rechecks these
  conditions under the writer lock.
- Time reads reconcile stale-zone approvals under the workspace writer lock and record
  `timeZoneChanged`. This covers unexported approvals and exported periods with counted
  records moving to another month. Export creation rejects stale-zone snapshots. Delivered
  batches retain their historical zone and totals. The export gate checks whether records are
  still attributed to a previous-zone export anywhere in the workspace, including exports
  under a different staff member after a Clockify relink.
- History is capped at 500 events: the first event plus the latest 499 are kept, so a long-lived
  month never exceeds the contract limit or the storage value limit.
- Own periods: the reviewer's own month is detected through the staff profile's linked account,
  also when that profile is archived.
- A month can be approved before it has ended (for example after the last working day). Later
  records or provider changes in that month reopen it like any other change.
- Audit and outbox: `time.period.approved`, `time.period.returned`, `time.period.reopened`
  (metadata without notes).

## Exports

An export batch contains approved snapshots that change an exported day or reconcile record
attribution after a time-zone change. Each snapshot belongs to at most one batch, checked
inside the workspace-locked transaction. Retrying with the same idempotency key returns the
same result. The
client sends the snapshot ids it reviewed (`Time:ExportNotReady` when one is no longer ready).
Batches are numbered per workspace month (`sequence`) and never change.

- First export of a period: one `period` line per day with counted time, listing the source
  record ids. An approval with zero counted time has no first export.
- Re-approved after an export: `adjustment` lines with the per-day signed delta against the last
  exported snapshot, referencing the earlier batch and line (`adjustsLineId` is empty for a new
  day). Days without a change produce no line.
- Re-approved without any per-day change since the last export (for example after a provider
  edit that moved an entry within its day): the snapshot is not ready, the overview lists it under
  `unchanged` with the batch that already covers it, and creating an export for it returns
  `409 Time:ExportNotReady`. A cross-zone change in record attribution is the exception below.
- Time zone: regular and linked reconciliation batches use the current workspace zone. A
  recovery offset uses the zone and local dates of the export it reverses. Each batch retains
  the zone recorded at creation.
- Size: lines are stored in chunks, so a batch is not limited by the 1 MiB extension-storage value
  limit; at most 50 periods per batch keeps requests and the review dialog manageable.
- Audit `time.export.created` (also outbox) and `time.export.downloaded`.

### Reconciling months after a time-zone change

- **One-way move.** The waiting period links to the original staff member and month in the
  export overview. Follow that link to re-approve the original person's period, then select that
  month in Time exports and create its adjustment. Export the destination once the adjustment
  is ready for delivery. If another record filled
  the same hours on the same day, the originating month's adjustment has no payroll lines.
  Creating it records the new snapshot as the export baseline without changing daily totals.
- **Mutual dependency.** Re-approve every month in the group. Confirm the linked months in the
  export dialog. Corely commits one batch per month in a single transaction and links the
  resulting batches in export history. Deliver their CSVs together and have the recipient
  apply the group together. If a month also depends on a period outside the group, export that
  prerequisite first.
- **Groups over 50 approvals.** Open a blocked period that offers **Export offset** and confirm
  the counter-entry. It reverses that person's earlier totals for the selected month using the
  original local dates and zone. Deliver the offset first. Then complete any newly available
  groups and export the staged month's current approval when its prerequisites are clear.
  Repeat with another month if the remaining group still exceeds the limit. The current approval
  and recorded hours stay available for the eventual replacement export.
- **Attribution for covered approvals.** A same-zone approval with unchanged daily totals carries
  the current record attribution even when the earlier batch covers the amounts. Adjustment lines
  continue to reference the immutable batches and lines that supplied those amounts. A month
  with a recovery offset needs a replacement export even if its approval matches the original.
- API clients send the listed `reconciliationSnapshotIds` with the selected `snapshotIds`.
  A stale or incomplete selection returns `409 Time:ExportNotReady`. The response and stored
  batches identify the companion files in `relatedBatches`. The 50-snapshot command limit
  includes those companion snapshots. To stage a recovery offset, send the one current
  `snapshotId` in `snapshotIds` and the offered `offsetBatchId`. The returned batch is marked
  `offset` and preserves the prior batch and line references.

### Delivering export batches

The operator downloads the immutable CSV, sends it through the agreed channel, and confirms with
the recipient which batch numbers were accepted before sending dependent adjustments. Corely records
batch creation and download. The recipient tracks import and acceptance. If a batch is missing or
rejected, retrieve the original CSV from export history and reconcile it with the recipient in
sequence before applying later adjustments.

### Export CSV schema v1

RFC 4180, UTF-8, CRLF, comma separated, one header row. The file name is
`corely-time-<month>-<batchId>.csv`; the same batch always renders byte-identical output. Columns:

`schema_version, line_type, batch_id, created_at, line_id, adjusts_batch_id, adjusts_line_id,
staff_id, staff_name, month, time_zone, work_date, worked_seconds, worked_minutes,
worked_hours_decimal, break_seconds, break_minutes, break_hours_decimal, source_record_ids,
approval_version, snapshot_hash`

- `line_type`: `period`, `adjustment`, one `staff_total` row after each staff member's lines
  (its `adjusts_batch_id` is the previous batch for an adjustment period) and a final
  `batch_total` row.
- Seconds are authoritative; minutes and two-decimal hours are derived per row and rounded half
  away from zero, so only the seconds columns reconcile exactly across rows.
- `source_record_ids` are joined with `|`. Free-text cells starting with `=`, `+`, `-`, `@`, tab
  or CR are prefixed with `'` to neutralise spreadsheet formulas.
- Golden files: `services/api/src/modules/time/__tests__/fixtures/export/`.

## Outbox events

| Event                               | Written when                                                        |
| ----------------------------------- | ------------------------------------------------------------------- |
| `time.correction.decided`           | a reviewer approves or rejects a correction                         |
| `time.period.approved`, `.returned` | a reviewer approves or returns a period                             |
| `time.period.reopened`              | a correction, source or time-zone change reopens an approved period |
| `time.export.created`               | an export batch is created, including an offset                     |
| `time.records.synced`               | a sync changed at least one record                                  |

The events are acknowledged but have no consumer: the API-hosted outbox checks the tenant and the
payload and marks the event as sent, so nobody is notified and no other module reacts. The event
types and strict payload schemas are in `packages/contracts/src/time/time-events.schema.ts`. The
senders are typed against that list and `createTimeEventHandlers` registers one handler for each
entry, so a new event is added there first. Unknown event types and invalid payloads still fail
permanently. A later consumer replaces the handler of its event.

Events written before these handlers existed stay in the outbox as failed (`NO_HANDLER`). They are
not replayed, and no Time data depends on them.

## Live provider proof

`pnpm --filter @corely/api time:clockify-proof` reads users and entries with the production
client and domain functions entirely in memory and prints aggregate counts only (users, entries,
types, unsupported, flags, replay result). It issues GET requests only, never writes to Clockify
or Corely, and never prints the key, names, emails or descriptions.

```sh
CLOCKIFY_API_KEY=... CLOCKIFY_WORKSPACE_ID=... CLOCKIFY_REGION=euc1 \
CLOCKIFY_MONTH=2026-11 CLOCKIFY_TIME_ZONE=Europe/Berlin CLOCKIFY_MAX_USERS=5 \
pnpm --filter @corely/api time:clockify-proof
```

Use a dedicated Clockify workspace with synthetic members only. To verify revision history,
sync into an isolated local Corely workspace and record the entry's source revision. Edit the
synthetic entry in Clockify, sync the same month again, and verify that the same record now has
the previous and updated source revisions. Revoke the key and rerun the read-only proof once to
record `status: failed`, `error: auth`, and the HTTP code in `providerStatus`.
The command has only been run against synthetic stubs; the live run remains open
(see [TIME-01](../tasks/339-time-recording-decision.md#live-provider-proof-open)).

## Tests

- Domain and client: `services/api/src/modules/time/__tests__/*.spec.ts` (DST, midnight, overlap,
  import/revision/removal, Clockify fixtures, proof command, period state machine, export lines
  and CSV golden files).
- Integration: `*.int.test.ts` against a disposable Postgres; set
  `TIME_TEST_DATABASE_URL=postgresql://…/time_test_<suffix>` (other names are refused).
- Browser: `apps/e2e/tests/time` with a synthetic API stand-in:
  `pnpm --filter @corely/e2e exec playwright test --config playwright.time.config.ts`
  after building the web app with `VITE_API_BASE_URL=/api`.
