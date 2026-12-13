# Assets: equipment register

[ASSET-01 / #346](https://github.com/Corely-AI/corely/issues/346) under
[EP-ASSETS / #293](https://github.com/Corely-AI/corely/issues/293) adds the
`assets` domain module (product app "Corely Assets", runtime `appId` `assets`).
It gives each piece of company equipment an operational identity: a
workspace-unique asset tag, an optional serial number, a description, a
location, a condition, a lifecycle status, warranty dates and private documents.
Implementation proceeds under a bounded maintainer exception recorded in
[P2 promotion criteria](../products/corely/p2-promotion-criteria.md#ep-assets--293);
customer demand is **not validated** and the app ships `defaultEnabled: false`.

An equipment record is **not** an Inventory product, **not** a stock quantity or
movement, **not** a Booking resource and **not** a fixed asset. The module holds
no purchase price, book value, depreciation or ledger posting, and the create
and update contracts reject unknown fields.

## Ownership and references

| Concern                                 | Owner                                                                              | How Assets uses it                                                                                 |
| --------------------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Equipment records, identifiers, history | Assets, `ext.kv` (moduleId `assets`)                                               | Owned here                                                                                         |
| Files kept with equipment               | Documents (`documents/public` `EQUIPMENT_DOCUMENTS`)                               | Documents stores the file and the `Document`/`File` rows; Assets keeps file metadata on the record |
| Products, stock, stock locations        | Inventory                                                                          | Not touched. `location` is free text, not a stock location                                         |
| Bookable equipment resources            | Booking                                                                            | Not touched. A bookable resource and an equipment record are separate records                      |
| Permissions, app enablement             | Identity (`GetWorkspacePermissionsUseCase`), Platform (`TenantEntitlementService`) | Server-side authorization on every request                                                         |
| Audit                                   | `AUDIT_PORT` (`@corely/kernel`)                                                    | Written in the same transaction as state                                                           |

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

| Scope                        | Key                                                    | Value                                                                  |
| ---------------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------- |
| `workspace:<id>:equipment`   | equipment id                                           | `Equipment` (current fields, document metadata, version, `archivedAt`) |
| `workspace:<id>:identifiers` | `assetTag:<normalized>` or `serialNumber:<normalized>` | `{ equipmentId }`; inserted with `create`, never upserted              |
| `workspace:<id>:history`     | `<equipmentId>:<version padded to 8>`                  | immutable `EquipmentHistoryEntry`; inserted with `create`              |
| `workspace:<id>:replays`     | sha256(userId, Idempotency-Key)                        | `{ fingerprint, reference }`                                           |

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

Manage always requires read as well. The Assets app must be enabled for the
tenant; otherwise every endpoint returns 403. A record id from another
workspace or tenant returns 404. Menu visibility is not authorization.

## API

All routes are under `/assets/equipment`, require authentication and a workspace
(`X-Workspace-Id`), and return private, non-cacheable responses.

| Method and path                          | Purpose                                                              |
| ---------------------------------------- | -------------------------------------------------------------------- |
| `GET /`                                  | List with `q`, `archived`, `status`, `condition`, `page`, `pageSize` |
| `POST /`                                 | Register equipment                                                   |
| `GET /lookup?identifier=&kind=`          | Exact lookup, with optional `assetTag` or `serialNumber` kind        |
| `GET /:id`                               | Detail with `access.canManage`                                       |
| `PATCH /:id`                             | Replace the editable fields at a version                             |
| `POST /:id/archive`, `POST /:id/restore` | Archive or restore at a version                                      |
| `GET /:id/history`                       | Change history, newest first                                         |
| `POST /:id/documents`                    | Upload a document                                                    |
| `GET /:id/documents/:documentId`         | Download a document                                                  |
| `DELETE /:id/documents/:documentId`      | Remove a document                                                    |

Rule failures use `Assets:<CODE>` codes: `DUPLICATE_ASSET_TAG`,
`DUPLICATE_SERIAL_NUMBER`, `EQUIPMENT_ARCHIVED`, `EQUIPMENT_NOT_ARCHIVED`,
`INVALID_WARRANTY`, `EQUIPMENT_LIMIT_EXCEEDED`, `DOCUMENT_LIMIT_EXCEEDED`,
`DOCUMENT_NOT_FOUND`, `DOCUMENT_INVALID`.

Audit actions are `assets.equipment.created`, `.updated`, `.archived`,
`.restored`, `.document-added` and `.document-removed`. Audit metadata names the
changed fields and the record version; it does not carry field values.

## Web

The Backoffice serves the register at `/equipment`, `/equipment/new` and
`/equipment/:equipmentId` from `packages/web-features/src/modules/assets`. The
web route is not `/assets` because `/assets/*` holds the static build output.
Copy is translated to English, German and Vietnamese; other locales fall back
to English.

## Not implemented

- Custody, assignments, handovers and returns: ASSET-02 / #347.
- Return and warranty follow-up, task links and assistance: ASSET-03 / #348.
- No outbox event is emitted; nothing consumes equipment changes yet.
- No bulk import, barcode or QR scanning, or label printing.
