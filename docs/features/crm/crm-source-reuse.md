# CRM source reuse record

The [feature audit](./crm-feature-audit.md) records the historical Corely capability baseline.
The [license review](./crm-license-audit.md) describes the source-selection policy. Current
delivery and verification are linked from the [evidence matrix](./crm-delivery-evidence.md).

| Decision               | Material                                                                                       | Implementation approach                                                                                                            |
| ---------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Reuse                  | Party, Deal, Activity, Documents, Customization, outbox, feature routes and shared UI          | Extend Corely's owning ports and commands.                                                                                         |
| Extend                 | Record tables and boards, saved views, associations, timelines and search                      | Use existing REST/Zod contracts, persistence adapters, query cache and design tokens.                                              |
| Review before adoption | Third-party utilities, packages, fonts or assets                                               | Check existing Corely primitives first; review exact source/version, licenses, notices and transitive components before selection. |
| Exclude                | Separately licensed commercial code, external branding and duplicate runtime/data architecture | Preserve the Community boundary, existing product identity and module owners.                                                      |

## Adapted file ledger

The initial audit and new-organization provisioning slice introduced no copied or adapted
external source files, third-party packages, fonts or assets. The provisioning policy is
independent Corely code. Existing project notices retain their current license text.

For any later adaptation, add a ledger row with the original path, pinned version or commit,
license, file notices, transitive components, local path and substantive changes. Retain the
required notices with the introduced material and link corresponding-source instructions
where applicable. This documentation cleanup does not perform a new dependency audit.
