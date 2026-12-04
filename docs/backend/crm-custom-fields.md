# Typed CRM custom fields

Current CRM value editing reuses Customization metadata, platform custom-attribute ports,
existing extension attributes and the existing index table. There is no migration or new schema.

People and Companies share the existing `party` field definitions and identity values. Leads use
`crm_lead` and Deals use `crm_deal`. Definition keys and types remain immutable under the existing
metadata API; labels/options/required/index flags retain their existing administration behavior.

## Access and editing

GET and PUT `/crm/custom-fields/:type/:id` accept only PEOPLE, COMPANIES, LEADS or DEALS. Reads
require current CRM read, active account/memberships/workspace/CRM and access to the target record.
Identity values additionally require Party read. Editing requires CRM manage and, for identities,
Party manage. Archived, merged, foreign or inaccessible targets are rejected by the existing
navigation/record owners. Current access is checked again before returning or committing values.

Reads return active definitions, current active values and a fingerprint of metadata plus values.
Writes supply that expected version and an idempotency key. A record lock serializes changes;
metadata changes or concurrent edits cause a conflict. Values, indexes, audit and the registered
`crm.fields.changed` fact commit together. Audit/facts contain reference/version information,
not field content. A retry reauthorizes and returns current data.

The shared editor is available on record details and in list dialogs. Typed controls preserve
zero/false, allow optional number clearing, show explicit money currency, localize display dates
and use semantic shared UI. Stale saves retain the draft; Cancel discards it and reloads current
values. Field administration links to the existing settings route and selected entity type.

## Limits and metadata evolution

CRM supports at most 50 active definitions per metadata type, 16 KB of active values, 2,000
characters per text value and 100 options/selections. Numbers must be finite within ±1e12.
Money uses integer safe minor units and an explicit uppercase three-letter currency. Calendar
dates are validated and serialized in UTC. Unknown/archived field IDs, invalid/removed options,
duplicate selections and invalid required/default values are rejected.

New CRM writes preserve archived attributes while replacing active values and rebuilding current
indexes. Archiving hides a field without deleting its value. Existing legacy metadata/values
outside these bounds return controlled validation errors and require an administrator to correct
them; this delivery does not silently convert or drop historical values.

Adding a required field does not fill old records. Existing records remain readable; a subsequent
save must supply a valid value/default. Toggling an index does not backfill historical records;
current indexes are refreshed when a record's fields are saved. A broad index/default backfill
must be explicitly planned, checkpointed and verified before claiming completeness.

## Definition administration

Definition and layout APIs now require tenant permissions `settings.customization.read` or
`settings.customization.manage`. They do not use host-only `platform.settings.*` permissions.
Wildcard tenant administrators retain access; delegated roles need explicit grants. Ordinary CRM
record readers use the CRM value endpoint without needing settings privileges. Legacy generic
value APIs keep their existing host-settings policy; no new bypass is introduced here.

The existing metadata editor does not implement a schema migration engine or atomic administrator
schema-version workflow. CRM fingerprints prevent editing against changed metadata. See the
[configurable-record design for review](../architecture/crm-configurable-records.md) before adding
dynamic objects, relationships, layouts or a backfill engine.

See [implementation checks and UI evidence](../tasks/625-crm-typed-fields.md).
