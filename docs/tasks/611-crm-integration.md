# 611 — Reconcile CRM pipeline/table and identity/import branches

## Outcome

Join the pipeline, board ordering and Deal table/saved-view implementations with canonical
People/Companies, notes/timelines, merge aliases and private CSV jobs. Preserve the separate
feature PRs and their review history. This integration is a prerequisite join, not epic completion.

## Branches and scope

The integration starts at 622-crm-csv-import (Draft #645, head 18ebd726). Commit 3951a8cc
joins 619-crm-saved-views (Draft #640, head 85a91d54), which contains #617/#618. A subsequent
join brings 616-crm-lead-conversion (Draft #639, head fb38f01a). The temporary PR base is
622-crm-csv-import. Reconcile/retarget after prerequisites integrate into development.

Resolve public client composition so both the Deal APIs and current Activity/note APIs remain
available. Preserve the infinite mixed timeline and pipeline-aware Deal navigation. Register
all owning controllers/providers. Extend the new query filters with server-derived Party alias
groups rather than dropping merged history.

Preserve version-checked Deal persistence and centralized pipeline transitions while retaining
the caller transaction used by each import row. Deal CSV mapping accepts a pipeline ID for new
records and derives it from the matched Deal on updates. Pipelines remain immutable for existing
Deals; stages are validated in that pipeline. Missing/foreign pipelines become row errors without
revealing private names.

## Reviewed prerequisite refresh (2026-12-04)

Merged the current remote prerequisite heads without replacing their review commits:
#629, #631, #632, #634, #635, #636, #637, #638, #639, #640, #643, #644 and #645.
This adds reviewed cursor snapshots, transition replay, table/board recovery, company edit
snapshots/retry, related-record authorization, sequence checkpoints and standalone CRM defaults.
Keep the existing transaction-aware Activity commands, merged Party aliases and import locks.

Preserve the explicit activity permission on Deal message logging: a Deal-only role is denied,
and the regression now also checks success with the complete grants. Update the older sequence
test to the tenant-and-Deal-scoped cancellation port and assert foreign context is denied.
Sequence HTTP inputs retain runtime schema validation and explicitly provide required IDs.
Identity-edit unit tests isolate the unrelated timeline child; timeline behavior remains covered
by its PostgreSQL and browser suites.

Fresh validation:

- Prisma generation, Contracts/Data builds, API build and API typecheck passed.
- Applied migration 20261203180000_crm_deal_transition_command to the task-owned local Docker
  database only. All 13 checked-in migrations are applied.
- The initial 14-suite PostgreSQL run passed 51 cases with two stale test expectations and seven
  separately gated app-management cases skipped. Corrected related-record and sequence suites
  then passed all six cases: 53 distinct cases pass across those runs. The seven gated cases
  require SSO_TEST_DATABASE_URL and were not claimed as executed.
- Table interactions and board hooks passed eight unit cases; the corrected identity fixture
  passed seven. Sequence execution passed four unit cases.
- Rebuilt and restarted the owned Docker API from this source, then rebuilt its guarded exact-job
  import driver. Browser evidence below predates this refresh; the dependent brand branch must
  recheck the combined rendered flows before updated visual handoff.

## Earlier verification (2026-12-03)

- Generated the client from the merged schema; Contracts, Domain, Data and API builds passed.
  API typecheck passed. Web Features has the same five existing Cash/People test errors.
- Four PostgreSQL suites passed 15 cases together: named pipelines, Deal table/views, merge
  aliases and CSV owner commands. The final CSV suite passed six cases, adding missing/foreign
  pipeline privacy and a competing board/import lock-order check: 17 distinct PostgreSQL cases
  are covered across these runs. Three numeric/date conversion cases also passed.
- The import regression creates a named-pipeline Deal, updates its stage without defaulting
  its pipeline, and rolls a later stage failure back together with an earlier field edit. Imports
  take the same pipeline-before-record lock order as board changes. Supported Deal amount limits
  become preview errors, so oversized rows cannot strand a background batch on a storage error.
- The conversion join passed 13 PostgreSQL cases across conversion, merge and CSV suites.
  The final conversion suite then passed three cases, including a new public Deal-company wire
  and versioned-cell persistence case. These runs cover 20 distinct PostgreSQL cases overall.
  Add the optional company field to the shared Deal-create schema, and keep both company
  validation/persistence and the pipeline/version behavior; no untyped write cast is needed.
- Checked-in local migrations report no pending migrations on the task-owned Docker database.
  No remote database or production deployment was touched.

## Browser and UI evidence

The combined Chromium run passed import, duplicate merge, notes/timeline and table/view flows.
The pipeline flow then passed after separating its visual drag overlay from sortable registration;
keyboard and pointer moves, stage retirement and phone error recovery were exercised. The final
pipeline capture waits for its drop overlay to disappear. Escape clears a canceled drag.
The conversion journey also passed (33.8s): matching an existing contact/company, explicitly
opting out of Deal creation, and navigating the resulting linked identity.

- [Integrated pipeline board](./611-assets/desktop-pipeline-board.png)
- [Phone stage retirement](./611-assets/mobile-stage-retirement.png)
- [Integrated Deal table](./611-assets/table-desktop.png)
- [Phone table](./611-assets/table-mobile.png)
- [Conversion desktop](./611-assets/conversion-desktop.png)
- [Conversion phone](./611-assets/conversion-mobile.png)

Synthetic task-owned Docker data; desktop 1440 × 900 and phone 390 × 844. The import flow also
exercised both themes, reduced motion, retry and German/Vietnamese mobile labels. Shared-client
composition retained notes, private file downloads, merge review and infinite timeline paging.

The UI still needs the brand fixes recorded in [the review](./628-crm-ui-brand-review.md).
This join does not certify full accessibility, large-workspace or multi-instance job readiness.
Keep Draft pending prerequisite integration, required checks and the remaining epic work.
