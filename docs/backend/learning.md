# Learning: training paths

[LEARN-01 / #1055](https://github.com/Corely-AI/corely/issues/1055) under
[EP-LEARNING / #1054](https://github.com/Corely-AI/corely/issues/1054) adds the
`learning` domain module (product app "Corely Learning", runtime `appId`
`learning`). A training path is an ordered list of steps. Each step points at a
procedure published in Knowledge or at an approved web link. Implementation
proceeds under a bounded maintainer exception recorded in the
[Learning decision](../products/corely/learning.md). Customer demand is **not
validated** and the app ships `defaultEnabled: false`.

A path is **not** a course, a class, a test or a copy of a procedure. The
module holds no content, score, grade or competence rating, and the create and
update contracts reject unknown fields. Assignment and completion records are
[#1056](https://github.com/Corely-AI/corely/issues/1056) and are not built.

## Ownership and references

| Concern                     | Owner                                                                              | How Learning uses it                                                                            |
| --------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Training paths and steps    | Learning, `ext.kv` (moduleId `learning`)                                           | Owned here                                                                                      |
| Procedures and their text   | Knowledge (`knowledge/public` `PUBLISHED_PROCEDURE_CATALOG`)                       | A step stores `procedureId` only. Title and published version are read with the reader's access |
| Owner names                 | Identity (`USER_REPOSITORY_TOKEN`)                                                 | Display name of the path owner                                                                  |
| Permissions, app enablement | Identity (`GetWorkspacePermissionsUseCase`), Platform (`TenantEntitlementService`) | Server-side authorization on every request                                                      |
| Audit                       | `AUDIT_PORT` (`@corely/kernel`)                                                    | Written in the same transaction as state                                                        |

No Prisma schema, table or migration is added. Storage follows the
[persistence strategy](../architecture/DATABASE_PERSISTENCE_STRATEGY.md) for
small modules. No outbox event is emitted by this slice.

### Change to Knowledge

Knowledge gains a public port, `PublishedProcedureCatalog`, with
`searchPublished(query, ctx)` and `summarizePublished(ids, ctx, tx?)`. Both
return a procedure's id, title and published version only for procedures that
are published, not archived and readable by the caller. A caller without
Knowledge access gets an empty result from `summarizePublished`. No Knowledge
record, route or rule changes.

## Storage (`ext.kv`, moduleId `learning`)

| Scope                    | Key                                     | Value                                                               |
| ------------------------ | --------------------------------------- | ------------------------------------------------------------------- |
| `workspace:<id>:paths`   | path id                                 | `TrainingPath` (name, description, owner, status, steps, `version`) |
| `workspace:<id>:replays` | hash of acting user and idempotency key | request fingerprint and the id of the path the command returned     |

Every write takes a transaction-scoped advisory lock for the tenant and
workspace, so versions, the path limit and replays are checked under one
writer.

## Rules

- A path is `draft`, `published` or `archived`. Publishing needs at least one
  step. Archiving is final: an archived path is kept and cannot be changed,
  published or restored.
- A step keeps its id for the life of the path. Its target cannot change under
  the same id. Only a link's title may be edited. To point elsewhere, remove
  the step and add a new one. #1056 relies on this to tie a completion to one
  target.
- A path cannot contain the same procedure or the same link twice.
- A procedure can be added only when it is published and the acting training
  owner can read it in Knowledge. Publishing a path checks every procedure step
  again.
- A link must be `http` or `https` and carry no credentials.
- The creator owns the path. Ownership stays where it is or moves to the
  training owner who is making the change. Learning lists no members.
- Limits: 500 paths per workspace, 40 steps per path.
- Every command needs an `Idempotency-Key`. A repeated command returns the
  first result. The same key with different input is refused. Updates carry the
  `version` they were based on.

### What a reader sees

A member with `learning.paths.read` sees published paths only. Drafts and
archived paths answer 404 for them. A procedure step shows its title and
published version only when the reader can open that procedure in Knowledge.
Otherwise the step is marked unavailable and nothing from the procedure is
returned. This also covers a procedure that was archived after the path was
published. The path is not changed by that.

Knowledge does not have to be enabled for Learning to work. Without it,
procedure steps show as unavailable and new ones cannot be added. Links work.

## Permissions

| Key                     | Grants                                       | Default roles                         |
| ----------------------- | -------------------------------------------- | ------------------------------------- |
| `learning.paths.read`   | See published training paths                 | Owner, admin, staff, read-only        |
| `learning.paths.manage` | Build, publish and archive paths (sensitive) | Owner and admin. Grant it explicitly. |

The app must be enabled for the tenant (`app.learning.enabled`). Menu
visibility and route guards are not the authorization; the API checks both on
every request.

## Routes

All routes need an authenticated member and the `X-Workspace-Id` header.

| Route                                  | Permission | Purpose                                            |
| -------------------------------------- | ---------- | -------------------------------------------------- |
| `GET /learning/paths`                  | read       | Search, filter by status, page                     |
| `POST /learning/paths`                 | manage     | Create a draft                                     |
| `GET /learning/paths/:pathId`          | read       | Path with resolved steps                           |
| `PATCH /learning/paths/:pathId`        | manage     | Replace name, description, owner and steps         |
| `POST /learning/paths/:pathId/publish` | manage     | Publish a draft                                    |
| `POST /learning/paths/:pathId/archive` | manage     | Archive                                            |
| `GET /learning/procedure-options`      | manage     | Published procedures the caller can read, by title |

Web routes: `/learning/paths`, `/learning/paths/new`,
`/learning/paths/:pathId` and `/learning/paths/:pathId/edit`.

## Errors

| Code                               | Status | Meaning                                                   |
| ---------------------------------- | ------ | --------------------------------------------------------- |
| `Learning:STALE_VERSION`           | 409    | The path changed since it was loaded                      |
| `Learning:IDEMPOTENCY_KEY_REUSED`  | 409    | The key was used with different input                     |
| `Learning:PATH_ARCHIVED`           | 409    | The path is archived                                      |
| `Learning:PATH_NOT_DRAFT`          | 409    | Only a draft can be published                             |
| `Learning:PATH_NEEDS_STEP`         | 400    | A published path needs at least one step                  |
| `Learning:DUPLICATE_STEP`          | 400    | The same procedure or link appears twice                  |
| `Learning:STEP_NOT_FOUND`          | 400    | A step id is not part of this path                        |
| `Learning:STEP_CHANGED`            | 400    | A step's target was changed under the same id             |
| `Learning:PROCEDURE_NOT_PUBLISHED` | 400    | A procedure is not published or not readable by the owner |
| `Learning:OWNER_NOT_ALLOWED`       | 400    | Ownership can only stay or move to the acting user        |
| `Learning:PATH_LIMIT_REACHED`      | 400    | The workspace has 500 paths                               |

## Audit

`learning.path.created`, `learning.path.updated`, `learning.path.published`
and `learning.path.archived` on entity type `TrainingPath`. Metadata holds the
workspace id, version, status, step count and the names of changed fields. It
holds no name, description, link or procedure title. A failed audit write rolls
the command back.

## Not implemented

Assignment, completion, attestation, reviewers, reminders and follow-up tasks
(#1056). Overviews, re-attestation after a procedure is republished, assistant
tools and export (#1057). There is no restore for archived paths, no sharing of
paths between workspaces and no notification when a path changes.

## Tests

- `services/api/src/modules/learning/__tests__`: domain rules, access and
  default grants, and an integration suite against PostgreSQL. The integration
  suite runs only when `LEARNING_TEST_DATABASE_URL` names a disposable
  `learning_test_*` database.
- `packages/web-features/src/modules/learning/*.spec.tsx`: list, detail and
  editor states.
- `apps/e2e/playwright.learning.config.ts`: owner, reader and refused member
  in a browser against a running API.
