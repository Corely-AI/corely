# CRM delivery evidence

Current implementation evidence for [epic #611](https://github.com/Corely-AI/corely/issues/611).
All 22 delivery/integration PRs are merged into `611-crm-epic-review` for combined review
against `development`, as explicitly requested. Their original commits and review history remain
available. This does not mean delivery to the default branch, green aggregate CI or release
acceptance. Ticket records distinguish fresh commands from earlier checks. See the
[consolidation record](../../tasks/611-crm-epic-review.md) and
[combined review PR #655](https://github.com/Corely-AI/corely/pull/655).

## Implementation and review chain

| Ticket | Implemented outcome                                                                              | Delivery and evidence                                                                                                                                                        |
| ------ | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #613   | Existing-owner, scope and provenance audit                                                       | [#629](https://github.com/Corely-AI/corely/pull/629), [record](../../tasks/613-crm-capability-audit.md)                                                                      |
| #612   | New organization CRM/Customers defaults with existing tenant choice retained                     | [#631](https://github.com/Corely-AI/corely/pull/631)                                                                                                                         |
| #614   | Current account/grants, canonical customer access, callbacks, related records and jobs           | [#636](https://github.com/Corely-AI/corely/pull/636), [#653](https://github.com/Corely-AI/corely/pull/653), [verification](../../backend/crm-access-verification.md)         |
| #630   | Sequence tenant/app/enrollment checks and safe execution checkpoints                             | [#632](https://github.com/Corely-AI/corely/pull/632)                                                                                                                         |
| #633   | Canonical company editing correction                                                             | [#634](https://github.com/Corely-AI/corely/pull/634)                                                                                                                         |
| #615   | Party-backed People/Companies, lifecycle and company relationships                               | [#638](https://github.com/Corely-AI/corely/pull/638)                                                                                                                         |
| #616   | Reviewed Lead conversion with optional Deal and durable identity/company links                   | [#639](https://github.com/Corely-AI/corely/pull/639)                                                                                                                         |
| #617   | Named pipelines, legacy default, versioned transition rules                                      | [#635](https://github.com/Corely-AI/corely/pull/635)                                                                                                                         |
| #618   | Durable board order, rollback, scoped aggregates and keyboard movement                           | [#637](https://github.com/Corely-AI/corely/pull/637)                                                                                                                         |
| #619   | Deal table paging/filter/sort/selection, editable approved cells and scoped saved views          | [#640](https://github.com/Corely-AI/corely/pull/640), [record](../../tasks/619-crm-saved-views.md)                                                                           |
| #620   | Linked follow-ups, mixed timeline, notes and private document attachments                        | [#643](https://github.com/Corely-AI/corely/pull/643)                                                                                                                         |
| #621   | Explicit duplicate preview/merge, Party aliases and preserved history                            | [#644](https://github.com/Corely-AI/corely/pull/644)                                                                                                                         |
| #622   | CSV mapping/preview, authorized background rows, retry and bounded retention                     | [#645](https://github.com/Corely-AI/corely/pull/645)                                                                                                                         |
| #623   | Scoped CSV exports, formula-safe values and private expiring artifacts                           | [#648](https://github.com/Corely-AI/corely/pull/648)                                                                                                                         |
| #624   | Scoped search, current-access favorites and preserved manual navigation                          | [#649](https://github.com/Corely-AI/corely/pull/649)                                                                                                                         |
| #625   | Typed CRM fields, versioned editing/filtering/export and configurable-record design              | [#650](https://github.com/Corely-AI/corely/pull/650)                                                                                                                         |
| #626   | Reviewed mailbox/calendar association, private sync projection and provider receipt recovery     | [#651](https://github.com/Corely-AI/corely/pull/651)                                                                                                                         |
| #627   | Currency-safe operational report, exact reviewed follow-up and explicit opt-in won rule          | [#652](https://github.com/Corely-AI/corely/pull/652), [record](../../tasks/627-crm-operational-insights.md)                                                                  |
| #628   | Shared brand alignment, current UI states, callback atomicity and installation/recovery evidence | [#647](https://github.com/Corely-AI/corely/pull/647), [#654](https://github.com/Corely-AI/corely/pull/654), [completion record](../../tasks/628-crm-hardening-completion.md) |

A live sub-issue inventory confirms 17 direct children (#612–#628), all represented above.
A live PR inventory confirms all 22 linked delivery/integration PRs are marked merged with base
`611-crm-epic-review`. Every original head is contained in the epic branch.

The earlier [integration PR #646](https://github.com/Corely-AI/corely/pull/646) joined the
pipeline/table and Party/import prerequisite tracks. Subsequent branches build on that join.
The initial epic consolidation retained the validated application tree. A later navigation
follow-up restricts the CRM sidebar and shortcuts to CRM, as requested. The next review gate
is the combined epic PR against development; these intermediate merges do not deliver the epic
to the default branch.

## Current hardening verification

The #628 completion record has the current commands and selected screenshots. It supplements,
rather than relabels, earlier per-ticket evidence:

- A fresh 13-migration install, a 12-to-13 upgrade with legacy records, and database-only backup/
  restore were exercised on separate task-owned local Docker databases.
- Callback failures at Activity, audit and outbox writes roll back completely. Identical retries,
  concurrent equal-time status and reordered events preserve the intended final state.
- Report totals include records beyond the list cap. Export traversal covers the exact 1000-row
  bound and rejects 1001 before writing an artifact. These are bounded correctness scenarios.
- Cold CRM links, loading/reduced motion, configuration and Account retry, read-only/denied UI,
  required Activity links and successful creation use the running Docker API and Backoffice.
- Account/create-form review covers both themes, phone/desktop and EN/DE/VI. Earlier records
  contain board/table, identity/merge, conversion, timeline/files, import/export, search,
  customization, communications and report screenshots and interactions.

Current API and Web Shared types pass. Web Features has five existing Cash/People fixture
errors; architecture has 53 unchanged existing findings. Aggregate required CI and human review
remain gates. Browser projections demonstrate error/denied presentation; server authorization
requires its separate real-database checks.

## Scope after this implementation

The ticket sequence starts with Deal saved tables and one operational report. People/Companies
retain their Party-backed CRUD; this evidence does not claim saved views for every record type.
Configurable objects/relations/layouts are specified in a design proposal for maintainer review;
no dynamic-object runtime is implemented. Configurable dashboards, unrestricted automation, broad provider enablement and public
release remain separate scope decisions.

Manual CRM works without AI or mailbox/calendar credentials. No live external provider or model
acceptance, production load/restore timing, full assistive-technology audit, merge, deployment or
epic closure is implied. See [installation and recovery](../../backend/crm-recovery.md) and
the existing license/source ledger for operational and provenance limits.
