# Working time (Corely Time)

Corely Time imports working time from Clockify and lets employees request transparent,
reviewed corrections. The decision and record-authority rules come from
[TIME-01](../tasks/339-time-recording-decision.md); this page describes the implementation
delivered by [TIME-02](../tasks/340-time-import-corrections.md). Period review, sign-off and
export are TIME-03 (#341) and are not implemented here.

## Ownership and boundaries

| Concern                           | Owner                                                                                                      |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Records, corrections, links, sync | `services/api/src/modules/time` (new module, app id `time`)                                                |
| Clockify credentials              | Integrations: `IntegrationConnection` kind `CLOCKIFY`, encrypted secret, via `integrations/public`         |
| Staff identity and account link   | People: `StaffOperationsLookup` (`people/public`)                                                          |
| Permissions, entitlement, audit   | Identity permission catalog, platform entitlements, `AuditPort`, `OutboxPort`                              |
| Wire schemas                      | `packages/contracts/src/time`                                                                              |
| Screens                           | `apps/web/src/modules/working-time` (`/time/me`, `/time/review`, `/time/review/:staffId`, `/time/sources`) |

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

| Bucket        | Key                          | Value                                                                                                      |
| ------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `records`     | `clockify:<providerEntryId>` | `TimeRecord`: provider ids, staff id, first/last seen, `removedAtSource`, append-only `revisions` (≤ 200)  |
| `corrections` | correction id (UUID)         | `TimeCorrection`: kind, proposed/original interval, `basedOnRevision`, reason, status, decision, `version` |
| `links`       | staff id                     | `TimeStaffLink`: Clockify user id and name, linked by/at                                                   |
| `source`      | `clockify`                   | Freshness: last attempt/success, last error, partial flag, window, last result, sync lease                 |
| `commands`    | SHA-256 of `time`/user/key   | Idempotency replay: request fingerprint and result                                                         |

Every write runs in one transaction holding `pg_advisory_xact_lock` for
`["time", tenantId, workspaceId]`, so commands and sync apply serially per workspace.

Record values also carry `indexStartAt` (start of the latest source revision, stripped on read).
Reads are bounded by a JSON-path range on it instead of loading the whole history: month views
and the overview read records starting in the month ±2 days plus records targeted by
non-rejected corrections whose original or proposed start falls in that range; sync reads the
provider user's records in the window plus stored records for the fetched ids (entries moved
into the window). The adapter uses Prisma `extKv` directly because the `@corely/data`
`ExtKvPort` `list`/`delete` take neither a transaction context nor JSON-path filters, and every
Time write must share the locked transaction.

## API

All routes require authentication and `X-Workspace-Id`, return `Cache-Control: private, no-store`
and delegate to application use cases. Writes require `X-Idempotency-Key`; a replay with the same
key and body returns the stored result, a different body returns `409`.

| Route                                 | Permission                | Purpose                                                    |
| ------------------------------------- | ------------------------- | ---------------------------------------------------------- |
| `GET /time/me?month=YYYY-MM`          | `time.self.read`          | Own month: days, flags, original vs effective, corrections |
| `POST /time/me/corrections`           | `time.self.correct`       | Request `adjust`, `add` or `void` with a required reason   |
| `GET /time/staff?month=`              | `time.records.read`       | Monthly staff overview and pending counts                  |
| `GET /time/staff/:staffId?month=`     | `time.records.read`       | One staff member's month                                   |
| `GET /time/corrections`               | `time.corrections.review` | Pending inbox, excluding the caller's own requests         |
| `POST /time/corrections/:id/decision` | `time.corrections.review` | Approve or reject with optional note and expected version  |
| `GET /time/sources`                   | `time.sources.manage`     | Connection (secret-free), freshness, last sync, links      |
| `PUT /time/sources/clockify`          | `time.sources.manage`     | Save connection; API key write-only                        |
| `POST /time/sources/clockify/test`    | `time.sources.manage`     | Read users once; invalid key marks the connection invalid  |
| `GET /time/sources/clockify/users`    | `time.sources.manage`     | Clockify users for explicit linking                        |
| `PUT /time/sources/links/:staffId`    | `time.sources.manage`     | Link or unlink one staff member (no automatic matching)    |
| `POST /time/sources/clockify/sync`    | `time.sources.manage`     | Sync now (default: previous and current month)             |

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
manifest (`time.manifest.ts`) declares menus `nav.timeSelf`, `nav.timeReview` and
`nav.timeSources` in the team section and the entitlement `app.time.enabled`, default **off**.
Menus and route guards are not authorization; the backend checks every request.

## Permissions and privacy

`time.self.read` and `time.self.correct` are staff self-service grants (Staff receives them by
default). `time.records.read`, `time.corrections.review` and `time.sources.manage` are danger
grants and are never given to Staff or Read-only automatically. Reviewers cannot decide their own
requests. Correction reasons and decision notes are returned only to the requester and to
reviewers; they never appear in overview counts, audit metadata or outbox payloads.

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
  approved. Acknowledgement workflows belong to TIME-03.

Flags are computed deterministically from effective values in the workspace time zone:
`running`, `invalid`, `overlapping`, `breakOutsideWork`, `crossesMidnight`, `removedAtSource`,
`reviewRequired`, `voided`. A record belongs to the local date of its start. Overlapping
intervals are flagged but both still count; overlaps are found per staff member with a sweep
over start-sorted intervals.

`breakOutsideWork` ignores the work date: a staff member's REGULAR intervals form work periods,
merged while the gap between them is shorter than 11 hours (the German daily rest period), and
a break is flagged unless it lies entirely within one work period. A night-shift break after
midnight is therefore not flagged. Evaluation reads the month ±2 days, so a period that spans a
month boundary by more than two days is evaluated only within that margin.
Workspaces have no own time zone yet, so the tenant time zone is used (fallback UTC).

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

Use a dedicated free workspace with synthetic members only and revoke the key afterwards.
The command has only been run against synthetic stubs; the live run remains open
(see [TIME-01](../tasks/339-time-recording-decision.md#live-provider-proof-open)).

## Tests

- Domain and client: `services/api/src/modules/time/__tests__/*.spec.ts` (DST, midnight, overlap,
  import/revision/removal, Clockify fixtures, proof command).
- Integration: `*.int.test.ts` against a disposable Postgres; set
  `TIME_TEST_DATABASE_URL=postgresql://…/time_test_<suffix>` (other names are refused).
- Browser: `apps/e2e/tests/time` with a synthetic API stand-in:
  `pnpm --filter @corely/e2e exec playwright test --config playwright.time.config.ts`
  after building the web app with `VITE_API_BASE_URL=/api`.
