# 349 — Validate one support function and ticket intake (HELP-01)

## Tracking and outcome

- Issue and parent/dependencies:
  [#349](https://github.com/Corely-AI/corely/issues/349), parent epic
  [EP-HELPDESK / #294](https://github.com/Corely-AI/corely/issues/294). HELP-02/03/04
  ([#350](350-helpdesk-queue-replies.md), [#351](351-helpdesk-response-targets.md),
  [#352](352-helpdesk-knowledge-drafts.md)) build on this slice and ship in the same
  change.
- Branch and intended PR base: `294-helpdesk-internal-support-queue` → `development`
  (created from `origin/development` at `b1a979ae8`). The four child tickets share one
  branch and one Draft PR because each later slice edits the files of the earlier one.
- Goal and acceptance criteria: employees submit an IT support ticket with a category,
  description and permitted files; requester and workspace come from trusted server
  context; tickets stay distinct from Tasks and authorization Requests; the requester
  sees only their own ticket and a safe status.
- The acceptance criterion **"attach observed ticket volume/problem" stays open**: no
  customer or pilot evidence was collected.
- Scope exclusions: HR and facilities functions, customer-facing support, email intake
  or email notifications, asset links, SLA contracts, business-hours calendars,
  escalation chains, satisfaction surveys, autonomous AI replies.

## Promotion gate

EP-HELPDESK is a conditional P2 epic. Implementation proceeds under the bounded
maintainer exception recorded in
[P2 promotion criteria](../products/corely/p2-promotion-criteria.md#ep-helpdesk--294).
REL-04 / [#334](https://github.com/Corely-AI/corely/issues/334) is still open. Demand
is **not validated**; the app ships with `defaultEnabled: false` and must be enabled
per tenant.

## Function decision

**IT support** is the one initial function. This is an assumption, not a finding:

- No ticket volume, response delay or workaround was measured for any function.
- IT was chosen over HR and facilities because its tickets need the least
  confidentiality machinery. HR tickets carry personnel reasons that AGENTS.md keeps
  out of operational and search contexts; supporting them would need per-category
  access rules this slice does not have.
- Categories are a closed set: access, hardware, software, network, other. The intake
  form asks employees not to include passwords.
- A responsible operator is not named. A tenant chooses who holds
  `helpdesk.queue.manage`.

## Reuse and plan

- Owner: the existing Issues module. A support ticket is a `crm.Issue` row with a
  non-null `supportCategory` and a workspace. Comments, attachments and activity reuse
  `IssueComment`, `IssueAttachment` and `IssueActivity`. No new table.
- Existing Issues behavior is preserved: the Issues repository filters
  `supportCategory: null`, so support tickets never appear in Issues lists, detail or
  service requests, and Issues records never appear in Helpdesk.
- Not reused: the Issues use cases. They authorize by `issues.*` permissions over a
  tenant and have no requester-only view, message visibility or version check, so
  Helpdesk has its own use cases over the same tables.
- Tasks and Requests stay separate records. A ticket can only reference them
  ([#350](350-helpdesk-queue-replies.md)).
- Migration `20261212090000_helpdesk_support_tickets` adds nullable columns and one
  index to `crm.Issue` and `visibility` (default `INTERNAL`) to `crm.IssueComment`.
- Authorization: `helpdesk.own.read`, `helpdesk.own.submit`, `helpdesk.queue.manage`
  through Identity `GetWorkspacePermissionsUseCase`, plus the app switch through
  Platform `TenantEntitlementService`, checked again inside each write transaction.
  `helpdesk.own.submit` is in the default staff allowlist; stored role grants are not
  backfilled.
- Files: up to five PNG or JPEG images of 5 MB, uploaded to a ticket that already
  exists and stored by the Documents owner as private files under a reserved id prefix
  that generic Documents APIs refuse. Uploading and opening need ticket access, not
  `documents.*` permissions. The existing Issues upload was not reused: it needs
  `documents.manage`, makes files public and accepts a client-supplied document id.
- Canonical design and API: [Helpdesk module](../backend/helpdesk.md).

## Verification

The results below cover all four tickets. Intake-specific tests: validation and trusted context,
requester privacy across users, workspaces and tenants, replayed submission, and the
existing Issues suites.

### Verification for the whole change

Checked on 12 December 2026 on Windows 11, on base `b1a979ae8`. Database tests and the
browser run used only disposable databases in a local Docker PostgreSQL 17 container,
migrated with `prisma migrate deploy`. No remote database was used.

| Check                                                                            | Result and limits                                                                                                                               |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Helpdesk API specs (`issues/__tests__/support-*.spec.ts`)                        | 5 files, 30 tests passed                                                                                                                        |
| `support-tickets.int.test.ts` on PostgreSQL                                      | 6 tests passed, including concurrent assignment, concurrent image uploads and the Issues regression                                             |
| `draft-support-reply.spec.ts`                                                    | 8 tests passed, with a scripted model                                                                                                           |
| Helpdesk web specs (`packages/web-features/src/modules/helpdesk`)                | 3 files, 26 tests passed                                                                                                                        |
| `playwright.helpdesk.config.ts` against the built web app, API and PostgreSQL    | 1 flow passed; image storage was replaced by a forced 503                                                                                       |
| `pnpm test:unit`                                                                 | 2,346 passed, 24 failed in 14 files, mostly 5-second timeouts with all CPU cores busy. The same 14 files then passed with 4 workers (109 tests) |
| API, `@corely/web` and `@corely/web-features` typecheck; ESLint on changed files | Passed, no ESLint errors                                                                                                                        |
| `node scripts/architecture-check.mjs`                                            | Passed                                                                                                                                          |
| `prisma migrate diff` after applying migrations                                  | No difference in the Issues tables; existing differences in cash-management tables only                                                         |
| `pnpm locales:check`                                                             | Fails with 7,420 missing keys in shared catalogs; none are Helpdesk keys                                                                        |
| `pnpm prompt:check`                                                              | Fails on existing files; also fails without this change. No Helpdesk file is listed                                                             |

Not run: a real image upload to object storage, a live model, `pnpm docs:check`, and a
screen reader pass.

### UI/UX evidence

From the browser run above, with synthetic people and tickets, in the dark theme:

- Employee, 390 px: [empty list](assets/294/phone-en-my-tickets-empty.png),
  [validation](assets/294/phone-en-new-ticket-validation.png),
  [filled form](assets/294/phone-en-new-ticket-filled.png),
  [failed image upload](assets/294/phone-en-ticket-image-failed.png),
  [ticket with reply](assets/294/phone-en-ticket-requester.png),
  [list](assets/294/phone-en-my-tickets.png).
- Agent, 1366 px: [queue](assets/294/desktop-en-queue.png),
  [internal note](assets/294/desktop-en-ticket-internal-note.png),
  [ticket](assets/294/desktop-en-ticket-agent.png),
  [report](assets/294/desktop-en-report.png).
- Agent, 390 px, German: [queue](assets/294/phone-de-queue.png).

Error text uses the shared `destructive` color, which has low contrast in the dark
theme across the Backoffice. It was not changed here.

## Remaining work

- Open: observed ticket volume and pilot evidence (#349 AC), and the REL-04 decision.
- Open: naming a responsible operator per tenant.
- Stored role grants are not backfilled; existing tenants grant the permissions
  themselves.

## Review follow-up, 13 December 2026

- Links, history and audit now commit together, with the ticket locked while enforcing
  the reference limit. A queue agent can remove an inaccessible link by its reference ID.
- Resolution totals use status history. Unsupported date ranges and oversized reports
  prompt the agent to change the dates.
- Draft replies recheck the published versions and both readers at send time. Submission
  and auth retries stay scoped to the originating workspace. Failed attachment attempts
  get a delayed cleanup job that preserves registered files.
- The Helpdesk Playwright flow exercised the upload failure, retry to a local GCS emulator,
  downloaded bytes and cross-user denial. It also checked keyboard insertion of a scripted
  draft and the report date and settings feedback. No live model or production storage was used.
- Review images use synthetic data in the dark theme. On a 390 px phone, see the
  [upload failure](assets/294/phone-en-ticket-image-failed.png) and
  [successful retry](assets/294/phone-en-ticket-image-uploaded.png). At 1366 px, see the agent's
  [draft in the composer](assets/294/desktop-en-ticket-draft-filled.png) and
  [invalid report dates](assets/294/desktop-en-report-invalid-period.png).
