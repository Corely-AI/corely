# 628 — CRM hardening completion

[Draft PR #654](https://github.com/Corely-AI/corely/pull/654).
Related to [#628](https://github.com/Corely-AI/corely/issues/628), parent
[#611](https://github.com/Corely-AI/corely/issues/611). Branch
`628-crm-hardening-completion`, temporary base `614-crm-access-completion` at df12b30c
([#653](https://github.com/Corely-AI/corely/pull/653)). Earlier brand delivery remains
[#647](https://github.com/Corely-AI/corely/pull/647); moving that ancestor's head would pull
later ticket implementations into its scoped diff. This follow-up contains the remaining
hardening and current rendered review.

## Implementation steps

1. Preserve loading throughout authenticated workspace discovery, adoption and configuration
   fetch. Show localized retry on configuration errors; keep authoritative capability denial.
2. Return controlled validation for an Activity with no existing Lead, Party or Deal. Show the
   required association in the localized create form before submission and clear it after selection.
3. Align Account route guards and create/edit controls with canonical customer rights. Use shared
   detail skeletons and retry panels, wrap long content and place mobile actions below the name.
4. Use the existing transaction, audit and outbox for generic callbacks. Verify failed writes,
   safe retry, duplicate delivery, timestamp ordering and concurrent equal-time status.
5. Rehearse checked-in migrations on fresh and checkpoint databases, preserve legacy records and
   restore a database backup into a new target. Document recovery and operational limits.
6. Review rendered Corely typography, semantic colors, theme borders, controls, localization,
   responsive layout, keyboard focus, reduced motion and error/retry/success/denied states.

## Findings and corrections

The workspace config query can be disabled while discovery/adoption is incomplete. Previously
that intermediate state rendered 404, and fetch failures also looked like a missing capability.
The provider now keeps loading until authority resolves; configuration failures offer retry.
A genuinely unavailable capability still follows the existing NotFound policy.

The Activity domain's association rule remains unchanged. Application validation now returns
400 for standalone invalid input; the form requires either an existing Deal or contact and trims
its subject. The new error uses foreground text on the semantic danger background. A dark-mode
capture caught low-contrast destructive text and the final capture verifies the correction.

Account list/detail now share standard skeleton/retry behavior and require customer-read access.
Users without both CRM and customer manage rights do not see create/edit actions. The phone
heading no longer loses width to its edit button. Today resolves its registered CalendarDays icon.

An injected callback update failure reproduced a committed webhook event with unchanged status.
The transactional fix rolls the event, status, audit and outbox back together. Equal-time and
out-of-order deliveries converge deterministically. Existing mapping code is extracted unchanged
so the owning adapter remains within the source-file limit.

## Verification

Task-owned Docker PostgreSQL/API/Backoffice only; synthetic users, records and test storage.
The production Backoffice build targets loopback API port 3618; preview is port 8618.
No live provider call, remote migration, release, merge or deployment was performed.

- Contracts build, API build and API typecheck passed. Backoffice production build passed.
- Web Shared typecheck passed. Web Features reports the same five existing Cash/People test
  errors, with no new CRM errors. Architecture reports exactly the same 53 existing entries.
- Callback recovery and Activity validation: 4 PostgreSQL cases passed (63.46s), including
  injected Activity/audit/outbox failure, rollback, parallel duplicate retries, event ordering,
  equal-time concurrency and content exclusion from audit/outbox.
- Operational report and CSV export: 9 PostgreSQL cases passed (88.22s). Export access/bounds:
  5 passed (65.97s), including 1001-row rejection and exact 1000-row keyset export.
- Broad CRM/workspace unit run: 77 passed with three table fixture failures (26 files, 55.95s).
  The export control now needs authenticated scope in the isolated table fixture. After adding
  that context, all five table interactions passed (10.85s): 80 distinct unit cases are covered
  across the runs. Workspace transitions, Activity validation and sequence execution are included.
- Final Backoffice production build passed (26.87s). Scoped lint passed with six existing
  warnings. Changed-file formatting, 22 local documentation links and normal DCO commit hooks
  passed. The documented push-only HUSKY override was used; commit hooks were not bypassed.
- Refreshed remote heads: all 22 linked CRM delivery/integration PR heads are contained in this
  stack. Epic #611 has 17 direct child tickets (#612–#628), all represented in the evidence matrix.
- Final Chromium create-form and hardening flows: 2 passed (36.4s), including final panel
  spacing and immediate validation clearing. The two specs captured 32 images across the
  Account states and phone create forms; selected inspected images are linked below.
- All 13 migrations applied fresh. The 12-to-13 checkpoint upgrade preserved synthetic
  authenticated scope; legacy Party/Account/Deal/Lead/Activity/Sequence fixtures remained readable
  with their IDs, links, amount and step after upgrade.
- Custom-format pg_dump/pg_restore succeeded into a new empty local database. API reads
  preserved the Account, Deal amount and linked Activity. Private document bytes and
  production recovery timing were not part of this database-only exercise.

Reproduction: the checked-in `crm-hardening.spec.ts`, `crm-brand-forms.spec.ts`,
`hardening-recovery.int.test.ts`, `operational-report.int.test.ts`,
`csv-export.int.test.ts` and `csv-export-access.int.test.ts` use the existing bounded
fixtures. Run API suites with `vitest.workspace.int.ts` and one worker. Unit projects are
`web-features` and `web-shared-session`. Browser tests use the repository Chromium project,
local BASE_URL/API_URL and the task harness secret. See the [recovery guide](../backend/crm-recovery.md)
for migration/backup procedure and the checkpoint compatibility requirement.

## UI/UX evidence

Phone 390 × 844 and desktop 1440 × 900; light/dark; EN/DE/VI. Fresh Account captures inspect
Inter, semantic colors/borders, action placement and no document overflow. Create-page coverage
checks both themes/viewports/locales. The hardening flow verifies cold CRM links, delayed
configuration/detail skeletons, reduced motion, focused keyboard retry, read-only action visibility,
intentional denied 404, required association and durable successful Activity creation.
Account/configuration outage and client-grant displays are explicit browser response projections;
real current server access is covered by #653 PostgreSQL tests.

Selected current screenshots were inspected; earlier epic screenshots remain in their owning
records.

- [Light desktop Account](./628-hardening-assets/account-light-en-1440.png)
- [German dark phone](./628-hardening-assets/account-dark-de-390.png) and
  [Vietnamese dark phone](./628-hardening-assets/account-dark-vi-390.png)
- [Detail loading](./628-hardening-assets/account-loading-phone.png),
  [keyboard retry](./628-hardening-assets/account-error-retry-dark-phone.png),
  [read-only actions](./628-hardening-assets/account-read-only-dark-phone.png) and
  [intentional denied state](./628-hardening-assets/account-denied-dark-phone.png)
- [Cold configuration loading](./628-hardening-assets/workspace-config-loading-dark-phone.png)
  and [configuration retry](./628-hardening-assets/workspace-config-error-dark-phone.png)
- [Activity link validation](./628-hardening-assets/activity-link-validation-dark-phone.png)
  and [created Activity](./628-hardening-assets/activity-created-dark-phone.png)

This is a targeted keyboard/responsive/locale review,
not a screen-reader, every-route contrast or WCAG conformance audit.

## License, dependencies and operational limits

This slice adds no third-party package, font, asset, vendored source, schema or service.
The lockfile is unchanged. Existing Corely UI/tokens, canonical Party records, transactional
commands, audit and API-hosted background runtime are reused. Existing
[licensing notes](../devops/licensing.md) and the [source ledger](../features/crm/twenty-source-reuse.md)
remain authoritative for provenance; this is not a new whole-dependency license audit.

Bounded report/export checks do not prove large-tenant latency or multi-instance capacity.
Historical partial callbacks require authorized reconciliation; callbacks without a matching
Activity retain event-only behavior. Other legacy write differences are recorded in the recovery
guide. Keep the dependent Draft PR pending prerequisite integration, required aggregate CI,
human review and operational release acceptance.
