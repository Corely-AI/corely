# CRM operational report and reviewed follow-ups

## Current implementation

`GET /crm/reports/operational` reads owned Deals and Activities through the CRM query port.
It requires authenticated, current account/workspace membership, CRM enablement and
`crm.reports.read`, `crm.deals.read`, `crm.activities.read`. Sales records remain tenant-wide;
the workspace supplies authority, rule scope and action provenance. No client tenant selector
or cross-module table query is introduced.

The server accepts an existing pipeline, optional owner ID and a half-open UTC range
`[from,to)` of at most 366 days. The report UI includes both selected UTC calendar days.
Created counts use createdAt. Won/lost counts require the corresponding current status and
outcome timestamp within the range. Win rate is won / (won + lost), or null without outcomes.
Current open stock and overdue OPEN TASK activities are a current snapshot, independent of
the date range. Only tasks linked to matching Deals count as overdue.

Amounts use current recorded Deal values. Currency codes are normalized to uppercase
three-letter buckets; invalid codes use a separate INVALID bucket. There is no FX conversion,
historical valuation or combined monetary total. Missing values are counted. A sum outside
the safe JavaScript integer range returns null with overflow=true, rather than a rounded sum.
Currency buckets cover the possible three-letter namespace plus the invalid bucket.

Aggregates run in a PostgreSQL repeatable-read transaction, without the list endpoint's row
cap. Open-stage counts use current stages. A ten-item queue contains the oldest matching
open Deals without a recorded activity for ten days and without an open TASK. An eleventh
match sets hasMoreInactive. Future-dated activity does not count as a past recorded activity,
but an open task of any due date suppresses another follow-up. This is a bounded work queue,
not a paginated activity-history or workspace-scale performance claim.

The response identifies the pipeline version, retrieval time and source digest. Pipeline
changes during the query return a conflict. The projection excludes Deal notes, activity
subjects/bodies, private calendar fields and mailbox content. Deal titles are untrusted data.

## Reviewed manual and assistant actions

Review prepares a TASK proposal without a write. It requires a currently open Deal in an
active pipeline, no open follow-up and a due date within the next year. The ten-minute proposal
contains the exact subject, due date, Deal title, source digest and expiry. HMAC binds it to
tenant, workspace, user and originating run. HTTP uses the manual run context.

Apply requires explicit confirmation, an unchanged signed proposal, current permissions,
current enablement and a fresh source. The Deal row is locked while rechecking its status,
version and activity revision, before delegating to the existing Activity command. Generic
transactional activity creation takes the compatible Deal link lock. Distinct competing
proposals cannot both create a task. Exact successful replay returns the same activity, while
current access is still checked before replay.

The source revision includes Deal fields and an activity metadata digest; it does not copy
activity bodies. Writes, owning audit/outbox and idempotent result persistence share the
existing transaction. There is no mail delivery, employee Tasks command or new assistant.

The CRM Copilot tools require explicit verified workspace/run context, current ai-copilot
enablement and the existing CRM AI setting, in addition to command permissions. The existing
stored-history approval continuation now accepts the CRM proposal type. A client decision
must match the same stored message, call, approval ID and unchanged proposal. The existing
SDK factory reauthorizes before execution and redacts operational tool records/observations.
The shared assistant renderer displays the exact task, source, due date and expiry without
rendering proof/digest JSON. System prompt v2 describes these tools while retaining v1.

This change does not claim that all legacy CRM assistant workflows or conversation telemetry
have been independently audited. Provider quality and live AI behavior were not tested.

## Opt-in won-deal rule

The fixed rule is stored through existing ext.kv with tenant/workspace scope and versioned
compare-and-set. Configuration requires `crm.automations.manage` plus Deal read and Activity
read/manage. Enabling or changing the rule requires an explicit reviewed confirmation; the
confirming user becomes its owner. The rule starts paused and can be paused again.

A new server-issued won event carries workspace, occurrence time, Deal/pipeline and version.
The existing API-hosted outbox consumer checks current rule approval, current owner's account,
membership, grants and CRM enablement. Events before approval, legacy facts lacking provenance,
future timestamps, stale Deal versions/status and existing open tasks do not create a task.
The subject combines the approved prefix and current Deal title, bounded to 300 characters.
The due date is the event occurrence plus 1–30 UTC days. It can already be overdue after a
delayed delivery; this preserves the approved timing rather than silently postponing it.

A stable Deal/version command key prevents duplicate effects across event deliveries and
rule revisions. Task creation, audit, applied fact and command result are transactional.
Audit failure rolls everything back so delivery can retry. Changes to the rule are rechecked
under its scope lock. No external message or general workflow builder is enabled.

The existing general Workflow engine was assessed: its execution tasks and queue/runtime
checkpoints are a separate owner from CRM activities. This slice extends the existing CRM
consumer and Activity command. Configurable workflows and dashboards remain outside this
implementation.

## Operation

No new table, schema, migration, worker deployment or provider credential is required.
Use the normal checked-in Prisma migration path for fresh installs/upgrades. Roll back the
application code independently; rule data can remain inert in extension storage. Pause a rule
before reverting consumers. Existing tasks remain available after pausing.

Review source and permission behavior with the isolated suites in
`services/api/src/modules/crm/__tests__`. Browser tests use synthetic local Docker data;
the ten-day queue and denied/error states use explicit response projections. Database suites
separately test actual queue aggregation and authorization. Manual report/review/apply and rule
configuration remain available without AI.
