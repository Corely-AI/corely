# CRM installation and recovery

CRM runs in the existing Backoffice and modular API. PostgreSQL, private document storage,
API-hosted background execution, shared identity and current workspace context remain their
existing owners. Optional mailbox/calendar credentials and AI are unnecessary for manual CRM.

## Local installation and upgrade rehearsal

Use the repository's [Docker guide](../devops/DOCKER.md) and checked-in Prisma migrations.
Create a new disposable PostgreSQL database for each rehearsal. Set `NODE_ENV=test` and a
local `DATABASE_URL` explicitly before invoking:

```powershell
pnpm --filter @corely/data exec prisma migrate deploy
pnpm --filter @corely/data exec prisma migrate status
```

Generate/build packages using the repository scripts, then start the task-owned API and
Backoffice against that database. Use synthetic authenticated users and grant CRM explicitly.
Exercise Party-backed People/Companies, Deals, Activities and the flows relevant to the change.

For a previous checkpoint, copy the checked-in schema folder and the migration prefix into a
task directory with its own Prisma config. Deploy that prefix to a second empty local database.
Seed checkpoint-compatible fixtures, deploy the complete migration chain and verify the same
IDs, money, links and permissions through current application APIs. Do not start the new
application for business writes before its required migrations: the current generated client
requires the Party merge columns added by the thirteenth migration.

The #628 rehearsal applied all 13 migrations to a fresh database. A second rehearsal deployed
the first 12, created a synthetic authenticated tenant/workspace through the existing test
harness, and upgraded successfully. A stronger legacy-record rehearsal used checkpoint-compatible
test SQL inserts for Party, Account, Deal, Lead, Activity, Sequence and its step before migration 13. After upgrade, authorized HTTP reads preserved those IDs, the Deal's 12345-cent EUR amount,
its Party link, the Activity's Deal link and the Sequence step. These SQL inserts are disposable
test fixtures, not a production import path or schema modification.

No new migration is introduced by this hardening change. Remote migrations and releases follow
the separate release workflow.

## Backup and restore

Quiesce writes and background deliveries for an operational recovery, retain the previous
application artifact and configuration, and take a PostgreSQL backup plus the corresponding
private document objects. Keep credentials and object access settings outside source control.
A database backup alone does not back up document bytes or external providers.

For a local rehearsal, target only the disposable database and restore into a different empty
database, using the PostgreSQL tools supplied with the local container:

```sh
pg_dump -U USER -d SOURCE_DB -Fc -f /tmp/crm-rehearsal.dump
pg_restore -U USER -d EMPTY_RESTORE_DB --no-owner --exit-on-error /tmp/crm-rehearsal.dump
```

Verify migration completion, counts and application reads before directing any traffic to the
restored target. The #628 database-only rehearsal restored the upgraded synthetic database into
a third new database. Account, Deal amount and linked Activity reads passed through the API.
Document object recovery, production-sized restore time, managed-service policies and remote
provider reconciliation were not rehearsed by this change.

Prefer restoring a compatible snapshot into a separate database over manually reversing schema
DDL. Revalidate application compatibility and credentials before switching targets.

## Generic communication callback recovery

Authenticated generic callbacks now persist their webhook event, Activity status, audit,
redacted status fact and command result in one existing transactional command. A per-Activity
row lock serializes matching messages. Exact command retries produce one effect. A failed
Activity write, outbox append or audit append rolls back the event as well, allowing retry.

The provider's event timestamp determines precedence. Older events remain recorded but cannot
replace newer status. Equal timestamps use deterministic precedence:
LOGGED, DRAFT, QUEUED, SENT, DELIVERED, READ, FAILED. A later timestamp remains authoritative,
including a later failure. The status fact contains Activity ID, provider, status and timestamp;
it omits message content and raw provider payload. The existing private webhook-event record
retains its provider payload.

Callbacks that arrive before a matching Activity retain the legacy event-only behavior; this
change does not introduce a delayed association worker. Previously partially committed events
are not silently rewritten. Inspect affected provider/message IDs and current provider state
through an authorized reconciliation procedure before replaying or correcting historical data.
Private mailbox send receipts have their own reconciliation policy. Do not resend an external
message merely because a callback failed.

Legacy Account creation, credential CRUD and older sequence writes have separate historical
transaction/audit behavior. This change does not certify every legacy command.

## Evidence and limits

See [#628 verification](../tasks/628-crm-hardening-completion.md). Bounded local tests verify
report aggregation above 100 records and export paging at the 1000-row cap, with overflow
rejected before artifact creation. They are correctness checks, not throughput, concurrency
capacity, production latency, backup RTO/RPO or a full accessibility certification.
