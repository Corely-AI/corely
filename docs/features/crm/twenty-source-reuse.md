# CRM source reuse record

The pinned source and implementation comparison are in the [feature audit](./twenty-feature-audit.md).
The [license audit](./twenty-license-audit.md) records the package and file-level checks. Review the
original paths at commit `7c12ee0fc66233679778ac97d7e5ca6b16d1ea95`.

| Classification | Candidates                                                                                                                                                                                      | Decision                                                                                                                                                                            |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| REUSE          | Corely Party, Deal, Activity, Documents, Customization, outbox, feature routes and shared UI                                                                                                    | Reuse Corely's owning ports and commands. No upstream dependency selected.                                                                                                          |
| ADAPT          | Twenty MIT utilities, including [formatValueForCSV](https://github.com/twentyhq/twenty/blob/7c12ee0fc66233679778ac97d7e5ca6b16d1ea95/packages/twenty-shared/src/utils/csv/formatValueForCSV.ts) | Candidate only. First compare Corely's export interceptor, data types, and formula-safety requirements. Audit transitive imports and tests before selecting any file.               |
| REIMPLEMENT    | Twenty record table/board behaviors, saved views, association patterns, timeline, search and command interactions                                                                               | Write Corely-native TypeScript using existing REST/Zod, Prisma adapters, TanStack Query and Corely design tokens. Compare outcomes using the pinned tests as behavioral references. |
| EXCLUDE        | Enterprise-marked implementation, monetization gates, brand assets, runtime/data-migration architecture, copied interface styling                                                               | Keep excluded material outside Corely Community. Use Corely's existing identity and optional platform capabilities.                                                                 |

## Adapted file ledger

The audit and new-organization provisioning slice contain zero copied or adapted upstream source
files, third-party packages, fonts, or assets. The provisioning policy is independent Corely code.
Links in the audit record research provenance. Existing project notices retain their current
license text.

For any later adaptation, add a ledger row with the upstream path, pinned commit, package license,
file notices, transitive components, local path and substantive changes. Retain the actual notices
with the introduced material and link any release corresponding-source instructions.
