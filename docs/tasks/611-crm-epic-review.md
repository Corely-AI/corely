# 611 — Consolidated CRM review branch

[Combined review PR #655](https://github.com/Corely-AI/corely/pull/655):
`611-crm-epic-review` → `development`.

## Outcome and authority

The user explicitly requested a new epic branch and all CRM PRs merged into it for review.
`611-crm-epic-review` was created from the verified default branch `development` at
`5ca14c07494cbe4d055d0344fa5b3c757c307335`.

All 22 delivery/integration PRs were retargeted to this branch. Existing CRM stack groups
641 and 642 were unlinked because GitHub prohibits changing a stacked PR's base; their branches
and commits were preserved. No unrelated stack was changed.

The #654 head `d3f29bcf3780a3931a3a3da2b17bbae19ccffa0e` already contains every source PR
head. Merging #654 with a merge commit therefore incorporated the complete stack and GitHub
marked all 22 retargeted PRs merged. Merge commit:
`20b40c1d2ffe726d0f3202a4c4b0c62d183192e8`.

Before the documentation update, the merged tree exactly matched the validated #654 tree.
No conflict resolution, source rewrite, squash, rebase or further application change was needed.
Source branches remain available. Development is unchanged; issues are not manually closed and
this is not a release or production-acceptance decision.

## Consolidated PRs

The following original heads are all reachable from the epic branch. The previous base is
recorded to preserve the original review structure.

| PR                                                   | Source branch                     | Original head                            | Previous base                 |
| ---------------------------------------------------- | --------------------------------- | ---------------------------------------- | ----------------------------- |
| [#629](https://github.com/Corely-AI/corely/pull/629) | 613-crm-capability-audit          | f2be1097dbbed3322cf73975009f88887303abb7 | development                   |
| [#631](https://github.com/Corely-AI/corely/pull/631) | 612-crm-new-organization-defaults | c31a98e0a2e396e51d9a6438da91459a862f3775 | development                   |
| [#632](https://github.com/Corely-AI/corely/pull/632) | 630-crm-sequence-access           | c74b9cd5592590804548c9991c8bb8c7ce97c837 | development                   |
| [#634](https://github.com/Corely-AI/corely/pull/634) | 633-crm-conversion-company        | 393c08b2a4de98d550fd77afe4c65aba911238e2 | development                   |
| [#635](https://github.com/Corely-AI/corely/pull/635) | 617-crm-multiple-pipelines        | 4677248fe66009e99423990a8b49521dce8a8aac | development                   |
| [#636](https://github.com/Corely-AI/corely/pull/636) | 614-crm-related-record-access     | f6d36cc750488b48d3b639b8613b564c9facca3a | development                   |
| [#637](https://github.com/Corely-AI/corely/pull/637) | 618-crm-board-ordering            | 2984d948d470a40753aeb76b4853c96d3fb4c336 | 617-crm-multiple-pipelines    |
| [#638](https://github.com/Corely-AI/corely/pull/638) | 615-crm-people-companies          | 58f20cfc472806178fbb38af21db141d767f08ef | development                   |
| [#639](https://github.com/Corely-AI/corely/pull/639) | 616-crm-lead-conversion           | f5ad5c24208fe2054b9e985ffb10340ccad48b02 | 615-crm-people-companies      |
| [#640](https://github.com/Corely-AI/corely/pull/640) | 619-crm-saved-views               | 15ce78718433e7d1385360d0fbf2998aa7635ec9 | 618-crm-board-ordering        |
| [#643](https://github.com/Corely-AI/corely/pull/643) | 620-crm-notes-timeline            | 762f1ad19065e22a6e6bc1cab78ba079c8b209bb | 615-crm-people-companies      |
| [#644](https://github.com/Corely-AI/corely/pull/644) | 621-crm-identity-merge            | 5fd8cd0470dd53d953ff1912f962f69909128444 | 620-crm-notes-timeline        |
| [#645](https://github.com/Corely-AI/corely/pull/645) | 622-crm-csv-import                | 4f73b9c3fc448fea5e6e807c0d3df8af659f7e4c | 621-crm-identity-merge        |
| [#646](https://github.com/Corely-AI/corely/pull/646) | 611-crm-integration               | 3b33dfa82b94852a26b5a53e26c913142179bc5e | 622-crm-csv-import            |
| [#647](https://github.com/Corely-AI/corely/pull/647) | 628-crm-brand-alignment           | c81a202fb14b351dafd982fd833687a42746efae | 611-crm-integration           |
| [#648](https://github.com/Corely-AI/corely/pull/648) | 623-crm-csv-export                | 7568c0253864a267ef3f9426ad9798d647101b00 | 628-crm-brand-alignment       |
| [#649](https://github.com/Corely-AI/corely/pull/649) | 624-crm-search-favorites          | 6ece90d84106afb0d4cb6b766d60c0bad340d569 | 623-crm-csv-export            |
| [#650](https://github.com/Corely-AI/corely/pull/650) | 625-crm-typed-fields              | 4a78443085e822bf53caa18ee67f1ec5cd8ff6ef | 624-crm-search-favorites      |
| [#651](https://github.com/Corely-AI/corely/pull/651) | 626-crm-communication-privacy     | b94afa98bcfdeb2db7252e11e060935222f3d376 | 625-crm-typed-fields          |
| [#652](https://github.com/Corely-AI/corely/pull/652) | 627-crm-operational-insights      | a257af115e04e23d5074e0229aaf10ec2c5d2f2b | 626-crm-communication-privacy |
| [#653](https://github.com/Corely-AI/corely/pull/653) | 614-crm-access-completion         | df12b30c15b8225bc81ad331faaf375601ba94c9 | 627-crm-operational-insights  |
| [#654](https://github.com/Corely-AI/corely/pull/654) | 628-crm-hardening-completion      | d3f29bcf3780a3931a3a3da2b17bbae19ccffa0e | 614-crm-access-completion     |

## Verification

- Live inventory: all 22 PRs are MERGED with base 611-crm-epic-review. All original source
  heads are unchanged and reachable. No source branch was deleted.
- Merge commit 20b40c1d has exactly the same tree as d3f29bcf before these documentation
  updates. Application paths matched that validated stack at consolidation; the navigation
  follow-up below records the later UI change.
- Fresh Docker-backed Chromium smoke: 2 passed (1.0m), using crm-hardening.spec.ts and
  crm-operational-report.spec.ts, Chromium, one worker, task-owned loopback API/Backoffice
  and synthetic fixture tenants. This verifies cold links/configuration retry, Account roles,
  Activity validation/creation, report totals, reviewed follow-ups and rule confirmation.
  Outage, denied and old-activity displays retain the explicit projections documented in
  the owning specs; provider delivery and comprehensive authorization are not proved by mocks.
- Reproduction from the repository root uses the existing E2E configuration:

  $env:BASE_URL='http://127.0.0.1:8618'
  $env:API_URL='http://127.0.0.1:3618'

  # Set TEST_HARNESS_SECRET to the configured task-owned harness secret.

  pnpm --filter @corely/e2e exec playwright test tests/crm-hardening.spec.ts tests/crm-operational-report.spec.ts --project chromium --workers 1 --reporter=list

The earlier exact-source evidence remains in the [delivery matrix](../features/crm/crm-delivery-evidence.md)
and [hardening record](./628-crm-hardening-completion.md): 80 distinct unit cases across
the recorded runs, 18 PostgreSQL cases, builds/types and install/upgrade/restore evidence.
Those suites are not relabeled as fresh runs for this Git-only consolidation.

Changed documentation is formatted and its local links checked; normal DCO commit hooks run.
The documented push-only HUSKY override is used because the aggregate baseline is not green.
No commit hooks are bypassed. The five existing Cash/People fixture type errors and 53 existing
architecture findings remain recorded review gates; this merge does not fix or conceal them.

## UI/UX and review state

The initial consolidation added no UI behavior. Existing screenshots and interaction evidence remain
available under the owning ticket records, including light/dark, phone/desktop and EN/DE/VI.
The fresh browser smoke uses the same task-owned Docker builds and current merged source.

The combined PR remains subject to human review and required CI. All 17 direct epic issues
remain open after the intermediate merges. Development still points to 5ca14c07, and no
production deployment, remote migration or release action was requested or performed.

## CRM-only navigation follow-up

The user requested app-specific menus after reviewing the Account capture. The existing CRM
filter explicitly retained the Customers dependency menu; the shell also selected the Invoice
Time shortcut from the workspace-wide menu. CRM routes, engagement-template settings and the
CRM surface now use only the authorized CRM group and omit that unrelated shortcut.
All apps remains the shared app-switching control. Customers, Invoice and other app routes retain
their existing contexts; backend grants and canonical Party records are unchanged.

Validation:

- Updated navigation assertions reproduced five failures against the old Customers-inclusive
  filter. The sidebar fixture now supplies its required QueryClient so the real shell is exercised.
- All 92 navigation/sidebar unit cases passed, including CRM isolation, other app contexts,
  Invoice timer visibility outside CRM, and sidebar/command-palette consistency.
- Backoffice production build passed. Scoped source lint and changed-file formatting passed.
- Docker-backed Chromium hardening flow passed (1 test, 34.8s): CRM-only links, no Customers
  menu or Time shortcut, mobile open/Escape, app switching CRM to Customers and back, Account
  states, and Activity creation. Account review covered both themes/viewports and EN/DE/VI.
- Backoffice typecheck reports only the two existing knowledge.procedures capability errors
  in Operational Requests; its chained node-config check was not reached. No new navigation
  type errors were reported. Earlier aggregate baseline limits remain documented above.

Inspected current screenshots:

- [Light desktop](./611-navigation-assets/crm-navigation-light-1440.png)
- [Dark desktop](./611-navigation-assets/crm-navigation-dark-1440.png)
- [Light phone menu](./611-navigation-assets/crm-navigation-light-390.png)
- [Dark phone menu](./611-navigation-assets/crm-navigation-dark-390.png)

This follow-up updates the existing epic review branch and PR #655. It does not merge into
development or perform a deployment.

## Combined review corrections

- Activity lists apply current Deal, Lead and Party read permissions to the rows and cursor
  before pagination. Copilot follow-up retrieval uses the same Activity list policy.
- Standalone notes show the same stored attachments as the timeline, including after reload.
- Existing company Contacts bookmarks resolve to the matching Companies detail or edit page
  after the canonical Party lookup. The default chronological Deal list accepts scoped row-ID
  cursors from the original list and continues issuing the current cursor format.
- The identity fixture isolates the custom-fields panel. New Activity failures included
  timeouts and a partial description after a timed-out typing sequence. The fixture now
  sets text values in a single change event and retains the user interactions and assertions
  for validation, searching, parsing, applying and submitting.

The scoped Vitest unit run passed all 87 cases across 27 files, including all four New Activity
cases and all seven identity cases. All nine PostgreSQL cases passed in disposable Docker
databases, including access-aware pagination, note attachment readback and legacy Deal cursors.
The API and Backoffice production builds, API typecheck and changed-file formatting passed.
Scoped ESLint reported six existing warnings and zero errors. Web Features typecheck reported the
five existing Cash/People fixture errors. Backoffice typecheck reported the two existing
Operational Requests capability errors and stopped before the node-config check. The architecture
check reported the 53 previously recorded findings.

Run the unit and PostgreSQL checks from the repository root.

```powershell
pnpm exec vitest run --workspace ./vitest.workspace.ts --minWorkers 1 --maxWorkers 3 --silent services/api/src/modules/crm services/api/src/modules/crm-mail packages/web-features/src/modules/crm packages/web-shared/src/shared/workspaces/workspace-config-provider.spec.tsx apps/web/src/modules/crm/crm-identities.spec.tsx
pnpm exec vitest run --workspace ./vitest.workspace.int.ts --minWorkers 1 --maxWorkers 1 --silent notes-timeline.int.test.ts related-record-access.int.test.ts deal-table-views.int.test.ts
```

Three Chromium scenarios passed against the rebuilt API and Backoffice in the local Docker
harness. They covered existing company bookmarks, editing and restoring a Person, uploaded files
on the standalone Note before and after reload, download and removal, keyboard focus after
canceling removal, and the neighboring CRM navigation and linked Activity flow. The captures use
synthetic records in dark mode and English at 1440 × 900 and 390 × 844.

- [Company detail via legacy link](./611-review-assets/legacy-company-detail-desktop.png)
- [Company edit via legacy link](./611-review-assets/legacy-company-edit-phone.png)
- [Standalone note on desktop](./611-review-assets/standalone-note-desktop.png)
- [Standalone note on phone](./611-review-assets/standalone-note-phone.png)

Use the local harness URLs and test secret described above to repeat the browser run.

```powershell
pnpm --filter @corely/e2e exec playwright test tests/crm-identities.spec.ts tests/crm-notes.spec.ts tests/crm-hardening.spec.ts --project chromium --workers 1 --reporter=list
```
