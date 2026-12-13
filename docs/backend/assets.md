# Assets: equipment register, custody and follow-up

[ASSET-01 / #346](https://github.com/Corely-AI/corely/issues/346) under
[EP-ASSETS / #293](https://github.com/Corely-AI/corely/issues/293) adds the
`assets` domain module (product app "Corely Assets", runtime `appId` `assets`).
It gives each piece of company equipment an operational identity: a
workspace-unique asset tag, an optional serial number, a description, a
location, a condition, a lifecycle status, warranty dates and private documents.
[ASSET-02 / #347](https://github.com/Corely-AI/corely/issues/347) adds custody:
who holds an item, since when, in which condition, and when it came back.
[ASSET-03 / #348](https://github.com/Corely-AI/corely/issues/348) adds due
returns and warranties, follow-up tasks, a return checklist, an optional bill
link and read-only assistant tools.
Implementation proceeds under a bounded maintainer exception recorded in
[P2 promotion criteria](../products/corely/p2-promotion-criteria.md#ep-assets--293);
customer demand is **not validated** and the app ships `defaultEnabled: false`.

An equipment record is **not** an Inventory product, **not** a stock quantity or
movement, **not** a Booking resource and **not** a fixed asset. The module holds
no purchase price, book value, depreciation or ledger posting, and the create
and update contracts reject unknown fields.

## Ownership and references

| Concern                                 | Owner                                                                              | How Assets uses it                                                                                         |
| --------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Equipment records, identifiers, history | Assets, `ext.kv` (moduleId `assets`)                                               | Owned here                                                                                                 |
| Files kept with equipment               | Documents (`documents/public` `EQUIPMENT_DOCUMENTS`)                               | Documents stores the file and the `Document`/`File` rows; Assets keeps file metadata on the record         |
| Staff profiles, departure               | People (`people/public` `StaffOperationsLookup`)                                   | Assets stores `staffId` only and reads name and archival; People stays the owner                           |
| Equipment requests                      | Requests (`requests/public` `OperationalRequestsUseCase`)                          | Optional link, checked through the caller's own read access; a request is never changed                    |
| Products, stock, stock locations        | Inventory                                                                          | Not touched. `location` is free text, not a stock location                                                 |
| Bookable equipment resources            | Booking                                                                            | Not touched. A bookable resource and an equipment record are separate records                              |
| Permissions, app enablement             | Identity (`GetWorkspacePermissionsUseCase`), Platform (`TenantEntitlementService`) | Server-side authorization on every request                                                                 |
| Follow-up tasks                         | Tasks (`tasks/public` `TaskContextUseCase`)                                        | Tasks owns the task; Assets stores its id and provides `EquipmentSourceAccess` so Tasks can check the link |
| Vendor bills                            | Purchasing (`purchasing/public` `VendorBillLinkAccess`)                            | Optional link; number and date only, checked with the reader's access                                      |
| Audit                                   | `AUDIT_PORT` (`@corely/kernel`)                                                    | Written in the same transaction as state                                                                   |

No Prisma schema, table or migration is added. Storage follows the
[persistence strategy](../architecture/DATABASE_PERSISTENCE_STRATEGY.md) for
small modules.

### Why a new owner

Inventory models interchangeable stock by product and quantity. Booking models
reservable time on a resource. Neither identifies one physical item with a tag,
a condition and a history, and adding those fields to either would change the
meaning of its records. The residual gap is therefore a small register that
references nothing in Inventory or Booking.

## Storage (`ext.kv`, moduleId `assets`)

| Scope                                | Key                                                    | Value                                                                   |
| ------------------------------------ | ------------------------------------------------------ | ----------------------------------------------------------------------- |
| `workspace:<id>:equipment`           | equipment id                                           | `Equipment` (current fields, document metadata, version, `archivedAt`)  |
| `workspace:<id>:identifiers`         | `assetTag:<normalized>` or `serialNumber:<normalized>` | `{ equipmentId }`; inserted with `create`, never upserted               |
| `workspace:<id>:history`             | `<equipmentId>:<version padded to 8>`                  | immutable `EquipmentHistoryEntry`; inserted with `create`               |
| `workspace:<id>:assignments`         | `<equipmentId>:<assignmentId>`                         | `CustodyAssignment`; a returned assignment is never reopened or deleted |
| `workspace:<id>:custody`             | equipment id                                           | `{ assignmentId }`; the exclusive claim, inserted with `create`         |
| `workspace:<id>:reminders`           | `<equipmentId>:<kind>:<sourceId>:<dueDate>`            | `EquipmentReminder` with its status and task id                         |
| `workspace:<id>:purchase-references` | equipment id                                           | `{ version, vendorBillId }`                                             |
| `workspace:<id>:replays`             | sha256(userId, Idempotency-Key)                        | `{ fingerprint, reference }`                                            |

`tenantId` is the trusted request tenant. Every write runs in one Prisma
transaction that first takes a per-workspace advisory lock
(`pg_advisory_xact_lock` on `["assets", tenantId, workspaceId]`), so identifier
claims, versions and replays of one workspace are serialized. The record, its
history entry, the audit row and the replay row commit or roll back together.

A register holds at most 2,000 equipment records per workspace
(`ASSETS_LIMITS.equipmentPerWorkspace`). List and search read the workspace's
records and filter in memory. A larger fleet needs a dedicated store and a
separate decision.

## Rules

- **Identifiers.** Asset tags and serial numbers are stored as entered and
  compared after NFKC normalization, uppercasing, removal of characters other
  than letters and digits, and a final NFKC pass. `lt-0042` and `LT 0042` are
  the same tag. A tag must be unique in its workspace; a serial
  number must be unique when present. Another workspace or tenant may reuse an
  identifier. An archived record keeps its identifiers.
- **Lookup.** `GET /assets/equipment/lookup?identifier=` returns the exact match
  for a typed tag or serial number, archived records included. If these
  match different records, lookup returns `409 Assets:AMBIGUOUS_IDENTIFIER`.
  Repeat with `kind=assetTag` or `kind=serialNumber` to choose which field to
  match. The list `q` parameter matches partial identifiers and name, category
  and location text. Both workflows accept typed identifiers.
- **Condition and status.** Condition is `NEW`, `GOOD`, `FAIR`, `DAMAGED` or
  `UNUSABLE`. Lifecycle status is `IN_SERVICE`, `IN_REPAIR`, `LOST` or `RETIRED`.
  Both are plain recorded values, not valuations.
- **Warranty.** Start and end are civil dates. The start must be on or before
  the end.
- **Versions.** Every change increments `version`. Commands carry the expected
  version; a mismatch returns `409 Assets:STALE_VERSION`. An update that changes
  nothing produces no version and no history entry.
- **History.** Each change appends one entry with the actor, the time and, for
  updates, each changed field with its previous and new value. Entries are never
  rewritten.
- **Archival.** Archiving sets `archivedAt` and keeps the record, identifiers,
  documents and history. Archived records reject changes until restored. Nothing
  is deleted.
- **Idempotency.** Every command requires an `Idempotency-Key`. A retry with the
  same key and input skips execution and reads the current record referenced by
  the original command. The returned version can be newer than the original
  response. Reusing the key with different input returns
  `409 Assets:IDEMPOTENCY_KEY_REUSED`.

## Custody

A custody assignment is one period during which one staff member holds one item.

- **Exclusive.** An item has at most one active assignment. The workspace lock
  serializes writers, the domain rule rejects a second holder
  (`409 Assets:ALREADY_IN_CUSTODY`), and the insert-only claim row rejects one
  even if both were bypassed.
- **Hand over.** Records the custodian, the effective time, the condition, an
  optional expected return date, an optional note and an optional equipment
  request. The custodian must be an active staff member of the workspace. The
  item must be in service and not archived.
- **Direct handover.** Ends the current assignment and starts the next one at the
  same instant in one transaction, at the version the user loaded. Two people
  acting on the same state record one handover; the other gets a conflict.
- **Return.** Records the time, the condition and a note. It is allowed for a
  custodian who has left.
- **Effective time.** It cannot be more than five minutes ahead of the server, and
  a period cannot start before the previous one ended or end before it started.
- **Condition.** The condition seen at a handover or return becomes the item's
  condition through the normal change history.
- **Acknowledgment.** Only the custodian's own linked account can confirm receipt.
  A manager cannot confirm for someone else. Custody does not depend on it.
- **Requests.** A link needs an equipment request the caller can open. It is a
  reference for readers. Approval does not create custody, and custody does not
  change the request.
- **Departure.** Archiving a staff profile changes no custody. The assignment stays
  active and is marked as held by someone who left; the overview counts these
  items until a return or handover is recorded. Nothing is reassigned
  automatically. An item that someone holds cannot be archived
  (`409 Assets:EQUIPMENT_IN_CUSTODY`).

Custody views show a display name and whether the profile is archived, and no
other personnel data. A reader without the custody permission sees only that an
item is handed over, not to whom.

## Follow-up

Due dates are derived from current records on every read; no copy can go stale.

- **What is listed.** The expected return date of each active custody assignment,
  and the warranty end date of items that are in service or in repair and not
  archived. Overdue returns always stay listed. A warranty leaves the list 30 days
  after it ended. Days are evaluated in UTC, not in a workspace timezone.
- **Where a date comes from.** Each row names the record, the field and the time
  the date was recorded. For a warranty this is the last change of that field in
  the equipment history.
- **Reminders.** A reminder creates one task in Tasks, linked to the item. The key
  is item, kind, source record and due date, so a date has at most one open
  reminder whoever asks and however often a request is retried. The task, its link
  and the reminder commit together.
- **Later reminders.** A later day is stored as `SCHEDULED` with an outbox event
  (`assets.equipment-reminder.due`) available from 06:00 UTC that day. On delivery
  the creator's access, the due date and the owner are checked again. A returned
  item or changed date ends as `OUTDATED`; lost access, a disabled app or an
  owner who left ends as `BLOCKED`. Neither creates a task, and both can be asked
  for again. A repeated delivery does nothing.
- **Privacy.** A task title contains only the kind and the date. The item is
  visible through the link, which Tasks resolves with the reader's own Assets
  access, so revoking access removes it.
- **Return checklist.** Deterministic steps from the current records with record
  versions. Reading it changes nothing.
- **Export.** CSV of the filtered list, with the same authorization, formula-safe
  cells and an audit entry. Column names are English.
- **Bill link.** An item can point to one vendor bill. Assets stores only its id.
  Purchasing decides on every read whether the reader may open it
  (`VendorBillLinkAccess`) and returns the number and date, never a supplier or an
  amount. Purchase orders cannot be linked: they carry no workspace, so a link
  could expose an order of another workspace.

| Missing or disabled | What still works                                                            |
| ------------------- | --------------------------------------------------------------------------- |
| Tasks               | List, export, checklist. Creating a reminder is refused with an explanation |
| Purchasing          | Everything. An existing link shows as unavailable and can be removed        |
| People              | Register and warranty list. Custody, due returns and reminders need People  |
| Assistant           | Everything; every step above is available on the screens                    |

### Assistant tools

`assets_findEquipment` and `assets_prepareReturnChecklist` run the same use cases
as the screens with the member's own permissions, in an explicitly selected
workspace, and only while the assistant is enabled for the tenant. Results cite
record, version and path. No tool records a handover, a return, a reminder or a
value.

## Documents

Files are private uploads owned by one equipment record, following the Tasks
attachment pattern. Document ids start with `equipment-private-`, which
`isRestrictedDocumentId` lists, so the generic `/documents` API and document
links refuse them.

- Upload accepts PDF, PNG or JPEG up to 1 MB as base64. The declared media type
  must match the file signature. A record holds at most 10 documents. Each
  upload attempt stages a separate object. If its transaction fails, Documents
  checks for a committed document before removing the staged object.
- Download requires `assets.equipment.read`, checks that the document belongs
  to the record and reads only from that record's storage path. The response is
  sent as an attachment with `nosniff` and `no-store`.
- Removal archives the `Document` row, so later downloads return 404. The stored
  object is kept.

Disable Assets for affected tenants before rolling back its routes. Keep
the `equipment-private-` restriction in the Documents deployment for as
long as equipment document rows or their stored objects remain.

## Permissions

| Permission                | Grants                                                      | Default roles                  |
| ------------------------- | ----------------------------------------------------------- | ------------------------------ |
| `assets.equipment.read`   | List, search, lookup, detail, history, document download    | Owner, Admin, Staff, Read-only |
| `assets.equipment.manage` | Register, change, archive, restore, add or remove documents | Owner, Admin                   |
| `assets.custody.read`     | Current and earlier holders, custody overview               | Owner, Admin                   |
| `assets.custody.manage`   | Record handovers and returns, choose staff                  | Owner, Admin                   |
| `assets.self.read`        | See and confirm the items the person holds                  | Owner, Admin, Staff, Read-only |

Custody endpoints also need the People app; the register works without it.
Custody permissions require `assets.equipment.read` as well, except for a person's
own items.
Manage always requires read as well. The Assets app must be enabled for the
tenant; otherwise every endpoint returns 403. A record id from another
workspace or tenant returns 404. Menu visibility is not authorization.

## API

All routes are under `/assets/equipment`, require authentication and a workspace
(`X-Workspace-Id`), and return private, non-cacheable responses.

| Method and path                               | Purpose                                                              |
| --------------------------------------------- | -------------------------------------------------------------------- |
| `GET /`                                       | List with `q`, `archived`, `status`, `condition`, `page`, `pageSize` |
| `POST /`                                      | Register equipment                                                   |
| `GET /lookup?identifier=&kind=`               | Exact lookup, with optional `assetTag` or `serialNumber` kind        |
| `GET /:id`                                    | Detail with `access.canManage`                                       |
| `PATCH /:id`                                  | Replace the editable fields at a version                             |
| `POST /:id/archive`, `POST /:id/restore`      | Archive or restore at a version                                      |
| `GET /:id/custody`                            | Current and earlier holders                                          |
| `POST /:id/custody`                           | Hand an item to a staff member                                       |
| `POST /:id/custody/:assignmentId/handover`    | Hand it directly to someone else                                     |
| `POST /:id/custody/:assignmentId/return`      | Record the return                                                    |
| `POST /:id/custody/:assignmentId/acknowledge` | Confirm receipt as the custodian                                     |
| `GET /:id/history`                            | Change history, newest first                                         |
| `POST /:id/documents`                         | Upload a document                                                    |
| `GET /:id/documents/:documentId`              | Download a document                                                  |
| `DELETE /:id/documents/:documentId`           | Remove a document                                                    |

| Follow-up route                                       | Purpose                                           |
| ----------------------------------------------------- | ------------------------------------------------- |
| `GET /assets/follow-ups`                              | Due dates with `kind`, `withinDays`, `page`       |
| `GET /assets/follow-ups/csv`                          | The same filter as CSV                            |
| `POST /assets/equipment/:id/reminders`                | Create or schedule the follow-up task of one date |
| `POST /assets/equipment/:id/reminders/cancel`         | Cancel a scheduled reminder at a version          |
| `GET /assets/equipment/:id/return-checklist`          | Prepare the return checklist                      |
| `GET`, `PUT /assets/equipment/:id/purchase-reference` | Read, set or remove the bill link                 |

Warranties need `assets.equipment.read`. Due returns and the checklist also need
`assets.custody.read`. Reminders need `assets.custody.manage` (for warranties also
`assets.equipment.manage`) and `tasks.manage`.

`GET /assets/custody` lists assignments with `state`, `departed`, `staffId`,
`page` and `pageSize`. `GET /assets/custody/mine` returns the signed-in person's
items, and `GET /assets/custody/staff-options` returns the active staff a manager
can choose.

Rule failures use `Assets:<CODE>` codes: `DUPLICATE_ASSET_TAG`,
`DUPLICATE_SERIAL_NUMBER`, `EQUIPMENT_ARCHIVED`, `EQUIPMENT_NOT_ARCHIVED`,
`INVALID_WARRANTY`, `EQUIPMENT_LIMIT_EXCEEDED`, `DOCUMENT_LIMIT_EXCEEDED`,
`DOCUMENT_NOT_FOUND`, `DOCUMENT_INVALID`, `AMBIGUOUS_IDENTIFIER`,
`ALREADY_IN_CUSTODY`, `CUSTODY_ENDED`, `SAME_CUSTODIAN`,
`EQUIPMENT_NOT_ASSIGNABLE`, `EQUIPMENT_IN_CUSTODY`, `CUSTODIAN_UNAVAILABLE`,
`REQUEST_UNAVAILABLE`, `INVALID_EFFECTIVE_TIME`, `CUSTODY_LIMIT_EXCEEDED`, `NOT_IN_CUSTODY`,
`DUE_DATE_CHANGED`, `TASKS_UNAVAILABLE`, `BILL_UNAVAILABLE`.

Audit actions are `assets.equipment.created`, `.updated`, `.archived`,
`.restored`, `.document-added` and `.document-removed`, and
`assets.custody.assigned`, `.handed-over`, `.returned` and `.acknowledged`,
`assets.reminder.scheduled`, `.task-created`, `.cancelled`, `.outdated` and
`.blocked`, `assets.follow-ups.exported`, and `assets.bill.linked` and
`.unlinked`. Audit metadata names the
changed fields and the record version; it does not carry field values.

## Web

The Backoffice serves the register at `/equipment`, `/equipment/new` and
`/equipment/:equipmentId`, the custody overview at `/equipment/custody`, due dates at
`/equipment/follow-ups` and a
person's own items at `/equipment/mine` from `packages/web-features/src/modules/assets`. The
web route is not `/assets` because `/assets/*` holds the static build output.
Copy is translated to English, German and Vietnamese; other locales fall back
to English.

## Not implemented

- The People offboarding view does not list outstanding equipment; the custody
  overview does.
- No request or bill picker: both links take an id.
- The only outbox event is the scheduled reminder; nothing consumes equipment
  changes.
- Nothing is sent to a holder. No depreciation, maintenance plan or purchase value.
- No bulk import, barcode or QR scanning, or label printing.
