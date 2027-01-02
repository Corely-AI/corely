# Initiatives: register of larger work

[PROJ-01 / #1063](https://github.com/Corely-AI/corely/issues/1063) under
[EP-PROJECTS / #1062](https://github.com/Corely-AI/corely/issues/1062) adds the
`initiatives` domain module (catalog app #06, "Corely Projects"). It gives team
leads one list of larger initiatives, each with an accountable owner, members, a
start and target date, and a status.

Implementation proceeds under a bounded maintainer exception recorded in
[P2 promotion criteria](../products/corely/p2-promotion-criteria.md#ep-projects--1062).
Customer demand is **not validated** and the app ships `defaultEnabled: false`.

## Name and runtime ids

Portfolio already owns public showcase **projects** (`/portfolio`, `portfolio.*`).
To keep code, menus and search apart, nothing here is called a project:

| Concern      | Value                                       |
| ------------ | ------------------------------------------- |
| Runtime app  | `initiatives`                               |
| Entitlement  | `app.initiatives.enabled`                   |
| Permissions  | `initiatives.read`, `initiatives.manage`    |
| API and web  | `/initiatives`                              |
| Product name | Initiatives / Initiativen / Sáng kiến       |
| Storage      | `ext.kv`, moduleId `initiatives`, no tables |

A test asserts that the manifest shares no id, route, label or permission with
Portfolio.

## Ownership and references

| Concern                                | Owner                                                                              | How Initiatives uses it                                              |
| -------------------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Initiatives, members list, history     | Initiatives                                                                        | Owned here                                                           |
| Staff profiles, names, departure       | People (`people/public` `StaffOperationsLookup`)                                   | Stores `staffId` only; names and archival are read on every response |
| Permissions, app enablement, workspace | Identity (`GetWorkspacePermissionsUseCase`), Platform (`TenantEntitlementService`) | Checked on the server for every request                              |
| Showcase projects                      | Portfolio                                                                          | Not touched                                                          |
| Audit                                  | `AUDIT_PORT`                                                                       | Written in the same transaction as state                             |

No domain event is published: nothing consumes one. Add an outbox event together
with its first consumer.

## Storage (`ext.kv`, moduleId `initiatives`)

| Scope                        | Key                                    | Value                                                |
| ---------------------------- | -------------------------------------- | ---------------------------------------------------- |
| `workspace:<id>:initiatives` | initiative id                          | `Initiative` (current fields, version, `archivedAt`) |
| `workspace:<id>:history`     | `<initiativeId>:<version padded to 8>` | immutable history entry; inserted with `create`      |
| `workspace:<id>:replays`     | digest of user and Idempotency-Key     | command fingerprint and initiative id                |

Writers of one workspace are serialized by a transaction-scoped advisory lock.
A workspace holds at most 1,000 initiatives with up to 50 members each. Lists are
filtered in memory; reassess this before raising the limits.

## Access

- `initiatives.read` opens the app. A person then sees the initiatives they own or
  are a member of, matched through their active staff profile.
- `initiatives.manage`, together with `initiatives.read`, creates initiatives and
  reads and changes every initiative of the workspace.
- Missing, foreign-workspace and non-member records all answer 404, and list totals
  count visible records only.
- Initiatives and People must both be enabled for the tenant.
- Owning an initiative does not grant changes to it. Staff and Read-only roles get
  `initiatives.read` by default; `initiatives.manage` is a sensitive permission.

## Lifecycle

- Status is `PLANNED`, `ACTIVE` or `ON_HOLD` while editing. Completing and
  reopening are separate commands; reopening returns to `ACTIVE`.
- Completed and archived initiatives are read-only until reopened or restored.
  Archiving removes an initiative from the default list and keeps its status and
  history. Nothing is deleted.
- New owners, including members who become the owner, and new members must be active
  staff of the workspace.
- Archiving a staff profile keeps the person on the record, marked as no longer active,
  and ends the access they had as owner or member. It does not end access through
  `initiatives.manage`; revoke that workspace permission as well.
- Every command except create carries the expected `version`; a stale one answers 409
  `Initiatives:STALE_VERSION` and changes nothing.
- A retry with the same `Idempotency-Key` does not run the command again. It returns the
  initiative as it is now, including changes made since the first attempt.
- History records field changes and added or removed members. Audit rows name the
  changed fields without their text.

## API

| Route                                                        | Permission | Purpose                                           |
| ------------------------------------------------------------ | ---------- | ------------------------------------------------- |
| `GET /initiatives`                                           | read       | `q`, `status`, `archived`, `page`, `pageSize`     |
| `POST /initiatives`                                          | manage     | Create                                            |
| `GET /initiatives/staff-options`                             | manage     | Active staff to choose as owner or member         |
| `GET /initiatives/:id`                                       | read       | Detail with current names                         |
| `PATCH /initiatives/:id`                                     | manage     | Replace the editable fields at a version          |
| `POST /initiatives/:id/{complete\|reopen\|archive\|restore}` | manage     | Lifecycle at a version                            |
| `GET /initiatives/:id/history`                               | read       | Newest first, with the people the entries mention |

## Web

The Backoffice serves `/initiatives`, `/initiatives/new` and
`/initiatives/:initiativeId` from `packages/web-features/src/modules/initiatives`.
Copy exists in English, German and Vietnamese; other locales fall back to English.
