# CRM licensing and source review

Corely Community is AGPL-3.0-only under its [LICENSE](../../../LICENSE). The maintained
[licensing notes](../../devops/licensing.md) describe Community distribution and the
[EE boundary](../../../ee/README.md). Consult the actual license and file notices for terms.

## Source decisions

The CRM work reuses existing Corely domain owners, public contracts, application ports,
persistence adapters and shared UI. The initial audit and organization-provisioning slice
selected no external source code, package, font or asset for adaptation.

| Material                                      | Treatment                                                                                             |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Existing Corely implementation                | Reuse the owning public interfaces and retain repository license notices.                             |
| CRM interaction and query extensions          | Implement with Corely contracts, authorization, persistence and design tokens.                        |
| Potential third-party code or assets          | Review the exact version, file notices, transitive components and distribution terms before adoption. |
| Separately licensed commercial implementation | Keep it outside Community and preserve the existing EE boundary.                                      |

The [source reuse record](./crm-source-reuse.md) records the scoped decision and requirements
for any later adaptation. A future selection must retain required copyright and license notices,
record the source version and local path, and assess corresponding-source requirements under
the applicable terms.

This record is not a complete dependency-license audit or a change to any license grant.
Existing package manifests, lockfile, LICENSE files and file-level notices remain unchanged.
