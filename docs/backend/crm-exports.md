# CRM CSV exports

CRM exports use existing Party sales identities, Leads, Deals, private Documents and the
API-hosted outbox runtime. They add no table, schema, customer directory or separate worker.

## Requesting a file

Choose **Export CSV** in People, Companies, Leads or a Deal table. The current query exports
all matching records, including subsequent pages, up to 1,000 records and 2 MB. Select approved
fields explicitly. The Exports page can also request an unfiltered record query; its default
Deal query uses the default pipeline.

People and Companies support their current name/search and archive filters. Lead List exports
use the selected status. Lead Board exports include Disqualified and Converted only when
**Show closed leads** is on. Deals support the existing pipeline, filters and stable sort.
The server resolves the scope and expected version of any selected Deal saved view.
Changing or removing that view requires a new export request.

Files use UTF-8 with a BOM, comma delimiters, quoted cells and CRLF record separators.
Spreadsheet formula prefixes are escaped. Empty values remain blank, zero remains zero,
and Deal amounts use major currency units with two decimals. Stable field IDs form the header,
including `recordId` and `amount`, which are compatible with import mapping.

Only the fields in the shared export contract are available. Party financial identifiers,
private personnel data, free-form notes, custom attributes and provider payloads are excluded.
Deal contact/company IDs additionally require Party read access.

## Access and lifecycle

Every request needs `crm.exports.manage` and `crm.deals.read`. People/Companies and Deal
relationship IDs also need `party.customers.read`. The current account, tenant membership,
workspace access, CRM enablement and relevant permissions are rechecked when enqueueing,
executing and downloading. A queued event does not carry reusable role authority.

Jobs belong to their initiating user and workspace. Business records keep their existing tenant
ownership and owning query rules. Jobs contain the query, artifact references and fingerprints;
CSV rows are not stored in job metadata. Downloads use the authenticated export endpoint.
Generic document routes deny the restricted tabular prefix, and no signed/public file URL is returned.

The worker serializes each job generation under its owning repository lock. Completion,
audit and its lifecycle fact commit together. A failed storage/database/outbox operation leaves
the generation retryable; an earlier staged file is removed before another attempt. The original
expiration reservation can clean up a staged object after a rolled-back completion.

Download reruns the authorized query and compares its result fingerprint, then verifies the
private file checksum and current job generation. Changed results block the file until retry.
This is a fresh bounded query check, not a claim of a globally linearizable record snapshot.

A stalled queued job can be retried after 30 seconds; blocked work can be retried when its
cause permits. Each retry advances the generation, so earlier deliveries cannot complete it.
After 20 generations, create another job. A changed saved-view version requires a new request.
A user can retain at most 20 active exports per workspace, including ready files. Removing a
file immediately disables download and queues private artifact cleanup. If record/field access
is revoked while base export access remains, the owner sees only a redacted job and can still
remove its private file. Hidden query text, fields and counts are not returned; execution,
retry and download retain their stronger current-record checks.

The 24-hour deadline never extends on retry. Expired metadata is redacted on read, even while
background delivery is paused. The expiration handler tombstones the query/references and
purges registered and staged private objects; physical deletion depends on that runtime
processing its retryable delivery. Active IDs and recent history have separate bounded indexes.

## HTTP and background contracts

| Endpoint                            | Behavior                                                  |
| ----------------------------------- | --------------------------------------------------------- |
| `GET /crm/exports/metadata/:object` | Current authorized field choices and bounds               |
| `POST /crm/exports`                 | Strict query plus idempotency key; queue a private export |
| `GET /crm/exports`                  | Initiator/workspace job history, retaining active jobs    |
| `GET /crm/exports/:id`              | Current job and logically expired/redacted state          |
| `POST /crm/exports/:id/resume`      | Idempotent retry of eligible work                         |
| `POST /crm/exports/:id/cancel`      | Idempotent removal and cleanup scheduling                 |
| `GET /crm/exports/:id/download`     | Fresh authorization/result check and attachment response  |

Registered work deliveries are `crm.export.requested`, `crm.export.expire` and
`crm.export.cleanup`. Created, retried, completed, canceled, blocked, expired and downloaded
facts have strict payload validation and acknowledgement handlers. These facts do not implicitly
send messages or execute a workflow.

## Verification limits

See [ticket evidence](../tasks/623-crm-csv-export.md). The guarded browser-test driver executes
one exact fixture job against the disposable local database. It proves the owning use case,
not scheduler leases, multiple runtime instances, provider delivery or large-workspace scale.
No schema migration or remote database change is part of this ticket.
