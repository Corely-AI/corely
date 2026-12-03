# CRM implementation plan

Track the initiative in [epic #611](https://github.com/Corely-AI/corely/issues/611) and
[Corely Project #1](https://github.com/orgs/Corely-AI/projects/1).
The [feature audit](./twenty-feature-audit.md), [record ownership](./crm-data-model.md) and
[license review](./twenty-license-audit.md) are the milestone 0 artifacts.
The first runtime slice, [#612](https://github.com/Corely-AI/corely/issues/612), provisions CRM
alongside Customers when creating an organization. Existing accounts keep their CRM access policy.
The app launches from Backoffice and uses shared authentication and workspace resolution.
A separate CRM deployment or new host is outside this rollout.

## Order and acceptance

| Milestone | Work item                                                                                | Prerequisites                      | Acceptance                                                                                       |
| --------- | ---------------------------------------------------------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------ |
| 0         | [#613 Capability audit and delivery map](https://github.com/Corely-AI/corely/issues/613) | Independent                        | Pin references, record actual owners, classify residual scope and describe additive upgrades.    |
| 1         | [#612 Provision new organizations](https://github.com/Corely-AI/corely/issues/612)       | Independent                        | Verify signup, host provisioning, launcher, rollback, existing inactivity and authorized access. |
| 1         | [#614 Access](https://github.com/Corely-AI/corely/issues/614)                            | Independent                        | Verify application and job rights with positive and negative scope tests.                        |
| 1         | [#615 Party-backed records](https://github.com/Corely-AI/corely/issues/615)              | #614                               | Use the same Party IDs across CRM and Customers. Cover archive/restore and company links.        |
| 1         | [#616 Lead conversion](https://github.com/Corely-AI/corely/issues/616)                   | #615                               | Verify optional Deal creation, persisted Party links and concurrent retries.                     |
| 2         | [#617 Pipeline lifecycle](https://github.com/Corely-AI/corely/issues/617)                | #614                               | Migrate one legacy pipeline into the default and preserve recorded deals and history.            |
| 2         | [#618 Board experience](https://github.com/Corely-AI/corely/issues/618)                  | #617                               | Verify cross-stage movement, rollback, persistence, currency totals and keyboard operation.      |
| 2         | [#619 Tables and saved views](https://github.com/Corely-AI/corely/issues/619)            | #614                               | Reload shared and personal views, preserve scoped filters and check edit errors.                 |
| 3         | [#620 Timeline and attachments](https://github.com/Corely-AI/corely/issues/620)          | #614, #615                         | Verify private note and file access, and preserved task completion on linked records.            |
| 3         | [#621 Duplicate review](https://github.com/Corely-AI/corely/issues/621)                  | #615                               | Require merge preview and verify preserved links, roles, visibility and provenance.              |
| 3         | [#622 CSV import](https://github.com/Corely-AI/corely/issues/622)                        | #615, #621                         | Prove dry run, deterministic replay, row-level errors, retention and restart recovery.           |
| 3         | [#623 CSV export](https://github.com/Corely-AI/corely/issues/623)                        | #619                               | Prove authorized filtered export, field visibility, safe cells and expiring download.            |
| 3         | [#624 Search and favorites](https://github.com/Corely-AI/corely/issues/624)              | #614, #615                         | Verify visible results and shortcuts after favorites, app or record access change.               |
| 4         | [#625 Customization](https://github.com/Corely-AI/corely/issues/625)                     | #619                               | Complete typed fields and establish the reviewed custom-object design.                           |
| 5         | [#626 Communications](https://github.com/Corely-AI/corely/issues/626)                    | #620                               | Test provider contracts with deterministic adapters. Review private calendar access.             |
| 6         | [#627 Reports, workflows and AI](https://github.com/Corely-AI/corely/issues/627)         | #617, #620                         | Verify per-currency totals, authorized triggers, source-backed proposals and confirmed apply.    |
| 7         | [#628 Upgrade and hardening](https://github.com/Corely-AI/corely/issues/628)             | #618, #619, #622, #623, #626, #627 | Exercise fresh/upgrade installs, reload and recovery, large datasets and accessible use.         |

The sequence execution work found during access review is tracked in
[#630](https://github.com/Corely-AI/corely/issues/630), a child of #614.

The rows describe delivery tracks. Split distinct provider rollouts, automation actions, advanced
reports, layouts and pipeline or record interactions when the parent outcomes need separate
review. Keep each change on its own ticket branch and Draft PR. Work remains at the evidence
level recorded in its ticket. [Corely engineering guide](../../engineering-guide.md).

## Scope by milestone

- **Foundation.** Keep Party canonical for contacts and organizations and expose working directory
  routes through existing app navigation. Preserve previously stored Lead and Deal IDs, role grants
  and replay behavior. Verify customer-linked deals under both app and record permissions.
- **Record experience.** Start with Deals. Deliver additive pipeline storage, then board movement,
  then durable ordering and aggregates. Inline edits call authorized use cases. Keep table and
  board filters consistent. Start saved views with table and Kanban and add other display modes when
  their owning stories justify them.
- **Productivity.** Polish CRM Activity, notes and timelines before joining Documents, Tasks or
  communications. Verify stable record attachments. Import preview and export use existing data and
  background interfaces. The freight shipment module under `import` has a separate purpose.
- **Customization.** Begin with typed custom fields, safe filtering and existing record metadata.
  Produce a reviewed design for relationship cardinality, lifecycle and query policy before building
  custom objects or layout authoring. Conditional P2 implementation requires a promotion decision.
- **Communications.** Start with approved outbound and recorded history, then incremental mailbox
  sync, then private calendar associations. Reconcile ambiguous provider outcomes before retries.
  Capture suppressions and tenant policy, then extend the existing sequence runner where authorized.
- **Reporting, automation and AI.** Publish audited CRM domain events before listening for them.
  Define reports by date range, actor scope, stage and currency. Run reviewed actions through the
  same command policy as manual actions. Keep forecasting, advanced webhooks and external sends
  conditional until their policies and acceptance are defined. A won deal can link a quotation
  through Sales using the same authorized Party ID.
- **Hardening.** Run migrations and regression checks against legacy synthetic datasets. Record
  access, load, performance, accessibility, upgrade and rollback evidence on existing surfaces.
  Self-hosted release and operational acceptance are separate from implementation delivery.

## Lead status configuration

CRM owns Lead qualification and uses the fixed
[`LeadStatus` contract](../../../packages/contracts/src/crm/lead.types.ts) at the baseline.
Configurable Lead statuses are deferred. If prioritized, track them in a dedicated CRM work item.
Verify that authorized CRM administrators can save and reload allowed Lead status transitions,
that Lead commands enforce them (including conversion), and that the default configuration
preserves existing Lead statuses and conversion behavior.

## Required scenario coverage

| Scenario                              | Primary work item     | Observable outcome                                                                               |
| ------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------ |
| Party identity                        | #615                  | Person and company show the same authoritative IDs in CRM and Customers.                         |
| Lead conversion                       | #616                  | Party links, including the Deal's `companyId`, survive reload. Retries return the same result.   |
| Stage movement and concurrent updates | #617, #618            | Stage and history persist on reload. A stale browser receives actionable conflict feedback.      |
| Saved views                           | #619                  | Filter, sort and column selection persist and respect visibility.                                |
| Tasks, notes and attachments          | #620                  | Related records show authorized items in the correct chronological scope.                        |
| Import preview and replay             | #622                  | Valid and invalid rows display correctly and replay keeps created IDs.                           |
| Custom fields                         | #625, #623            | Create, edit, filter and export a typed value subject to field rights.                           |
| Cross-tenant rights                   | #614 and each feature | Direct record, API, related records, exports, jobs and AI honor their own permission boundaries. |
| Reviewed AI action                    | #627                  | Dismissal leaves records alone. Apply authorizes again and writes audit evidence.                |
| Quote from won deal                   | #627                  | Sales and CRM reference the same Party ID and show the authorized quotation.                     |
| App disablement                       | #612, #614            | CRM access ends, Customers and invoice relationships persist, and reactivation restores access.  |
| Self-hosted upgrade                   | #628                  | Existing Party, lead, deal, activity and sequence records survive fresh/upgrade rehearsals.      |

For a milestone handoff, record implemented behavior, dependencies and provenance, route and data
compatibility, migration state, actual test results, visual evidence and unresolved work.
