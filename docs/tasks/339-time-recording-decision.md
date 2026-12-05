# 339 — Choose the first time-recording use case and integration

## Tracking and outcome

- Issue: [TIME-01 / #339](https://github.com/Corely-AI/corely/issues/339).
  Parent: [EP-TIME / #291](https://github.com/Corely-AI/corely/issues/291).
  Hard prerequisites [STR-01 / #298](https://github.com/Corely-AI/corely/issues/298) and
  [PEOPLE-01 / #305](https://github.com/Corely-AI/corely/issues/305) are closed.
- Branch `339-time-recording-decision` targets the epic branch `291-corely-time`,
  which was cut from `development` at `ba1e4c5dd`.
- Goal: pick one time-recording use case and one existing provider before any native
  development, and fix the record authority, timezone, provenance and visibility rules
  that [TIME-02 / #340](https://github.com/Corely-AI/corely/issues/340) and
  [TIME-03 / #341](https://github.com/Corely-AI/corely/issues/341) implement.
- Exclusions: payroll, wage calculation, statutory-compliance claims, passive
  monitoring, productivity scoring and inference of worked time from shifts,
  appointments, task status, screens or messages.

## Promotion status

On 2026-12-05 the maintainer explicitly directed implementation of EP-TIME and its
three children on the epic branch. This follows the precedent recorded in
[353 — invoice lifecycle](353-invoice-lifecycle.md): it is a bounded implementation
decision, not pilot evidence. [REL-04 / #334](https://github.com/Corely-AI/corely/issues/334)
remains open and still owns the customer-evidence part of promotion. No recurring
customer problem, baseline comparison, commercial stage or recipient review was supplied
with the direction. Those checklist items in the
[promotion criteria](../products/corely/p2-promotion-criteria.md#ep-time--291) stay open.

## Decision 1 — working-time recording, not project timesheets

Corely Time records **actual working time of staff members**: when an employee
started and stopped work and when they took breaks. Its downstream recipient is an
external payroll or accounting process that receives approved monthly totals.

Project timesheets are not part of this epic:

- Invoices already owns billable project time for solo invoicing
  ([#572](572-project-time-invoicing.md)). That flow stays unchanged and is not linked
  to working-time records. Working time is never billable time, and billable time is
  never imported as worked time.
- The epic and its children describe breaks, corrections and a payroll/accounting
  export. Those are working-time concepts.

## Decision 2 — integrate first with Clockify, read-only

The first source is a **Clockify** workspace, imported read-only. Corely does not
record clock-in/clock-out natively in this slice and never writes back to Clockify.

Why Clockify:

| Need             | What the public v1 API documents                                                                                                                                                           |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Access           | REST API at `https://api.clockify.me/api/v1`, authenticated with an `X-Api-Key` header generated in a user's profile. Regional hosts exist, including `euc1` for Germany.                  |
| Cost             | API access exists on the free plan.                                                                                                                                                        |
| Identity         | `GET /workspaces/{workspaceId}/users` lists members with a stable `id`, `email`, `name` and `status`.                                                                                      |
| Entries          | `GET /workspaces/{workspaceId}/user/{userId}/time-entries` returns entries with a stable `id`, `userId` and `timeInterval` (`start`, `end`, `duration`). Times use `yyyy-MM-ddThh:mm:ssZ`. |
| Breaks           | Entries carry `type`; `REGULAR` and `BREAK` are created by users. `HOLIDAY` and `TIME_OFF` can also appear.                                                                                |
| Change detection | Webhooks exist for new, updated, deleted, split and restored entries. This slice polls instead (see below).                                                                                |
| Limits           | API keys are rate limited per workspace: 30 requests/hour on the free plan, 20/s on paid plans.                                                                                            |

Sources: [Clockify API v1](https://docs.clockify.me/), third-party mirrors of the
time-entry reference ([apis.io](https://apis.io/apis/clockify/clockify-time-entry-api/)),
and a [forum report](https://forum.clockify.me/t/how-to-run-the-timer-in-break-mode/3300)
that break-mode timers appear with `type: "BREAK"`. The time-entry section of the official
reference could not be read in full during discovery. TIME-02 must confirm the entry
shape, the error codes for a revoked key and whether a workspace admin key can read
other members' entries. The live proof below is the gate for that.

Alternatives considered:

- **Personio attendances** suit German working-time recording, but API access requires
  a paid Personio subscription and partner credentials. That makes synthetic proof
  harder for a first pilot.
- **Toggl Track** is project-timer oriented and has no first-class break type.
- **Native clock-in/out** would duplicate an established provider before any evidence
  that teams lack one. It stays a possible later alternative and needs its own
  reviewed rules.

### Connection and secrets

Reuse the Integrations module: a workspace `IntegrationConnection` of kind `clockify`
with `api_key` authentication holds the encrypted key; `config` holds the Clockify
workspace ID and regional host. Adding the kind needs an additive enum migration in
`platform.IntegrationKind` and the matching contracts enum. No other table is
created: time records use extension storage, as Invoices time did.

### Sync

- A manager with the source-management permission runs **Sync now**, optionally
  followed by a scheduled runner in the API background module.
- Each sync reads linked staff members only, for a bounded window (default: the
  current and previous month), page by page. On the free plan the 30 requests/hour
  limit makes larger windows or many members slow, so the UI shows that a sync is
  partial and when it last completed.
- Imports are idempotent on `(workspace, provider, provider entry id)`. A replayed
  page creates nothing new. A changed provider entry produces a new **source revision**
  of the same record; the previous revision stays in history.
- An entry missing from a re-read window is marked **removed at source**. It stays in
  history and leaves totals.
- 401/403 marks the connection `INVALID`, stops syncing and keeps every imported record.
  Freshness shows the last successful sync and the last error.

## Decision 3 — record authority, timezone, provenance and visibility

### Authority

| Fact                                        | Authority                                                             |
| ------------------------------------------- | --------------------------------------------------------------------- |
| Raw interval, type and description of entry | Clockify (imported revisions are never edited in place)               |
| Staff member ↔ Clockify user link           | Corely, set explicitly by an authorized manager (no automatic match)  |
| Corrections and their decisions             | Corely, as an append-only overlay on the imported revision            |
| Effective record                            | Derived: latest source revision with the approved corrections applied |
| Period review state and exports (TIME-03)   | Corely                                                                |

A correction can adjust start, end or type, add a missing interval, or void an entry.
Approval keeps the original value, the requester, the reviewer, both timestamps, the
reason and the decision note. Rejection keeps the request and changes nothing. If the
provider later changes an entry that has an approved correction, the correction remains
applied and the record is flagged for review instead of being silently replaced.

### Time and duration rules

- Store instants in UTC. Duration is `end − start` in absolute seconds, so DST changes
  never stretch or shrink an interval.
- The **work date** is the local date of `start` in the workspace timezone. An interval
  that crosses midnight belongs to the start date and is shown as crossing midnight.
- An entry without `end` is **running**. It is shown but excluded from totals and
  cannot be approved.
- `end ≤ start` is **invalid**. It is kept with that flag and excluded from totals.
- Two `REGULAR` intervals of the same member that overlap are both flagged
  **overlapping**. So is a `BREAK` that falls outside every working interval. Flags never
  change data; corrections resolve them.
- Worked time sums effective `REGULAR` intervals. Break time sums `BREAK` intervals
  separately. `HOLIDAY` and `TIME_OFF` are shown as imported and counted in neither total.
  People absences remain the authority for leave.

### Provenance

Every record keeps the provider, connection ID, Clockify workspace ID, entry ID, user ID,
the source revision hash and the time it was first and last seen. Corrected values show
both the original and the effective value.

### Visibility and permissions

- An employee sees only their own records, flags and correction history, and requests
  corrections for their own records.
- Reviewers with a time-review permission see records of the workspace's staff and decide
  corrections. They cannot approve their own correction request.
- Source management (connection, links, sync) and export are separate permissions.
- Correction reasons are visible to the requester and reviewers only. They never appear in
  operational views such as Daily Work, schedules or availability.
- Backend use cases enforce every permission. Menu visibility is not authorization.
- No AI path ships in this slice. A later AI helper may only draft a correction from notes
  the employee wrote, for the employee to confirm.

## Ownership

A new small API domain module `time` owns working-time records, corrections, periods and
exports. It is not part of People (directory, absence, availability) or Invoices (billable
project time). It reads staff through the People public interface and the connection through
an Integrations port. The runtime `appId` is `time`; its entitlement defaults to disabled,
because the epic is still conditional.

## Live provider proof (open)

Discovery had no Clockify account, and none was created on the maintainer's behalf. The
written decision above is complete; the **proof of access with synthetic data is still open**.
TIME-02 added the read-only command `pnpm --filter @corely/api time:clockify-proof`; see
[Working time](../backend/working-time.md#live-provider-proof) for its environment variables
and output. A maintainer should run it with a free Clockify workspace containing two synthetic
members, regular and break entries, a running timer, an entry across midnight and one edited
after first sync, and then revoke the key. Record the result here. Until then, Clockify support
is fixture-tested, not verified against the live service.

## Verification

| Command or manual check                                    | Result and limits                                                          |
| ---------------------------------------------------------- | -------------------------------------------------------------------------- |
| Static review of Integrations, People, Invoices time, docs | Owners and reuse candidates recorded above. No application tests were run. |
| Clockify public API reference and mirrors                  | Read 2026-12-05. Time-entry section of the official page not fully read.   |
| Live Clockify proof                                        | Not run: no account or synthetic workspace available.                      |
| `pnpm exec prettier --check` on the changed Markdown files | See the PR.                                                                |

## UI/UX evidence

Not applicable: this ticket changes documentation only.

## Impact and remaining work

- TIME-02 implements the connection kind, Clockify client, staff links, sync,
  employee records and corrections.
- TIME-03 implements period review and the traceable export.
- Open: REL-04 customer evidence, live Clockify proof, and review of the export schema with
  an actual payroll or accounting recipient.
