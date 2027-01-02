# Initiatives: register of larger work

[PROJ-01 / #1063](https://github.com/Corely-AI/corely/issues/1063) under
[EP-PROJECTS / #1062](https://github.com/Corely-AI/corely/issues/1062) adds the
`initiatives` domain module (catalog app #06, "Corely Projects"). It gives team
leads one list of larger initiatives, each with an accountable owner, members, a
start and target date, and a status.
[PROJ-02 / #1064](https://github.com/Corely-AI/corely/issues/1064) adds ordered
milestones whose work is the same employee task staff complete in Daily Work.
[PROJ-03 / #1065](https://github.com/Corely-AI/corely/issues/1065) adds progress
counts from Tasks and a summary draft that is never stored.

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

| Concern                                          | Owner                                                                              | How Initiatives uses it                                               |
| ------------------------------------------------ | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Initiatives, members list, history               | Initiatives                                                                        | Owned here                                                            |
| Staff profiles, names, departure                 | People (`people/public` `StaffOperationsLookup`)                                   | Stores `staffId` only; names and archival are read on every response  |
| Permissions, app enablement, workspace           | Identity (`GetWorkspacePermissionsUseCase`), Platform (`TenantEntitlementService`) | Checked on the server for every request                               |
| Showcase projects                                | Portfolio                                                                          | Not touched                                                           |
| Employee tasks, their status, assignee, due date | Tasks (`tasks/public` `TaskContextUseCase`, `EmployeeTasksUseCase`)                | Creates tasks and reads visible ones on request; stores task ids only |
| Audit                                            | `AUDIT_PORT`                                                                       | Written in the same transaction as state                              |

No domain event is published: nothing consumes one. Add an outbox event together
with its first consumer.

## Storage (`ext.kv`, moduleId `initiatives`)

| Scope                        | Key                                    | Value                                                                      |
| ---------------------------- | -------------------------------------- | -------------------------------------------------------------------------- |
| `workspace:<id>:initiatives` | initiative id                          | `Initiative` (current fields, ordered `milestones`, version, `archivedAt`) |
| `workspace:<id>:history`     | `<initiativeId>:<version padded to 8>` | immutable history entry; inserted with `create`                            |
| `workspace:<id>:links`       | `<initiativeId>:<taskId>`              | `MilestoneTaskLink`: ids, who linked and when                              |
| `workspace:<id>:replays`     | digest of user and Idempotency-Key     | command fingerprint and initiative id                                      |

Records saved before #1064 have no `milestones` field and read as an empty list.
Code from before #1064 rejects records that were saved with it.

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

## Milestones and tasks

- Milestones are part of the initiative record. Adding, changing, ordering, reaching,
  reopening and removing one are commands at the initiative's version, with their
  own history entries. An initiative has at most 50.
- Reaching a milestone is a decision, not a calculation. It changes no task, and a
  completed task does not reach a milestone.
- **Create a task:** needs `initiatives.manage` and `tasks.manage`. Tasks creates it
  in the same transaction as the link, with the task source kind `milestone` and the
  id `<initiativeId>_<milestoneId>`. Task rules, notifications and audit are those of
  any other task.
- **Link an existing task:** needs `initiatives.manage` and that Tasks lets the caller
  see the task. Missing and unreadable tasks give the same answer,
  `Initiatives:TASK_UNAVAILABLE`. Nothing is written to Tasks, so an existing task
  does not show a link back. A task is linked at most once per initiative, and an
  initiative has at most 500 links.
- **Read:** `GET /initiatives/:id/tasks` asks Tasks for the linked tasks the reader may
  see. Others are only counted, without id or title. Status, assignee and due date
  are never stored here and change only in Tasks.
- **Link back:** Tasks asks `MilestoneSourceAccess` whether the reader may open the
  milestone. An assignee who is not the owner or a member sees the source as unavailable.
- Unlinking removes only the reference held here. A task created from a milestone
  keeps its source in Tasks, so it still links back.
- Removing a milestone deletes its links in the same transaction. Its tasks stay,
  and their source then reads as unavailable. Archiving an initiative keeps links.
- While Tasks is disabled, initiatives and milestones stay usable without tasks.

`TasksModule` imports `InitiativesModule` to check sources. `InitiativesWorkModule`
therefore holds everything that calls Tasks, so the imports form no cycle. Commands
take the Initiatives lock first, then the Tasks and People locks.

## Progress and the summary draft

- `GET /initiatives/:id/tasks` also returns open, completed and overdue counts per
  milestone. They are counted on each request from the tasks Tasks lets the reader see,
  so two readers can get different numbers. Hidden tasks are in no count; the page
  states how many there are. Nothing is counted per person.
- Tasks decides what is overdue: open, and due before today in the workspace timezone,
  the same rule as the overdue filter of Daily Work. Overdue tasks also count as open.
- The workspace timezone comes from Booking, as in Tasks. Readers without Tasks get it too,
  so a milestone counts as late on the same day for everyone.
- `POST /copilot/initiatives/:id/progress-draft` drafts a summary. It belongs to
  `ai-copilot` and needs that app and read access to the initiative.
  1. Milestones and visible tasks become facts. At most 40 tasks are offered,
     overdue ones first.
  2. The model receives states, dates and counts, without names, titles or people.
     It answers with the numbers of up to eight facts. Any other answer drafts nothing.
  3. Everything is read again under the reader's permissions. If a chosen fact
     changed, the answer is `changed` instead of a draft.
  4. The page writes the sentences from the stored values, links every fact to its
     milestone or task, and states what is left out.
- The draft writes no record, audit entry or event. The person reads it and copies the
  text themselves. Without the assistant, all counts and lists still work.

## API

| Route                                                                   | Permission | Purpose                                                                  |
| ----------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------ |
| `GET /initiatives`                                                      | read       | `q`, `status`, `archived`, `page`, `pageSize`                            |
| `POST /initiatives`                                                     | manage     | Create                                                                   |
| `GET /initiatives/staff-options`                                        | manage     | Active staff to choose as owner or member                                |
| `GET /initiatives/:id`                                                  | read       | Detail with current names                                                |
| `PATCH /initiatives/:id`                                                | manage     | Replace the editable fields at a version                                 |
| `POST /initiatives/:id/{complete\|reopen\|archive\|restore}`            | manage     | Lifecycle at a version                                                   |
| `GET /initiatives/:id/history`                                          | read       | Newest first, with the people the entries mention                        |
| `POST /initiatives/:id/milestones`                                      | manage     | Add a milestone                                                          |
| `PATCH /initiatives/:id/milestones/:milestoneId`                        | manage     | Change name and target date                                              |
| `POST /initiatives/:id/milestones/order`                                | manage     | Set the order of all milestones                                          |
| `POST /initiatives/:id/milestones/:milestoneId/{reach\|reopen\|remove}` | manage     | Change state or remove                                                   |
| `GET /initiatives/:id/tasks`                                            | read       | Linked tasks the reader may see, counts per milestone, and hidden counts |
| `POST /copilot/initiatives/:id/progress-draft`                          | read       | Draft a summary (also needs the `ai-copilot` app); changes nothing       |
| `POST /initiatives/:id/milestones/:milestoneId/tasks`                   | manage     | Create a task (also needs `tasks.manage`)                                |
| `POST /initiatives/:id/milestones/:milestoneId/task-links`              | manage     | Link a visible task                                                      |
| `DELETE /initiatives/:id/task-links/:taskId`                            | manage     | Remove the link, not the task                                            |

## Web

The Backoffice serves `/initiatives`, `/initiatives/new` and
`/initiatives/:initiativeId` from `packages/web-features/src/modules/initiatives`.
Copy exists in English, German and Vietnamese; other locales fall back to English.
