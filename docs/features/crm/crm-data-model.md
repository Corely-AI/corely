# CRM record ownership and migration plan

Corely CRM shares the existing tenant and workspace identity system. Its application manifest
uses `crm` and depends on Customers' `parties` app. The Backoffice is the normal entry point.
The [tenant and workspace architecture](../../architecture/connected-apps.md) and
[Customers and CRM guide](../../backend/customers-and-crm.md) document existing scope and access.

## Current owners

| Owner                     | Records and fields                                                                                                                                                                                             | Identity and scope                                                                                                                                                                              |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Party / Customers         | Party kind, names, lifecycle, roles, channels, contact points, addresses, business identifiers, canonical relationships                                                                                        | Party ID in the tenant. Keep an existing Party's identity and roles under Party commands.                                                                                                       |
| CRM                       | Lead source, qualification and captured contact snapshots; Deal Party link, sales amounts in minor units, currency, owner, close estimate and stage; stage transitions, activities, account profile, sequences | Use the existing tenant-scoped IDs. The Deal schema has a primary Party link (`partyId`) and a nullable company Party link (`companyId`). Resolve both Party IDs in the tenant during creation. |
| CRM Mail and Integrations | Connected mailbox state, normalized threads/messages, provider capabilities and credentials                                                                                                                    | Tenant or workspace as defined by the particular connector. Never return credentials or unshared content in a CRM result.                                                                       |
| Tasks                     | Employee task assignment, due date, completion and linked context                                                                                                                                              | Workspace task. CRM Activity remains the sales follow-up owner. Link a task only when callers need the employee workflow and the owning interface can authorize it.                             |
| Documents                 | Uploads, document and file IDs, links and download authorization                                                                                                                                               | Link an already-authorized CRM record to the document ID. Fetch documents through the owning interface.                                                                                         |
| Notifications             | Inbox notifications, resource links, deduplication keys, recipient delivery records and read state                                                                                                             | Resolve the tenant and workspace for each notification and check the intended recipient. Confirm recipient access and delivery policy before adding CRM alerts.                                 |
| Customization             | Field definitions, layouts and entity-level extension values                                                                                                                                                   | Use the registered entity type and authoritative tenant/workspace scope. Add type, filter, field and layout policies in the owner.                                                              |
| Identity and Platform     | Users, roles, tenant and workspace membership, installations and entitlement overrides                                                                                                                         | Preserve independent tenant, workspace, role and app decisions.                                                                                                                                 |
| Background and Workflows  | Outbox leases, job retries, workflow runs and execution                                                                                                                                                        | Use trusted persisted scope and revalidate the command/event's permissions where required.                                                                                                      |
| AI Copilot                | Threads, messages, runs, tool execution and approval state. CRM owns Deal insights snapshots and any resulting sales records.                                                                                  | Use the authorized tenant, workspace and actor when retrieving sources and again when applying a proposal. Obtain confirmation for sensitive changes.                                           |

The [CRM Prisma schema](../../../packages/data/prisma/schema/45_party_crm.prisma) contains both
Party and CRM tables in the CRM bucket. Sharing a schema preserves separate module ownership.
The CRM account profile can extend sales data on a Party. It does not own another canonical
name, address or contact list. Existing Lead input can remain a snapshot before conversion.

At the baseline, Lead conversion records the selected company in audit and outbox payloads.
The Deal creation contract, `CreateDealUseCase`, `DealAggregate` and the Prisma Deal adapter omit
`companyId`. For [#616](https://github.com/Corely-AI/corely/issues/616), pass the selected company
from conversion through the Deal creation contract and use case into the aggregate. The adapter
must write and reload the existing nullable `Deal.companyId` field.

[Notifications](../../../services/api/src/modules/notifications/public/index.ts) publishes in-app
alerts through the existing notification and recipient records. For future CRM alerts in
[#627](https://github.com/Corely-AI/corely/issues/627), review the workspace, recipients and delivery
policy. The current model already stores alerts and read state. Design any additional durable
notification state in the owning module before proposing a migration.

[AI Copilot](../../ai/ai-copilot.md) owns its execution records. In #627, apply proposals through the
owning use case after current permissions and record state are checked. Sensitive changes and
external messages require authorized confirmation. Evaluate any new persistent CRM proposal or
report fields when the feature's storage requirements are defined.

## Additive designs to validate

- **Pipelines.** Preserve existing stage identifiers and create one seeded default pipeline per
  tenant using saved stages where present. Add a nullable pipeline link to Deal during transition.
  Tenant-first uniqueness should bind stage IDs to their pipeline and allow inherited default IDs.
  Add stage and position query indexes from actual query plans. Existing clients without a pipeline
  selector continue to use their prior behavior. After a repeatable backfill and orphan report,
  validate constraints. Retire a stage with active deals through a validated destination. Use
  conditional updates for version, stage, status and order; commit history, audit and outbox
  together.
- **Views and favorites.** CRM owns versioned query preferences and stable field IDs. Use scoped
  extension storage for low-volume preferences. A user preference is identified by tenant,
  workspace, owner, record type and stable key. A workspace-shared view needs its own visibility,
  edit permission, owner lifecycle and per-request field validation. Validate relational storage
  if usage or indexing exceeds the extension policy.
- **Associations.** Party continues to own person-to-organization links. CRM owns sales-specific
  links from leads and deals by Party ID and role. Use extension link storage only where
  volume and transaction requirements fit. Verify both tenant scopes and prevent duplicate links.
  Keep referential history when records are archived. Use owning-module ports for dependent merges.
- **Imports and exports.** API-hosted jobs keep tenant, workspace, actor, job version,
  idempotency key and lifecycle. Keep uploaded files and generated downloads in Documents.
  Use a unique row identifier within an import, deterministic replay rules and bounded row errors.
  Verify scope, field visibility and consent again at execution and retrieval. Define retention
  before retaining personal data or raw files.
- **Custom objects.** Use the [persistence policy](../../architecture/DATABASE_PERSISTENCE_STRATEGY.md)
  to choose a design after query, throughput, referential integrity and authorization constraints
  are specified. Preserve existing Customization APIs and avoid runtime schema per tenant.
  A reviewed design is a prerequisite for implementing dynamic objects, relations and layout rules.

## Upgrade and recovery

Apply checked-in additive migrations to disposable Docker PostgreSQL before opening a PR that
changes schema. Exercise fresh and upgraded data, dual reads if required, and stable contracts
for old and new clients. Record the backup and restore plan and rehearse it against synthetic
existing deals. A rollback to a compatible application revision should keep historical records and
additive columns. For a destructive follow-up, require a separate reviewed retirement decision
after the older client and rollback window are closed.

The provisioning work in [#612](https://github.com/Corely-AI/corely/issues/612) uses existing
installation and entitlement rows. It requires no CRM schema change or backfill. CRM access for
older organizations follows the stored policy.
