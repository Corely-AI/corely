# CRM configurable records — design for review

Status: proposed design and source review for #625; no dynamic object runtime is implemented.
This document is a reviewable design, not an approval to introduce tables, schemas, record types,
relations or a layout builder.

## Existing owners and current extension

Party owns People and Companies. CRM owns Leads, Deals, Activities, pipelines and Deal views.
Customization owns typed field definitions and layouts; platform custom attributes owns values
and query indexes. Existing Documents, identity/workspace membership, audit, outbox, import/export,
search and Copilot owners remain authoritative.

The typed-field implementation reuses Party metadata for both identity kinds and distinct
`crm_lead`/`crm_deal` entity-type keys for CRM-owned records. Those keys are metadata discriminators
in existing storage, not new product apps or database schemas. Record permissions govern CRM
value access and editing. Tenant Customization permissions govern definition/layout administration.

## Proposed configurable-object boundary

A future object definition would describe a stable opaque ID, tenant/workspace visibility policy,
display name, plural label, allowed scalar fields, archive state and schema version. Display names
and user-provided slugs never select database tables, columns, SQL or a module owner.

Use bounded extension storage only after a measured size/query review. Reuse shared metadata
validation and platform entity links rather than duplicating Party, employee, booking or billing
records. A higher-volume persistence design needs a separate reviewed decision under the current
persistence strategy. Catalog entries do not authorize any of these additions.

## Authorization and relationships

Every definition, record and link needs trusted tenant and workspace authority resolved from the
authenticated session. Definition administration, object read, record create/update/archive,
field visibility, relation visibility, export and AI access are distinct permissions. Default
access is deny until that object's policy is explicit; app/menu visibility never grants backend
access. A cross-workspace relation requires an explicit reviewed policy and grants at both ends.

Resolve each relation through its existing owner before revealing labels or traversing links.
Forbid arbitrary entity-type strings and client URLs at public boundaries. Start with one bounded
relation hop and a maximum count; prevent cycles in operations that require an acyclic graph.
Archival retains reference integrity and neutral unavailable labels. Deletion behavior must be
explicitly reviewed for every owned relationship. Private employee data is not a generic CRM field.

## Versioning, querying and migration

Keep opaque field IDs immutable. Label changes are metadata updates; type/key changes require a
new field and an explicit conversion plan. Required fields on existing records need a validated
default or a resumable backfill before enforcing the new invariant. Preserve original values and
conversion failures until the backfill is reviewed. Do not silently cast or discard values.

Use expected schema/record versions, bounded transactional commands, idempotency, audit and
outbox facts. Every retry reauthorizes the actor and revalidates current metadata. Query operators,
sorts and projections come from typed allowlists. Index building must be checkpointed, bounded and
versioned; advertise indexed filters only after completeness is known. A metadata toggle is not
proof that historical rows were indexed.

## Layouts and integrations

Reuse list/detail CRUD primitives, shared controls/tokens, supported locales and existing surface
routes. Layout definitions are declarative allowlisted sections/field IDs with a safe default
layout; they cannot contain scripts, executable expressions or arbitrary HTML. Layout changes
cannot reveal unauthorized fields. Validate archived/missing fields in saved views and layouts.

Integrations, import/export, search, report and AI adapters must request authorized projections
through the owning API. Imported metadata is data, never an instruction. Sensitive proposed
changes retain deterministic validation and explicit authorized apply.

## Review findings and entry criteria

The inspected generic metadata APIs previously used authentication alone; this ticket adds
tenant Customization permissions. Generic field-value APIs still have host-settings semantics;
CRM value editing therefore uses the owning CRM endpoint. That legacy surface needs its own
owner-aware authorization review before reuse for configurable objects.

Existing metadata administration uses immutable key/type and timestamps; CRM value snapshots
include metadata in a fingerprint to reject stale writes. This is not a fully versioned schema
migration engine. Historical default validation, metadata concurrency, backfill completeness and
field-level grants need explicit decisions before expanding the runtime.

Proceed to dynamic implementation only after reviewers settle the customer outcome, record
scope, grants, relation/deletion policy, storage/query budget, migration/recovery plan and UI
defaults. Then create bounded implementation tickets. No additional provider, deployment or
platform expansion is implied by this proposal.
