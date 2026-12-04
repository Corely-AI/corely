# 625 — Typed CRM fields and configurable record design

Issue #625, parent #611, prerequisite #619. Branch `625-crm-typed-fields`; temporary base
`624-crm-search-favorites` at 6ece90d8 (#649). No existing #625 PR was found.

Reuse Customization definitions, typed normalization/indexing and extension attributes. Party
fields belong to the existing Party identities; Leads/Deals use distinct entity-type keys in the
same metadata/storage owner. No dynamic object runtime, table, schema or deployment is introduced.

1. Add strict CRM field snapshots and versioned writes through existing owner ports.
2. Validate current record access, metadata/value bounds, stale writes and retry/rollback behavior.
3. Reuse shared field controls in record editing and list/detail entry points with brand evidence.
4. Record metadata evolution/backfill limits and a concrete custom-object/relations/layout design
   for review before dynamic implementation. This design does not assert reviewer approval.
5. Verify PostgreSQL integration, meaningful domain checks, types/builds and rendered UI states.

## Implementation and verification

The shared field editor now accepts owner-provided metadata/values, so CRM uses its record
permissions without calling host-settings value APIs. People and Companies share Party fields;
Lead and Deal types use distinct metadata keys in existing storage. Reads return a metadata/value
fingerprint; writes lock the record, reject stale versions, validate seven supported types and
commit values, current indexes, audit and a registered fact transactionally. Archived values are
retained when another active field changes.

Definition/layout administration now uses explicit tenant Customization read/manage permissions.
A browser check caught and corrected an initial use of host-only platform-settings permissions.
Wildcard tenant administrators retain access; delegated roles require the new grants. Existing
settings links now use the actual route and select the appropriate metadata type.

The combined PostgreSQL run passed 11 cases (five custom-field and six existing CSV-import
regressions) in 109.69 seconds. A subsequent five-case run passed in 66.59 seconds, including
successful tenant metadata creation with a spoofed tenant ID overwritten by trusted context,
denied metadata creation, foreign/archived records and revoked grants. A final targeted rollback
case passed with four filter skips; it explicitly checks values, index results and outbox rollback
before safe replay and concurrent-write conflict.

Eight domain/control/catalog units passed. The shared-control rerun passed three cases after
touch-label changes. Coverage includes zero/false, optional clearing, explicit currency, typed
numeric choices, impossible dates, invalid defaults/required values and removed options.

Contracts, Data, API and Backoffice builds pass. API and Web Shared types pass. Web Features has
five existing Cash/People errors, and Backoffice types report two existing Operational Requests
knowledge-capability errors. Architecture retains 53 existing findings. No aggregate green claim
is made. Final Backoffice build: 25.45 seconds.

The production-preview browser flow edits and persists typed fields, retains a stale draft,
reloads current data, opens list dialogs, creates metadata and checks invalid-then-valid metadata
submission. It renders all four record kinds plus settings in EN/DE/VI, light/dark and phone/
desktop sizes. The final run passed in approximately 1.2 minutes (one scenario, no skips).
It produced 66 screenshots: 60 route/theme/locale/viewport states and six loading, editing, stale,
list-dialog and metadata-validation captures. Twelve selected images are linked below.
The final targeted permission/input case also passed (four filter skips), verifying direct invalid
metadata returns 400. Initial browser attempts exposed host-permission misuse, an early loading-gate
teardown and incorrect currency/boolean labels; these were corrected before the final pass.

## Selected UI evidence

| Flow                               | Evidence                                                                                                                                      |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Phone loading and typed editing    | [Loading](./625-assets/fields-loading-light-phone.png), [editor](./625-assets/fields-edit-light-phone.png)                                    |
| Concurrent edit and list access    | [Stale draft](./625-assets/fields-stale-light-phone.png), [list dialog](./625-assets/fields-list-dialog-light-phone.png)                      |
| Localized identity fields          | [German light company](./625-assets/fields-company-light-de-390.png), [Vietnamese dark person](./625-assets/fields-person-dark-vi-390.png)    |
| Lead and Deal details              | [Dark Lead](./625-assets/fields-lead-dark-en-1440.png), [light Deal](./625-assets/fields-deal-light-en-1440.png)                              |
| Metadata validation and correction | [Error](./625-assets/fields-definition-error-light-phone.png), [valid dialog](./625-assets/fields-definition-dialog-light-phone.png)          |
| Responsive metadata table          | [Vietnamese dark phone](./625-assets/fields-settings-dark-vi-390.png), [German light desktop](./625-assets/fields-settings-light-de-1440.png) |

## Brand and interaction review

Reuse shared typography, theme tokens, Card, Select, Input, Checkbox, Button, Dialog and Table.
Corrected currency and boolean translation keys, explicit currency editing, optional-number
clearing, date color schemes, safe long-value wrapping and associated control labels. The
settings table initially squeezed metadata columns on phones; it now keeps the name/type and
two named actions visible there, with full metadata on desktop. Checkbox labels and list field
actions offer larger touch targets. Error feedback preserves drafts and supports correction.

Local validation uses the owned Docker API/database/storage and production Backoffice preview
on 3618/5617/4620/8618, with synthetic records only. The 13-migration schema is unchanged.
No provider delivery, remote migration, release or dynamic-object runtime was performed.

See [current API behavior and limits](../backend/crm-custom-fields.md) and the
[configurable-record design for review](../architecture/crm-configurable-records.md).
That proposal records source review findings and entry criteria; it does not claim human approval
or authorize the deferred dynamic runtime, schema migration engine or historical index backfill.
